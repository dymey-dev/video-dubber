use crate::error::{AppError, ErrorCode};
use crate::types::{
    GenerateThumbnailsRequest, GenerateThumbnailsResponse, GetWaveformRequest, GetWaveformResponse,
    ImportMediaRequest, ImportMediaResponse, MediaAsset, MediaKind,
};
use crate::validation::validate_media_path;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use uuid::Uuid;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn resolve_binary(program: &str) -> PathBuf {
    let exe_name = if cfg!(target_os = "windows") && !program.ends_with(".exe") {
        format!("{}.exe", program)
    } else {
        program.to_string()
    };

    if let Ok(current_exe) = std::env::current_exe() {
        if let Some(exe_dir) = current_exe.parent() {
            let candidates = [
                exe_dir.join("bin").join(&exe_name),
                exe_dir.join(&exe_name),
                exe_dir.join("resources").join("bin").join(&exe_name),
            ];
            for candidate in candidates {
                if candidate.is_file() {
                    return candidate;
                }
            }
        }
    }

    let manifest_bin = Path::new(env!("CARGO_MANIFEST_DIR")).join("bin").join(&exe_name);
    if manifest_bin.is_file() {
        return manifest_bin;
    }

    PathBuf::from(program)
}

fn hidden_command(program: &str) -> Command {
    let mut cmd = Command::new(resolve_binary(program));
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

#[derive(Debug, Deserialize)]
struct FfprobeOutput {
    format: Option<FfprobeFormat>,
    streams: Option<Vec<FfprobeStream>>,
}

#[derive(Debug, Deserialize)]
struct FfprobeFormat {
    duration: Option<String>,
}

#[derive(Debug, Deserialize)]
struct FfprobeStream {
    codec_type: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    duration: Option<String>,
}

struct ProbeMetadata {
    duration_ms: i64,
    width: Option<u32>,
    height: Option<u32>,
    has_audio: bool,
}

fn probe_media(path: &str) -> Result<ProbeMetadata, AppError> {
    let output = hidden_command("ffprobe")
        .args([
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            path,
        ])
        .output()
        .map_err(|e| {
            AppError::media_probe(
                "Could not run ffprobe to inspect media file.",
                Some(e.to_string()),
            )
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        return Err(AppError::media_probe(
            format!("Failed to read media metadata for '{}'.", path),
            Some(stderr),
        ));
    }

    let parsed: FfprobeOutput = serde_json::from_slice(&output.stdout).map_err(|e| {
        AppError::media_probe(
            "Failed to parse media metadata from ffprobe.",
            Some(e.to_string()),
        )
    })?;

    let mut width = None;
    let mut height = None;
    let mut has_audio = false;
    let mut stream_duration_sec: Option<f64> = None;

    if let Some(streams) = parsed.streams {
        for s in streams {
            match s.codec_type.as_deref() {
                Some("video") => {
                    if width.is_none() {
                        width = s.width;
                        height = s.height;
                    }
                    if stream_duration_sec.is_none() {
                        stream_duration_sec = s.duration.as_deref().and_then(|d| d.parse::<f64>().ok());
                    }
                }
                Some("audio") => {
                    has_audio = true;
                    if stream_duration_sec.is_none() {
                        stream_duration_sec = s.duration.as_deref().and_then(|d| d.parse::<f64>().ok());
                    }
                }
                _ => {}
            }
        }
    }

    let format_duration_sec = parsed
        .format
        .and_then(|f| f.duration)
        .and_then(|d| d.parse::<f64>().ok());

    let duration_sec = format_duration_sec.or(stream_duration_sec).unwrap_or(0.0);
    let duration_ms = ((duration_sec * 1000.0).round() as i64).max(1);

    Ok(ProbeMetadata {
        duration_ms,
        width,
        height,
        has_audio,
    })
}

fn extract_frame_data_url(path: &str, timestamp_sec: f64, width: u32) -> Option<String> {
    let ts = format!("{:.3}", timestamp_sec.max(0.0));
    let scale = format!("scale={}:-2", width.max(64));

    let output = hidden_command("ffmpeg")
        .args([
            "-v",
            "error",
            "-ss",
            &ts,
            "-i",
            path,
            "-frames:v",
            "1",
            "-vf",
            &scale,
            "-f",
            "image2pipe",
            "-vcodec",
            "mjpeg",
            "-q:v",
            "5",
            "pipe:1",
        ])
        .output()
        .ok()?;

    if !output.status.success() || output.stdout.is_empty() {
        return None;
    }

    Some(format!("data:image/jpeg;base64,{}", BASE64.encode(&output.stdout)))
}

fn extract_waveform_peaks(path: &str, bins: usize) -> Vec<f32> {
    let target_bins = bins.clamp(16, 1024);
    let output = hidden_command("ffmpeg")
        .args([
            "-v",
            "error",
            "-i",
            path,
            "-vn",
            "-ac",
            "1",
            "-ar",
            "8000",
            "-f",
            "s16le",
            "pipe:1",
        ])
        .output();

    let Ok(output) = output else {
        return Vec::new();
    };
    if !output.status.success() || output.stdout.len() < 2 {
        return Vec::new();
    }

    let sample_count = output.stdout.len() / 2;
    let mut peaks = vec![0.0_f32; target_bins];
    let samples_per_bin = (sample_count as f64 / target_bins as f64).max(1.0);

    for (bin_idx, peak) in peaks.iter_mut().enumerate() {
        let start = (bin_idx as f64 * samples_per_bin).floor() as usize;
        let end = (((bin_idx + 1) as f64 * samples_per_bin).ceil() as usize).min(sample_count);
        let mut max_amp = 0.0_f32;
        for i in start..end {
            let byte_idx = i * 2;
            let sample = i16::from_le_bytes([output.stdout[byte_idx], output.stdout[byte_idx + 1]]);
            let norm = (sample as f32).abs() / 32768.0;
            if norm > max_amp {
                max_amp = norm;
            }
        }
        *peak = max_amp.clamp(0.0, 1.0);
    }

    let global_max = peaks.iter().copied().fold(0.0_f32, f32::max);
    if global_max > 0.01 {
        for p in &mut peaks {
            *p = (*p / global_max).clamp(0.05, 1.0);
        }
    }

    peaks
}

pub fn import_single_media_path(raw_path: &str) -> Result<MediaAsset, AppError> {
    let kind = validate_media_path(raw_path)?;
    let meta = probe_media(raw_path)?;

    let name = Path::new(raw_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Untitled Media")
        .to_string();

    let duration_ms = match kind {
        MediaKind::Image if meta.duration_ms <= 100 => 5000,
        _ => meta.duration_ms,
    };

    let thumbnail_data_url = match kind {
        MediaKind::Video => {
            let preview_ts = (duration_ms as f64 / 1000.0 * 0.1).min(1.0);
            extract_frame_data_url(raw_path, preview_ts, 320)
        }
        MediaKind::Image => extract_frame_data_url(raw_path, 0.0, 320),
        MediaKind::Audio => None,
    };

    let waveform_peaks = if kind == MediaKind::Audio || (kind == MediaKind::Video && meta.has_audio) {
        extract_waveform_peaks(raw_path, 160)
    } else {
        Vec::new()
    };

    Ok(MediaAsset {
        id: Uuid::new_v4().to_string(),
        name,
        path: raw_path.to_string(),
        kind,
        duration_ms,
        width: meta.width,
        height: meta.height,
        thumbnail_data_url,
        waveform_peaks,
        has_audio: meta.has_audio,
    })
}

#[tauri::command]
pub async fn import_media(request: ImportMediaRequest) -> Result<ImportMediaResponse, AppError> {
    tauri::async_runtime::spawn_blocking(move || import_media_sync(request))
        .await
        .map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "Media import background task failed.",
                Some(e.to_string()),
            )
        })?
}

