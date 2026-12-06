use crate::error::{AppError, ErrorCode};
use crate::media::resolve_binary;
use crate::types::{
    AspectRatio, CaptionAlignment, CaptionClipProps, ExportRequest, ExportStatusResponse,
    MediaKind, TimelineClip, TrackKind,
};
use crate::validation::validate_project;
use serde::Serialize;
use std::fmt::Write as _;
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::Emitter;
use uuid::Uuid;

static EXPORT_CANCELLED: AtomicBool = AtomicBool::new(false);
static ACTIVE_EXPORT_PID: Mutex<Option<u32>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportProgressPayload {
    percent: f64,
}

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn hidden_ffmpeg() -> Command {
    let mut cmd = Command::new(resolve_binary("ffmpeg"));
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

#[tauri::command]
pub fn get_export_status() -> ExportStatusResponse {
    ExportStatusResponse {
        implemented: true,
        status_message:
            "FFmpeg timeline compositing and audio/video muxing are ready (MP4 & MOV)."
                .to_string(),
        supported_formats: vec!["mp4".to_string(), "mov".to_string()],
    }
}

fn resolve_dimensions(aspect_ratio: AspectRatio, resolution: &str) -> (u32, u32) {
    let short_side: u32 = match resolution.trim().to_ascii_lowercase().as_str() {
        "720p" => 720,
        "4k" | "2160p" => 2160,
        _ => 1080,
    };

    let (w, h) = match aspect_ratio {
        AspectRatio::Portrait9x16 => (short_side, (short_side * 16) / 9),
        AspectRatio::Landscape16x9 => ((short_side * 16) / 9, short_side),
        AspectRatio::Square1x1 => (short_side, short_side),
        AspectRatio::Standard4x3 => ((short_side * 4) / 3, short_side),
    };

    // libx264 + yuv420p requires even width and height
    ((w / 2) * 2, (h / 2) * 2)
}

fn escape_ffmpeg_filter_path(path: &Path) -> String {
    let s = path.to_string_lossy().replace('\\', "/");
    s.replace(':', "\\:").replace('\'', "\\'")
}

fn hex_to_ass_color(hex: &str, opacity_pct: f64) -> String {
    let clean = hex.trim().trim_start_matches('#');
    let (r, g, b) = if clean.len() >= 6 {
        let r = u8::from_str_radix(&clean[0..2], 16).unwrap_or(255);
        let g = u8::from_str_radix(&clean[2..4], 16).unwrap_or(255);
        let b = u8::from_str_radix(&clean[4..6], 16).unwrap_or(255);
        (r, g, b)
    } else {
        (255, 255, 255)
    };
    let alpha_norm = 1.0 - (opacity_pct.clamp(0.0, 100.0) / 100.0);
    let a = (alpha_norm * 255.0).round().clamp(0.0, 255.0) as u8;
    format!("&H{:02X}{:02X}{:02X}{:02X}", a, b, g, r)
}

fn format_ass_time(ms: i64) -> String {
    let clamped = ms.max(0);
    let cs_total = clamped / 10;
    let cs = cs_total % 100;
    let total_secs = cs_total / 100;
    let secs = total_secs % 60;
    let mins = (total_secs / 60) % 60;
    let hours = total_secs / 3600;
    format!("{}:{:02}:{:02}.{:02}", hours, mins, secs, cs)
}

fn escape_ass_text(text: &str) -> String {
    text.replace('\\', "\\\\")
        .replace('{', "\\{")
        .replace('}', "\\}")
        .replace("\r\n", "\\N")
        .replace('\n', "\\N")
}

fn build_ass_subtitles(
    caption_clips: &[&TimelineClip],
    out_w: u32,
    out_h: u32,
    coord_scale: f64,
) -> String {
    let mut ass = String::new();
    let _ = writeln!(ass, "[Script Info]");
    let _ = writeln!(ass, "ScriptType: v4.00+");
    let _ = writeln!(ass, "PlayResX: {}", out_w);
    let _ = writeln!(ass, "PlayResY: {}", out_h);
    let _ = writeln!(ass, "ScaledBorderAndShadow: yes");
    let _ = writeln!(ass);
    let _ = writeln!(ass, "[V4+ Styles]");
    let _ = writeln!(
        ass,
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding"
    );
    let _ = writeln!(
        ass,
        "Style: Default,Inter,48,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,24,24,36,1"
    );
    let _ = writeln!(ass);
    let _ = writeln!(ass, "[Events]");
    let _ = writeln!(
        ass,
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
    );

    let default_margin_v = (24.0 * coord_scale).round();

    for (idx, clip) in caption_clips.iter().enumerate() {
        let Some(cp) = clip.caption_props.as_ref() else {
            continue;
        };
        let raw_text = if cp.uppercase {
            cp.text.to_uppercase()
        } else {
            cp.text.clone()
        };
        let escaped = escape_ass_text(raw_text.trim());
        if escaped.is_empty() {
            continue;
        }

        let start = format_ass_time(clip.start_ms);
        let end = format_ass_time(clip.start_ms + clip.duration_ms);
        let tags = build_ass_override_tags(cp, out_w, out_h, coord_scale, default_margin_v);
        let _ = writeln!(
            ass,
            "Dialogue: {},{},{},Default,,0,0,0,,{{{}}}{}",
            idx, start, end, tags, escaped
        );
    }

    ass
}

fn build_ass_override_tags(
    cp: &CaptionClipProps,
    out_w: u32,
    out_h: u32,
    coord_scale: f64,
    default_margin_v: f64,
) -> String {
    let mut tags = String::new();

    let align_num = match cp.alignment {
        CaptionAlignment::Left => 1,
        CaptionAlignment::Center => 2,
        CaptionAlignment::Right => 3,
    };
    let _ = write!(tags, "\\an{}", align_num);

    let font_name = if cp.font_family.trim().is_empty() {
        "Inter"
    } else {
        cp.font_family.trim()
    };
    let font_size = ((cp.font_size as f64) * coord_scale).max(12.0).round() as u32;
    let _ = write!(tags, "\\fn{}\\fs{}", font_name, font_size);
    let _ = write!(
        tags,
        "\\b{}\\i{}\\u{}",
        if cp.bold { 1 } else { 0 },
        if cp.italic { 1 } else { 0 },
        if cp.underline { 1 } else { 0 }
    );

    let primary = hex_to_ass_color(&cp.fill_color, cp.opacity);
    let _ = write!(tags, "\\1c{}", primary);

    if let Some(stroke) = cp.stroke_color.as_deref().filter(|s| !s.trim().is_empty()) {
        let outline_col = hex_to_ass_color(stroke, cp.opacity);
        let outline_w = (cp.stroke_width as f64) * coord_scale * 0.6;
        let _ = write!(tags, "\\3c{}\\bord{:.1}", outline_col, outline_w);
    } else {
        let _ = write!(tags, "\\bord0");
    }

    if let Some(bg) = cp.background_color.as_deref().filter(|s| !s.trim().is_empty()) {
        if cp.background_opacity > 0.5 {
            let bg_col = hex_to_ass_color(bg, cp.background_opacity);
            let _ = write!(tags, "\\4c{}\\shad{:.1}", bg_col, 4.0 * coord_scale);
        } else {
            let _ = write!(tags, "\\shad0");
        }
    } else if let Some(shadow) = cp.shadow_color.as_deref().filter(|s| !s.trim().is_empty()) {
        let shad_col = hex_to_ass_color(shadow, cp.shadow_opacity);
        let shad_dist = cp.shadow_distance * coord_scale * 0.35;
        let _ = write!(tags, "\\4c{}\\shad{:.1}", shad_col, shad_dist);
    } else {
        let _ = write!(tags, "\\shad0");
    }

    if cp.glow {
        let _ = write!(tags, "\\blur3");
    }

    if (cp.scale - 100.0).abs() > 0.1 {
        let sc = cp.scale.clamp(10.0, 300.0);
        let _ = write!(tags, "\\fscx{:.0}\\fscy{:.0}", sc, sc);
    }

    if cp.rotation.abs() > 0.1 {
        let _ = write!(tags, "\\frz{:.1}", -cp.rotation);
    }

    if cp.position_x.abs() > 0.1 || cp.position_y.abs() > 0.1 {
        let base_x = match cp.alignment {
            CaptionAlignment::Left => 24.0 * coord_scale,
            CaptionAlignment::Center => (out_w as f64) / 2.0,
            CaptionAlignment::Right => (out_w as f64) - 24.0 * coord_scale,
        };
        let pos_x = base_x + cp.position_x * coord_scale;
        let pos_y = (out_h as f64) - default_margin_v + cp.position_y * coord_scale;
        let _ = write!(tags, "\\pos({:.1},{:.1})", pos_x, pos_y);
    }

    tags
}

pub(crate) fn build_atempo_chain(speed: f64) -> String {
    let mut remaining = speed.clamp(0.2, 4.0);
    let mut parts = Vec::new();
    while remaining > 2.0 {
        parts.push("atempo=2.0".to_string());
        remaining /= 2.0;
    }
    while remaining < 0.5 {
        parts.push("atempo=0.5".to_string());
        remaining /= 0.5;
    }
    parts.push(format!("atempo={:.4}", remaining));
    parts.join(",")
}

struct TempCleanup(PathBuf);

impl Drop for TempCleanup {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[tauri::command]
pub fn cancel_export() -> Result<(), AppError> {
    EXPORT_CANCELLED.store(true, Ordering::SeqCst);
    if let Ok(mut guard) = ACTIVE_EXPORT_PID.lock() {
        if let Some(pid) = guard.take() {
            #[cfg(target_os = "windows")]
            {
                let mut kill_cmd = Command::new("taskkill");
                kill_cmd.args(["/F", "/T", "/PID", &pid.to_string()]);
                kill_cmd.creation_flags(CREATE_NO_WINDOW);
                let _ = kill_cmd.output();
            }
            #[cfg(not(target_os = "windows"))]
            {
                let _ = Command::new("kill").args(["-9", &pid.to_string()]).output();
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn export_project(
    app: tauri::AppHandle,
    request: ExportRequest,
) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || export_project_with_progress(Some(app), request))
        .await
        .map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "Export background task failed.",
                Some(e.to_string()),
            )
        })?
}

pub fn export_project_sync(request: ExportRequest) -> Result<(), AppError> {
    export_project_with_progress(None, request)
}

fn export_project_with_progress(
    app: Option<tauri::AppHandle>,
    request: ExportRequest,
) -> Result<(), AppError> {
    EXPORT_CANCELLED.store(false, Ordering::SeqCst);
    validate_project(&request.project)?;

    let out_path_str = request.output_path.trim();
    if out_path_str.is_empty() {
        return Err(AppError::validation("Export output path cannot be empty."));
    }

    if request.project.clips.is_empty() {
        return Err(AppError::validation(
            "Add at least one clip to the Timeline before exporting.",
        ));
    }

    if request.settings.fps == 0 || request.settings.fps > 120 {
        return Err(AppError::validation(
            "Frame rate must be between 1 and 120 fps.",
        ));
    }

    let format_lower = request.settings.format.trim().to_ascii_lowercase();
    if format_lower != "mp4" && format_lower != "mov" && format_lower != "gif" {
        return Err(AppError::validation(
            "Export format must be 'mp4', 'mov', or 'gif'.",
        ));
    }

    let total_duration_ms = request
        .project
        .clips
        .iter()
        .map(|c| c.start_ms + c.duration_ms)
        .max()
        .unwrap_or(0);
    if total_duration_ms <= 0 {
        return Err(AppError::validation("Timeline duration must be greater than 0."));
    }
    let total_sec = (total_duration_ms as f64) / 1000.0;

    let (out_w, out_h) = resolve_dimensions(
        request.project.aspect_ratio,
        &request.settings.resolution,
    );
    let coord_scale = (out_w.min(out_h) as f64) / 360.0;
    let fps = request.settings.fps;

    let work_dir = std::env::temp_dir().join(format!("cutline_export_{}", Uuid::new_v4()));
    fs::create_dir_all(&work_dir).map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to create temporary export directory.",
            Some(e.to_string()),
        )
    })?;
    let _cleanup = TempCleanup(work_dir.clone());

    let any_solo = request.project.tracks.iter().any(|t| t.solo);
    let track_audible = |track_id: &str| -> (bool, f64) {
        let Some(track) = request.project.tracks.iter().find(|t| t.id == track_id) else {
            return (true, 1.0);
        };
        let audible = if any_solo {
            track.solo && !track.muted
        } else {
            !track.muted
        };
        (audible, (track.volume / 100.0).clamp(0.0, 2.0))
    };

    let track_order: std::collections::HashMap<&str, usize> = request
        .project
        .tracks
        .iter()
        .enumerate()
        .map(|(idx, t)| (t.id.as_str(), idx))
        .collect();

    let mut visual_clips: Vec<&TimelineClip> = request
        .project
        .clips
        .iter()
        .filter(|c| c.kind == TrackKind::Video && c.asset_id.is_some())
        .collect();
    // Bottommost track (higher index) renders first as background; topmost track (lower index) overlays on top.
    visual_clips.sort_by_key(|c| {
        (
            std::cmp::Reverse(track_order.get(c.track_id.as_str()).copied().unwrap_or(usize::MAX)),
            c.start_ms,
        )
    });

    let mut audio_clips: Vec<&TimelineClip> = request
        .project
        .clips
        .iter()
        .filter(|c| c.kind == TrackKind::Audio && c.asset_id.is_some())
        .collect();
    audio_clips.sort_by_key(|c| c.start_ms);

    let mut caption_clips: Vec<&TimelineClip> = request
        .project
        .clips
        .iter()
        .filter(|c| {
            c.kind == TrackKind::Captions
                && c.caption_props
                    .as_ref()
                    .is_some_and(|cp| request.settings.burn_captions || cp.is_text)
        })
        .collect();
    caption_clips.sort_by_key(|c| c.start_ms);

    let mut effect_clips: Vec<&TimelineClip> = request
        .project
        .clips
        .iter()
        .filter(|c| c.kind == TrackKind::Effects && c.effect_props.is_some())
        .collect();
    effect_clips.sort_by_key(|c| c.start_ms);

    let mut ffmpeg_args: Vec<String> = vec!["-y".to_string()];
    let mut filter_lines: Vec<String> = Vec::new();
    let mut input_idx: usize = 0;

    // 2. Visual clips (video + image) + embedded video audio
    let mut audio_mix_labels: Vec<String> = Vec::new();

    // Detect fast paths for single full-frame video (stream-copy when no captions/transforms, or direct yuv420p without rgba+overlay)
    let single_video_asset = if visual_clips.len() == 1 {
        let clip = visual_clips[0];
        let asset = clip
            .asset_id
            .as_deref()
            .and_then(|id| request.project.assets.iter().find(|a| a.id == id));
        asset.map(|a| (clip, a))
    } else {
        None
    };

    let is_single_default_video = single_video_asset
        .map(|(clip, asset)| {
            let vp = clip.video_props.clone().unwrap_or_default();
            asset.kind == MediaKind::Video
                && clip.start_ms == 0
                && (total_duration_ms - clip.duration_ms).abs() <= 50
                && vp.position_x.abs() < 0.01
                && vp.position_y.abs() < 0.01
                && (vp.scale - 100.0).abs() < 0.01
                && vp.rotation.abs() < 0.01
                && vp.opacity >= 99.9
                && vp.mask_type == "none"
                && vp.brightness.abs() < 0.01
                && vp.contrast.abs() < 0.01
                && vp.saturation.abs() < 0.01
                && vp.temperature.abs() < 0.01
                && !vp.stabilize
                && !vp.reduce_noise
                && !vp.remove_flicker
                && !vp.flip_horizontal
                && !vp.reversed
                && vp.crop_x <= 0.1
                && vp.crop_y <= 0.1
                && vp.crop_w >= 99.9
                && vp.crop_h >= 99.9
                && vp.blur.abs() < 0.01
                && vp.blend_mode == "normal"
        })
        .unwrap_or(false);

    let can_copy_video = is_single_default_video
        && format_lower != "gif"
        && caption_clips.is_empty()
        && effect_clips.is_empty()
        && single_video_asset
            .map(|(clip, asset)| {
                clip.source_start_ms == 0
                    && (clip.duration_ms - asset.duration_ms).abs() <= 200
                    && asset.width == Some(out_w)
                    && asset.height == Some(out_h)
            })
            .unwrap_or(false);

    let mut last_video_label = String::new();

    if can_copy_video {
        let (clip, asset) = single_video_asset.unwrap();
        if !Path::new(&asset.path).is_file() {
            return Err(AppError::new(
                ErrorCode::FileNotFound,
                format!("Media file not found: {}", asset.path),
                None,
            ));
        }
        let dur_sec = (clip.duration_ms as f64) / 1000.0;
        let cur_in = input_idx;
        input_idx += 1;

        ffmpeg_args.push("-i".to_string());
        ffmpeg_args.push(asset.path.clone());

        if asset.has_audio {
            let (audible, track_vol) = track_audible(&clip.track_id);
            if audible && track_vol > 0.001 {
                let a_label = "vaud_0".to_string();
                filter_lines.push(format!(
                    "[{}:a]atrim=0:{:.3},asetpts=PTS-STARTPTS,volume={:.3},aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[{}]",
                    cur_in, dur_sec, track_vol, a_label
                ));
                audio_mix_labels.push(format!("[{}]", a_label));
            }
        }
    } else if is_single_default_video && format_lower != "gif" {
        let (clip, asset) = single_video_asset.unwrap();
        if !Path::new(&asset.path).is_file() {
            return Err(AppError::new(
                ErrorCode::FileNotFound,
                format!("Media file not found: {}", asset.path),
                None,
            ));
        }
        let dur_sec = (clip.duration_ms as f64) / 1000.0;
        let source_start_sec = (clip.source_start_ms as f64) / 1000.0;
        let cur_in = input_idx;
        input_idx += 1;

        ffmpeg_args.push("-ss".to_string());
        ffmpeg_args.push(format!("{:.3}", source_start_sec));
        ffmpeg_args.push("-t".to_string());
        ffmpeg_args.push(format!("{:.3}", dur_sec));
        ffmpeg_args.push("-i".to_string());
        ffmpeg_args.push(asset.path.clone());

        if asset.width == Some(out_w) && asset.height == Some(out_h) {
            filter_lines.push(format!(
                "[{}:v]fps={},setpts=PTS-STARTPTS[vdirect]",
                cur_in, fps
            ));
        } else {
            filter_lines.push(format!(
                "[{}:v]scale=w='max(2,trunc(iw*min({}/iw,{}/ih)/2)*2)':h='max(2,trunc(ih*min({}/iw,{}/ih)/2)*2)':flags=bicubic,pad={}:{}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps={},setpts=PTS-STARTPTS[vdirect]",
                cur_in, out_w, out_h, out_w, out_h, out_w, out_h, fps
            ));
        }
        last_video_label = "vdirect".to_string();

        if asset.has_audio {
            let (audible, track_vol) = track_audible(&clip.track_id);
            if audible && track_vol > 0.001 {
                let a_label = "vaud_0".to_string();
                filter_lines.push(format!(
                    "[{}:a]atrim=0:{:.3},asetpts=PTS-STARTPTS,volume={:.3},aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[{}]",
                    cur_in, dur_sec, track_vol, a_label
                ));
                audio_mix_labels.push(format!("[{}]", a_label));
            }
        }
    } else {
        // 1. Base black canvas
        filter_lines.push(format!(
            "color=c=black:s={}x{}:r={}:d={:.3}[vbase]",
            out_w, out_h, fps, total_sec
        ));
        last_video_label = "vbase".to_string();

        for (idx, clip) in visual_clips.iter().enumerate() {
            let Some(asset_id) = clip.asset_id.as_deref() else {
                continue;
            };
            let Some(asset) = request.project.assets.iter().find(|a| a.id == asset_id) else {
                return Err(AppError::validation(format!(
                    "Missing media asset for clip '{}'.",
                    clip.name
                )));
            };
            if !Path::new(&asset.path).is_file() {
                return Err(AppError::new(
                    ErrorCode::FileNotFound,
                    format!("Media file not found: {}", asset.path),
                    None,
                ));
            }

            let start_sec = (clip.start_ms as f64) / 1000.0;
            let dur_sec = (clip.duration_ms as f64) / 1000.0;
            let end_sec = start_sec + dur_sec;
            let source_start_sec = (clip.source_start_ms as f64) / 1000.0;

            let cur_in = input_idx;
            input_idx += 1;

            match asset.kind {
                MediaKind::Image => {
                    ffmpeg_args.push("-loop".to_string());
                    ffmpeg_args.push("1".to_string());
                    ffmpeg_args.push("-t".to_string());
                    ffmpeg_args.push(format!("{:.3}", dur_sec));
                    ffmpeg_args.push("-i".to_string());
                    ffmpeg_args.push(asset.path.clone());
                }
                MediaKind::Video => {
                    ffmpeg_args.push("-ss".to_string());
                    ffmpeg_args.push(format!("{:.3}", source_start_sec));
                    ffmpeg_args.push("-t".to_string());
                    ffmpeg_args.push(format!("{:.3}", dur_sec));
                    ffmpeg_args.push("-i".to_string());
                    ffmpeg_args.push(asset.path.clone());
                }
                MediaKind::Audio => continue,
            }

            let vp = clip.video_props.clone().unwrap_or_default();
            let scale_factor = (vp.scale / 100.0).clamp(0.1, 3.0);
            let opacity = (vp.opacity / 100.0).clamp(0.0, 1.0);
            let dx = vp.position_x * coord_scale;
            let dy = vp.position_y * coord_scale;

            let cx = (vp.crop_x / 100.0).clamp(0.0, 0.99);
            let cy = (vp.crop_y / 100.0).clamp(0.0, 0.99);
            let cw = (vp.crop_w / 100.0).clamp(0.01, 1.0 - cx);
            let ch = (vp.crop_h / 100.0).clamp(0.01, 1.0 - cy);
            let has_crop = cx > 0.001 || cy > 0.001 || cw < 0.999 || ch < 0.999;

            let mut vchain = format!("[{}:v]", cur_in);
            if has_crop {
                let _ = write!(
                    vchain,
                    "crop=w='max(2,trunc(iw*{:.4}/2)*2)':h='max(2,trunc(ih*{:.4}/2)*2)':x='trunc(iw*{:.4})':y='trunc(ih*{:.4})',",
                    cw, ch, cx, cy
                );
            }
            let _ = write!(
                vchain,
                "scale=w='max(2,trunc(iw*min({}/iw,{}/ih)*{:.4}/2)*2)':h='max(2,trunc(ih*min({}/iw,{}/ih)*{:.4}/2)*2)':flags=bicubic,format=rgba",
                out_w, out_h, scale_factor, out_w, out_h, scale_factor
            );

            if vp.flip_horizontal {
                let _ = write!(vchain, ",hflip");
            }

            if vp.stabilize {
                let _ = write!(vchain, ",deshake");
            }

            if vp.reduce_noise {
                let _ = write!(vchain, ",hqdn3d=4:3:6:4.5");
            }

            if vp.remove_flicker {
                let _ = write!(vchain, ",deflicker");
            }

            if vp.brightness.abs() > 0.1 || vp.contrast.abs() > 0.1 || vp.saturation.abs() > 0.1 {
                let b = (vp.brightness / 100.0).clamp(-1.0, 1.0);
                let c = (1.0 + vp.contrast / 100.0).clamp(0.0, 2.0);
                let s = (1.0 + vp.saturation / 100.0).clamp(0.0, 3.0);
                let _ = write!(
                    vchain,
                    ",eq=brightness={:.3}:contrast={:.3}:saturation={:.3},format=rgba",
                    b, c, s
                );
            }

            if vp.temperature.abs() > 0.1 {
                let t = (vp.temperature / 200.0).clamp(-0.5, 0.5);
                let _ = write!(vchain, ",colorbalance=rs={:.3}:bs={:.3}", t, -t);
            }

            if vp.blur > 0.1 {
                let sigma = (vp.blur / 100.0) * 18.0 * (out_w.min(out_h) as f64 / 720.0);
                if sigma > 0.05 {
                    let _ = write!(vchain, ",gblur=sigma={:.2}", sigma);
                }
            }

            if opacity < 0.999 {
                let _ = write!(vchain, ",colorchannelmixer=aa={:.3}", opacity);
            }

            if vp.rotation.abs() > 0.01 {
                let rad = vp.rotation.to_radians();
                let _ = write!(
                    vchain,
                    ",rotate={:.6}:c=none:ow=rotw({:.6}):oh=roth({:.6})",
                    rad, rad, rad
                );
            }

            let clip_label = format!("vclip_{}", idx);
            let _ = write!(
                vchain,
                ",fps={},setpts=PTS-STARTPTS+{:.3}/TB[{}]",
                fps, start_sec, clip_label
            );
            filter_lines.push(vchain);

            let next_label = format!("vcomp_{}", idx);
            filter_lines.push(format!(
                "[{}][{}]overlay=x='(W-w)/2+{:.1}':y='(H-h)/2+{:.1}':enable='between(t,{:.3},{:.3})':eof_action=pass[{}]",
                last_video_label, clip_label, dx, dy, start_sec, end_sec, next_label
            ));
            last_video_label = next_label;

            if asset.kind == MediaKind::Video && asset.has_audio {
                let (audible, track_vol) = track_audible(&clip.track_id);
                if audible && track_vol > 0.001 {
                    let a_label = format!("vaud_{}", idx);
                    filter_lines.push(format!(
                        "[{}:a]atrim=0:{:.3},asetpts=PTS-STARTPTS,volume={:.3},adelay={}|{},aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[{}]",
                        cur_in, dur_sec, track_vol, clip.start_ms, clip.start_ms, a_label
                    ));
                    audio_mix_labels.push(format!("[{}]", a_label));
                }
            }
        }
    }

    // 2b. Standalone Effect clips (e.g. Blur) applied over the composited video frame
    if !can_copy_video && !effect_clips.is_empty() {
        let short_side_scale = out_w.min(out_h) as f64 / 720.0;
        for (eff_idx, eff_clip) in effect_clips.iter().enumerate() {
            let Some(ep) = eff_clip.effect_props.as_ref() else {
                continue;
            };
            if ep.effect_type == "blur" && ep.blur > 0.1 {
                let sigma = (ep.blur / 100.0) * 18.0 * short_side_scale;
                if sigma > 0.05 {
                    let start_sec = (eff_clip.start_ms as f64) / 1000.0;
                    let end_sec = ((eff_clip.start_ms + eff_clip.duration_ms) as f64) / 1000.0;
                    let dry_label = format!("veff_dry_{}", eff_idx);
                    let wet_label = format!("veff_wet_{}", eff_idx);
                    let blur_label = format!("veff_blur_{}", eff_idx);
                    let out_label = format!("veff_out_{}", eff_idx);
                    filter_lines.push(format!(
                        "[{}]split=2[{}][{}]",
                        last_video_label, dry_label, wet_label
                    ));

                    let mask_type = ep.mask_type.as_deref().unwrap_or("none");
                    let invert = ep.mask_invert.unwrap_or(false);
                    if mask_type != "none" && !invert && (mask_type == "rectangle" || mask_type == "horizontal" || mask_type == "mirror") {
                        let s = (ep.mask_size.unwrap_or(100.0) / 100.0).clamp(0.1, 3.0);
                        let (base_w, base_h) = if let (Some(mw), Some(mh)) = (ep.mask_width, ep.mask_height) {
                            ((mw / 100.0) * out_w as f64, (mh / 100.0) * out_h as f64)
                        } else if mask_type == "horizontal" {
                            (out_w as f64, out_h as f64 * 0.5 * s)
                        } else if mask_type == "mirror" {
                            (out_w as f64, out_h as f64 * 0.36 * s)
                        } else {
                            (out_w as f64 * 0.76 * s, out_h as f64 * 0.76 * s)
                        };
                        let px = ep.mask_position_x.unwrap_or(0.0) * coord_scale;
                        let py = ep.mask_position_y.unwrap_or(0.0) * coord_scale;
                        let cx = out_w as f64 / 2.0 + px;
                        let cy = out_h as f64 / 2.0 + py;
                        let x0 = ((cx - base_w / 2.0).round() as i64).clamp(0, (out_w as i64 - 2).max(0));
                        let y0 = ((cy - base_h / 2.0).round() as i64).clamp(0, (out_h as i64 - 2).max(0));
                        let x1 = ((cx + base_w / 2.0).round() as i64).clamp(x0 + 2, out_w as i64);
                        let y1 = ((cy + base_h / 2.0).round() as i64).clamp(y0 + 2, out_h as i64);
                        let cw = (x1 - x0).max(2);
                        let ch = (y1 - y0).max(2);
                        filter_lines.push(format!(
                            "[{}]crop={}:{}:{}:{},gblur=sigma={:.2}[{}]",
                            wet_label, cw, ch, x0, y0, sigma, blur_label
                        ));
                        filter_lines.push(format!(
                            "[{}][{}]overlay=x={}:y={}:enable='between(t,{:.3},{:.3})':eof_action=pass[{}]",
                            dry_label, blur_label, x0, y0, start_sec, end_sec, out_label
                        ));
                    } else if mask_type == "circle" && !invert {
                        let s = (ep.mask_size.unwrap_or(100.0) / 100.0).clamp(0.1, 3.0);
                        let min_side = out_w.min(out_h) as f64;
                        let (bw, bh) = if let (Some(mw), Some(mh)) = (ep.mask_width, ep.mask_height) {
                            ((mw / 100.0) * out_w as f64, (mh / 100.0) * out_h as f64)
                        } else {
                            let d = min_side * 0.84 * s;
                            (d, d)
                        };
                        let px = ep.mask_position_x.unwrap_or(0.0) * coord_scale;
                        let py = ep.mask_position_y.unwrap_or(0.0) * coord_scale;
                        let cx = out_w as f64 / 2.0 + px;
                        let cy = out_h as f64 / 2.0 + py;
                        let rx = (bw / 2.0).max(2.0);
                        let ry = (bh / 2.0).max(2.0);
                        filter_lines.push(format!(
                            "[{}]gblur=sigma={:.2},format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='if(lte(pow((X-{:.1})/{:.1},2)+pow((Y-{:.1})/{:.1},2),1),255,0)'[{}]",
                            wet_label, sigma, cx, rx, cy, ry, blur_label
                        ));
                        filter_lines.push(format!(
                            "[{}][{}]overlay=enable='between(t,{:.3},{:.3})':eof_action=pass[{}]",
                            dry_label, blur_label, start_sec, end_sec, out_label
                        ));
                    } else {
                        filter_lines.push(format!(
                            "[{}]gblur=sigma={:.2}[{}]",
                            wet_label, sigma, blur_label
                        ));
                        filter_lines.push(format!(
                            "[{}][{}]overlay=enable='between(t,{:.3},{:.3})':eof_action=pass[{}]",
                            dry_label, blur_label, start_sec, end_sec, out_label
                        ));
                    }
                    last_video_label = out_label;
                }
            }
        }
    }

    // 3. Caption burn-in via ASS subtitles
    if !can_copy_video && !caption_clips.is_empty() {
        let ass_content = build_ass_subtitles(&caption_clips, out_w, out_h, coord_scale);
        let ass_path = work_dir.join("captions.ass");
        fs::write(&ass_path, ass_content).map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "Failed to write temporary ASS subtitle file.",
                Some(e.to_string()),
            )
        })?;
        let escaped_ass = escape_ffmpeg_filter_path(&ass_path);
        let captioned_label = "vcap".to_string();
        filter_lines.push(format!(
            "[{}]ass='{}'[{}]",
            last_video_label, escaped_ass, captioned_label
        ));
        last_video_label = captioned_label;
    }

    // Finalize pixel format for H.264 muxing or GIF palette
    if !can_copy_video {
        if format_lower == "gif" {
            filter_lines.push(format!(
                "[{}]split[vgif0][vgif1];[vgif0]palettegen[vpal];[vgif1][vpal]paletteuse[vout]",
                last_video_label
            ));
        } else {
            filter_lines.push(format!("[{}]format=yuv420p[vout]", last_video_label));
        }
    }

    // 4. Dedicated Audio clips
    for (idx, clip) in audio_clips.iter().enumerate() {
        let (audible, track_vol) = track_audible(&clip.track_id);
        if !audible {
            continue;
        }
        let Some(asset_id) = clip.asset_id.as_deref() else {
            continue;
        };
        let Some(asset) = request.project.assets.iter().find(|a| a.id == asset_id) else {
            return Err(AppError::validation(format!(
                "Missing audio asset for clip '{}'.",
                clip.name
            )));
        };
        if !Path::new(&asset.path).is_file() {
            return Err(AppError::new(
                ErrorCode::FileNotFound,
                format!("Audio file not found: {}", asset.path),
                None,
            ));
        }

        let ap = clip.audio_props.clone().unwrap_or_default();
        let speed = ap.speed.clamp(0.2, 4.0);
        let clip_vol = (ap.volume / 100.0).clamp(0.0, 2.0);
        let eff_vol = (track_vol * clip_vol).clamp(0.0, 2.0);
        if eff_vol <= 0.001 {
            continue;
        }

        let source_start_sec = (clip.source_start_ms as f64) / 1000.0;
        let dur_sec = (clip.duration_ms as f64) / 1000.0;
        let source_span_sec = dur_sec * speed;

        let cur_in = input_idx;
        input_idx += 1;

        ffmpeg_args.push("-ss".to_string());
        ffmpeg_args.push(format!("{:.3}", source_start_sec));
        ffmpeg_args.push("-i".to_string());
        ffmpeg_args.push(asset.path.clone());

        let mut achain = format!(
            "[{}:a]atrim=0:{:.3},asetpts=PTS-STARTPTS",
            cur_in, source_span_sec
        );
        if (speed - 1.0).abs() > 0.01 {
            let _ = write!(achain, ",{}", build_atempo_chain(speed));
        }
        if let Some(vc) = ap.voice_changer.as_deref() {
            let vc_filter = match vc {
                "autotune" => Some(",chorus=0.5:0.9:50|60:0.4|0.32:0.25|0.4:2|1.3,treble=g=2"),
                "valley" => Some(",aecho=0.8:0.88:120|240:0.4|0.25,lowpass=f=3500"),
                "3d-surround" => Some(",apulsator=mode=sine:hz=0.25:width=0.9:amount=0.8"),
                "teenager" => Some(",asetrate=48000*1.12,aresample=48000,atempo=0.8929"),
                "energetic" => Some(",asetrate=48000*1.08,aresample=48000,atempo=0.9259,treble=g=3"),
                "sweet" => Some(",asetrate=48000*1.18,aresample=48000,atempo=0.8475,equalizer=f=2400:width_type=o:width=1.5:g=3"),
                "elf" => Some(",asetrate=48000*1.38,aresample=48000,atempo=0.7246"),
                "deep" => Some(",asetrate=48000*0.78,aresample=48000,atempo=1.2821,bass=g=4"),
                "high" => Some(",asetrate=48000*1.28,aresample=48000,atempo=0.7813"),
                "low" => Some(",asetrate=48000*0.84,aresample=48000,atempo=1.1905"),
                "robot" => Some(",afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75"),
                "echo" => Some(",aecho=0.8:0.85:90|180:0.45|0.25"),
                "telephone" => Some(",highpass=f=300,lowpass=f=3400,acompressor=threshold=-20dB:ratio=4"),
                _ => None,
            };
            if let Some(f) = vc_filter {
                achain.push_str(f);
            }
        }
        if ap.fade_in_ms > 0 {
            let fade_in_sec = ((ap.fade_in_ms as f64) / 1000.0).min(dur_sec);
            let _ = write!(achain, ",afade=t=in:st=0:d={:.3}", fade_in_sec);
        }
        if ap.fade_out_ms > 0 {
            let fade_out_sec = ((ap.fade_out_ms as f64) / 1000.0).min(dur_sec);
            let fade_out_start = (dur_sec - fade_out_sec).max(0.0);
            let _ = write!(
                achain,
                ",afade=t=out:st={:.3}:d={:.3}",
                fade_out_start, fade_out_sec
            );
        }
        let a_label = format!("aud_{}", idx);
        let _ = write!(
            achain,
            ",volume={:.3},adelay={}|{},aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[{}]",
            eff_vol, clip.start_ms, clip.start_ms, a_label
        );
        filter_lines.push(achain);
        audio_mix_labels.push(format!("[{}]", a_label));
    }

    // 5. Audio mixdown -> [aout]
    if audio_mix_labels.is_empty() {
        filter_lines.push(format!(
            "anullsrc=r=48000:cl=stereo,atrim=0:{:.3}[aout]",
            total_sec
        ));
    } else if audio_mix_labels.len() == 1 {
        let single = audio_mix_labels[0].trim_matches(|c| c == '[' || c == ']');
        filter_lines.push(format!(
            "[{}]apad=whole_dur={:.3}[aout]",
            single, total_sec
        ));
    } else {
        filter_lines.push(format!(
            "{}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0,apad=whole_dur={:.3}[aout]",
            audio_mix_labels.join(""),
            audio_mix_labels.len(),
            total_sec
        ));
    }

    let filter_script_path = work_dir.join("filter_complex.txt");
    fs::write(&filter_script_path, filter_lines.join(";\n")).map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to write FFmpeg filtergraph script.",
            Some(e.to_string()),
        )
    })?;

    // 6. Muxing [vout] + [aout] into target container
    let (crf, preset, audio_bitrate) = match request.settings.quality.trim().to_ascii_lowercase().as_str() {
        "draft" => ("26", "ultrafast", "128k"),
        "medium" => ("22", "veryfast", "192k"),
        _ => ("18", "fast", "256k"),
    };

    if let Some(parent) = Path::new(out_path_str).parent() {
        if !parent.as_os_str().is_empty() {
            let _ = fs::create_dir_all(parent);
        }
    }

    if format_lower == "gif" {
        ffmpeg_args.extend([
            "-/filter_complex".to_string(),
            filter_script_path.to_string_lossy().to_string(),
            "-map".to_string(),
            "[vout]".to_string(),
            "-t".to_string(),
            format!("{:.3}", total_sec),
            "-loop".to_string(),
            "0".to_string(),
        ]);
    } else if can_copy_video {
        ffmpeg_args.extend([
            "-/filter_complex".to_string(),
            filter_script_path.to_string_lossy().to_string(),
            "-map".to_string(),
            "0:v:0".to_string(),
            "-map".to_string(),
            "[aout]".to_string(),
            "-t".to_string(),
            format!("{:.3}", total_sec),
            "-c:v".to_string(),
            "copy".to_string(),
            "-c:a".to_string(),
            "aac".to_string(),
            "-b:a".to_string(),
            audio_bitrate.to_string(),
            "-ar".to_string(),
            "48000".to_string(),
            "-ac".to_string(),
            "2".to_string(),
        ]);

        if format_lower == "mp4" {
            ffmpeg_args.push("-movflags".to_string());
            ffmpeg_args.push("+faststart".to_string());
        }
    } else {
        ffmpeg_args.extend([
            "-/filter_complex".to_string(),
            filter_script_path.to_string_lossy().to_string(),
            "-map".to_string(),
            "[vout]".to_string(),
            "-map".to_string(),
            "[aout]".to_string(),
            "-t".to_string(),
            format!("{:.3}", total_sec),
            "-c:v".to_string(),
            "libx264".to_string(),
            "-preset".to_string(),
            preset.to_string(),
            "-crf".to_string(),
            crf.to_string(),
            "-c:a".to_string(),
            "aac".to_string(),
            "-b:a".to_string(),
            audio_bitrate.to_string(),
            "-ar".to_string(),
            "48000".to_string(),
            "-ac".to_string(),
            "2".to_string(),
        ]);

        if format_lower == "mp4" {
            ffmpeg_args.push("-movflags".to_string());
            ffmpeg_args.push("+faststart".to_string());
        }
    }

    ffmpeg_args.extend([
        "-threads".to_string(),
        "0".to_string(),
        "-nostats".to_string(),
        "-progress".to_string(),
        "pipe:1".to_string(),
        out_path_str.to_string(),
    ]);

    let mut child = hidden_ffmpeg()
        .args(&ffmpeg_args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "Failed to execute FFmpeg for export.",
                Some(e.to_string()),
            )
        })?;

    if let Ok(mut guard) = ACTIVE_EXPORT_PID.lock() {
        *guard = Some(child.id());
    }

    let stderr_handle = child.stderr.take().map(|mut stderr_pipe| {
        std::thread::spawn(move || {
            let mut buf = String::new();
            let _ = stderr_pipe.read_to_string(&mut buf);
            buf
        })
    });

    if let Some(stdout_pipe) = child.stdout.take() {
        let reader = BufReader::new(stdout_pipe);
        let mut last_emitted_pct = -1.0_f64;
        for line in reader.lines().map_while(Result::ok) {
            if EXPORT_CANCELLED.load(Ordering::SeqCst) {
                break;
            }
            if let Some(val) = line.strip_prefix("out_time_us=") {
                if let Ok(us) = val.trim().parse::<i64>() {
                    let pct = ((us as f64 / 1_000_000.0) / total_sec * 100.0).clamp(0.0, 99.5);
                    if (pct - last_emitted_pct).abs() >= 0.2 {
                        last_emitted_pct = pct;
                        if let Some(ref handle) = app {
                            let _ = handle.emit(
                                "export-progress",
                                ExportProgressPayload { percent: pct },
                            );
                        }
                    }
                }
            } else if line.trim() == "progress=end" {
                if let Some(ref handle) = app {
                    let _ = handle.emit(
                        "export-progress",
                        ExportProgressPayload { percent: 100.0 },
                    );
                }
            }
        }
    }

    let status = child.wait().map_err(|e| {
        if let Ok(mut guard) = ACTIVE_EXPORT_PID.lock() {
            *guard = None;
        }
        AppError::new(
            ErrorCode::InternalError,
            "Failed while waiting for FFmpeg export.",
            Some(e.to_string()),
        )
    })?;

    if let Ok(mut guard) = ACTIVE_EXPORT_PID.lock() {
        *guard = None;
    }

    let stderr_text = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    if EXPORT_CANCELLED.load(Ordering::SeqCst) {
        let _ = fs::remove_file(out_path_str);
        return Err(AppError::validation("Export cancelled."));
    }

    if !status.success() {
        return Err(AppError::new(
            ErrorCode::InternalError,
            "FFmpeg export and muxing failed.",
            Some(stderr_text),
        ));
    }

    if let Some(ref handle) = app {
        let _ = handle.emit(
            "export-progress",
            ExportProgressPayload { percent: 100.0 },
        );
    }

    Ok(())
}