pub fn import_media_sync(request: ImportMediaRequest) -> Result<ImportMediaResponse, AppError> {
    if request.paths.is_empty() {
        return Err(AppError::validation("Please select at least one media file to import."));
    }

    let mut assets = Vec::with_capacity(request.paths.len());
    for raw_path in &request.paths {
        assets.push(import_single_media_path(raw_path)?);
    }

    Ok(ImportMediaResponse { assets })
}

#[tauri::command]
pub async fn generate_timeline_thumbnails(
    request: GenerateThumbnailsRequest,
) -> Result<GenerateThumbnailsResponse, AppError> {
    tauri::async_runtime::spawn_blocking(move || generate_timeline_thumbnails_sync(request))
        .await
        .map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "Thumbnail generation background task failed.",
                Some(e.to_string()),
            )
        })?
}

pub fn generate_timeline_thumbnails_sync(
    request: GenerateThumbnailsRequest,
) -> Result<GenerateThumbnailsResponse, AppError> {
    let kind = validate_media_path(&request.path)?;
    if kind != MediaKind::Video {
        return Err(AppError::validation(
            "Thumbnails can only be generated for video files.",
        ));
    }

    if request.count == 0 || request.count > 64 {
        return Err(AppError::validation(
            "Thumbnail count must be between 1 and 64.",
        ));
    }

    let meta = probe_media(&request.path)?;
    let duration_sec = (meta.duration_ms as f64 / 1000.0).max(0.1);
    let mut thumbnails = Vec::with_capacity(request.count as usize);

    for i in 0..request.count {
        let ratio = (i as f64 + 0.5) / request.count as f64;
        let ts = (duration_sec * ratio).min((duration_sec - 0.05).max(0.0));
        if let Some(frame) = extract_frame_data_url(&request.path, ts, request.width.clamp(64, 320)) {
            thumbnails.push(frame);
        }
    }

    if thumbnails.is_empty() {
        return Err(AppError::new(
            ErrorCode::MediaProbeFailed,
            format!("Unable to extract video frames from '{}'.", request.path),
            None,
        ));
    }

    Ok(GenerateThumbnailsResponse { thumbnails })
}

#[tauri::command]
pub async fn get_audio_waveform(request: GetWaveformRequest) -> Result<GetWaveformResponse, AppError> {
    tauri::async_runtime::spawn_blocking(move || get_audio_waveform_sync(request))
        .await
        .map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "Waveform generation background task failed.",
                Some(e.to_string()),
            )
        })?
}

pub fn get_audio_waveform_sync(request: GetWaveformRequest) -> Result<GetWaveformResponse, AppError> {
    let _kind = validate_media_path(&request.path)?;
    if request.bins < 8 || request.bins > 1024 {
        return Err(AppError::validation(
            "Waveform bin count must be between 8 and 1024.",
        ));
    }

    let peaks = extract_waveform_peaks(&request.path, request.bins as usize);
    Ok(GetWaveformResponse { peaks })
}
