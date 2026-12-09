use crate::error::{AppError, ErrorCode};
use crate::types::{
    GenerateThumbnailsRequest, GenerateThumbnailsResponse, GetWaveformRequest, GetWaveformResponse,
    ImportMediaRequest, ImportMediaResponse, MediaAsset, MediaKind,
};
use crate::validation::validate_media_path;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};
use tauri::Emitter;
use uuid::Uuid;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
#[cfg(target_os = "windows")]
const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;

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

fn hidden_low_prio_command(program: &str) -> Command {
    let mut cmd = Command::new(resolve_binary(program));
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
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
    codec_name: Option<String>,
    pix_fmt: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    duration: Option<String>,
}

struct ProbeMetadata {
    duration_ms: i64,
    width: Option<u32>,
    height: Option<u32>,
    has_audio: bool,
    video_codec: Option<String>,
    video_pix_fmt: Option<String>,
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
    let mut video_codec: Option<String> = None;
    let mut video_pix_fmt: Option<String> = None;

    if let Some(streams) = parsed.streams {
        for s in streams {
            match s.codec_type.as_deref() {
                Some("video") => {
                    if width.is_none() {
                        width = s.width;
                        height = s.height;
                    }
                    if video_codec.is_none() {
                        video_codec = s.codec_name.clone();
                        video_pix_fmt = s.pix_fmt.clone();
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
        video_codec,
        video_pix_fmt,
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

fn extract_waveform_peaks(path: &str, bins: usize, duration_ms: i64) -> Vec<f32> {
    let target_bins = bins.clamp(16, 1024);
    let sample_rate = 1000_usize;
    let mut child = match hidden_low_prio_command("ffmpeg")
        .args([
            "-v",
            "error",
            "-i",
            path,
            "-vn",
            "-ac",
            "1",
            "-ar",
            "1000",
            "-f",
            "s16le",
            "pipe:1",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(c) => c,
        Err(_) => return Vec::new(),
    };

    let Some(mut stdout) = child.stdout.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return Vec::new();
    };

    let expected_samples = if duration_ms > 0 {
        ((duration_ms as f64 / 1000.0) * sample_rate as f64).max(target_bins as f64)
    } else {
        (60.0 * sample_rate as f64).max(target_bins as f64)
    };

    let mut peaks = vec![0.0_f32; target_bins];
    let mut buf = [0_u8; 16384];
    let mut carry: Option<u8> = None;
    let mut sample_idx: usize = 0;

    loop {
        let n = match stdout.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        let mut i = 0;
        if let Some(prev_byte) = carry.take() {
            if n > 0 {
                let sample = i16::from_le_bytes([prev_byte, buf[0]]);
                let norm = (sample as f32).abs() / 32768.0;
                let bin = (((sample_idx as f64 / expected_samples) * target_bins as f64) as usize)
                    .min(target_bins - 1);
                if norm > peaks[bin] {
                    peaks[bin] = norm;
                }
                sample_idx += 1;
                i = 1;
            }
        }
        while i + 1 < n {
            let sample = i16::from_le_bytes([buf[i], buf[i + 1]]);
            let norm = (sample as f32).abs() / 32768.0;
            let bin = (((sample_idx as f64 / expected_samples) * target_bins as f64) as usize)
                .min(target_bins - 1);
            if norm > peaks[bin] {
                peaks[bin] = norm;
            }
            sample_idx += 1;
            i += 2;
        }
        if i < n {
            carry = Some(buf[i]);
        }
    }

    let status = child.wait().ok();
    if sample_idx == 0 || !status.map(|s| s.success()).unwrap_or(false) {
        return Vec::new();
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

    // Keep import instant for long files (> 2 min); frontend fetches full waveform in background.
    let waveform_peaks = if (kind == MediaKind::Audio || (kind == MediaKind::Video && meta.has_audio))
        && duration_ms <= 120_000
    {
        extract_waveform_peaks(raw_path, 360, duration_ms)
    } else {
        Vec::new()
    };

    // Only attach an already-cached H.264 proxy during import; transcoding runs asynchronously after import.
    let preview_path = if kind == MediaKind::Video {
        find_cached_h264_preview_proxy(
            raw_path,
            meta.video_codec.as_deref(),
            meta.video_pix_fmt.as_deref(),
        )
    } else {
        None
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
        preview_path,
    })
}

fn compute_proxy_paths(
    raw_path: &str,
    video_codec: Option<&str>,
    video_pix_fmt: Option<&str>,
) -> Option<(PathBuf, PathBuf, PathBuf)> {
    let codec = video_codec.unwrap_or("").to_ascii_lowercase();
    let pix_fmt = video_pix_fmt.unwrap_or("yuv420p").to_ascii_lowercase();
    let is_web_h264 =
        (codec == "h264" || codec == "avc1") && (pix_fmt == "yuv420p" || pix_fmt == "yuvj420p");
    if is_web_h264 {
        return None;
    }

    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};

    let mut hasher = DefaultHasher::new();
    raw_path.hash(&mut hasher);
    if let Ok(md) = std::fs::metadata(raw_path) {
        md.len().hash(&mut hasher);
        if let Ok(modified) = md.modified() {
            if let Ok(dur) = modified.duration_since(std::time::UNIX_EPOCH) {
                dur.as_secs().hash(&mut hasher);
            }
        }
    }
    let key = format!("{:016x}", hasher.finish());

    let proxy_dir = std::env::temp_dir().join("cutline-proxies");
    let proxy_path = proxy_dir.join(format!("{}.mp4", key));
    let tmp_path = proxy_dir.join(format!("{}.tmp.mp4", key));
    Some((proxy_dir, proxy_path, tmp_path))
}

fn find_cached_h264_preview_proxy(
    raw_path: &str,
    video_codec: Option<&str>,
    video_pix_fmt: Option<&str>,
) -> Option<String> {
    let (_, proxy_path, _) = compute_proxy_paths(raw_path, video_codec, video_pix_fmt)?;
    if proxy_path.is_file() && std::fs::metadata(&proxy_path).map(|m| m.len() > 0).unwrap_or(false) {
        Some(proxy_path.to_string_lossy().to_string())
    } else {
        None
    }
}

fn ensure_h264_preview_proxy(
    raw_path: &str,
    video_codec: Option<&str>,
    video_pix_fmt: Option<&str>,
) -> Option<String> {
    let (proxy_dir, proxy_path, tmp_path) = compute_proxy_paths(raw_path, video_codec, video_pix_fmt)?;
    let _ = std::fs::create_dir_all(&proxy_dir);
    if proxy_path.is_file() && std::fs::metadata(&proxy_path).map(|m| m.len() > 0).unwrap_or(false) {
        return Some(proxy_path.to_string_lossy().to_string());
    }
    let tmp_str = tmp_path.to_string_lossy().to_string();
    let out = hidden_low_prio_command("ffmpeg")
        .args([
            "-y",
            "-v",
            "error",
            "-i",
            raw_path,
            "-vf",
            "scale='min(720,iw)':-2:flags=fast_bilinear",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-tune",
            "fastdecode",
            "-crf",
            "24",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "96k",
            "-ac",
            "2",
            "-movflags",
            "+faststart",
            &tmp_str,
        ])
        .output()
        .ok()?;

    if out.status.success() && tmp_path.is_file() {
        let _ = std::fs::rename(&tmp_path, &proxy_path);
        if proxy_path.is_file() {
            return Some(proxy_path.to_string_lossy().to_string());
        }
    } else {
        let _ = std::fs::remove_file(&tmp_path);
    }

    None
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

#[tauri::command]
pub async fn prepare_video_proxy(path: String) -> Result<Option<String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let kind = validate_media_path(&path)?;
        if kind != MediaKind::Video {
            return Ok(None);
        }
        let meta = probe_media(&path)?;
        Ok(ensure_h264_preview_proxy(
            &path,
            meta.video_codec.as_deref(),
            meta.video_pix_fmt.as_deref(),
        ))
    })
    .await
    .map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Video proxy task failed.",
            Some(e.to_string()),
        )
    })?
}

pub fn import_media_sync(request: ImportMediaRequest) -> Result<ImportMediaResponse, AppError> {
    if request.paths.is_empty() {
        return Err(AppError::validation("Please select at least one media file to import."));
    }

    let count = request.paths.len();
    if count == 1 {
        let asset = import_single_media_path(&request.paths[0])?;
        return Ok(ImportMediaResponse { assets: vec![asset] });
    }

    let next_idx = AtomicUsize::new(0);
    let slots: std::sync::Mutex<Vec<Option<Result<MediaAsset, AppError>>>> =
        std::sync::Mutex::new((0..count).map(|_| None).collect());
    let worker_count = count.min(4);

    std::thread::scope(|scope| {
        for _ in 0..worker_count {
            scope.spawn(|| loop {
                let i = next_idx.fetch_add(1, Ordering::SeqCst);
                if i >= count {
                    break;
                }
                let res = import_single_media_path(&request.paths[i]);
                if let Ok(mut guard) = slots.lock() {
                    guard[i] = Some(res);
                }
            });
        }
    });

    let results = slots.into_inner().unwrap_or_default();
    let mut assets = Vec::with_capacity(count);
    for slot in results {
        if let Some(res) = slot {
            assets.push(res?);
        }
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
    let count = request.count as usize;
    let width = request.width.clamp(64, 320);

    let next_idx = AtomicUsize::new(0);
    let slots: std::sync::Mutex<Vec<Option<String>>> =
        std::sync::Mutex::new(vec![None; count]);
    let worker_count = count.min(4);

    std::thread::scope(|scope| {
        for _ in 0..worker_count {
            scope.spawn(|| loop {
                let i = next_idx.fetch_add(1, Ordering::SeqCst);
                if i >= count {
                    break;
                }
                let ratio = (i as f64 + 0.5) / count as f64;
                let ts = (duration_sec * ratio).min((duration_sec - 0.05).max(0.0));
                if let Some(frame) = extract_frame_data_url(&request.path, ts, width) {
                    if let Ok(mut guard) = slots.lock() {
                        guard[i] = Some(frame);
                    }
                }
            });
        }
    });

    let thumbnails: Vec<String> = slots
        .into_inner()
        .unwrap_or_default()
        .into_iter()
        .flatten()
        .collect();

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

    let duration_ms = probe_media(&request.path).map(|m| m.duration_ms).unwrap_or(0);
    let peaks = extract_waveform_peaks(&request.path, request.bins as usize, duration_ms);
    Ok(GetWaveformResponse { peaks })
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReverseProgressPayload {
    clip_id: String,
    percent: f64,
}

#[tauri::command]
pub async fn reverse_video_clip(
    app: tauri::AppHandle,
    clip_id: String,
    path: String,
    source_start_ms: i64,
    duration_ms: i64,
) -> Result<MediaAsset, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        reverse_video_clip_sync(Some(app), &clip_id, &path, source_start_ms, duration_ms)
    })
    .await
    .map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Video reverse background task failed.",
            Some(e.to_string()),
        )
    })?
}

fn emit_reverse_progress(app: Option<&tauri::AppHandle>, clip_id: &str, percent: f64) {
    if let Some(handle) = app {
        let _ = handle.emit(
            "reverse-progress",
            ReverseProgressPayload {
                clip_id: clip_id.to_string(),
                percent: percent.clamp(0.0, 100.0),
            },
        );
    }
}

fn reverse_video_clip_sync(
    app: Option<tauri::AppHandle>,
    clip_id: &str,
    path: &str,
    source_start_ms: i64,
    duration_ms: i64,
) -> Result<MediaAsset, AppError> {
    let kind = validate_media_path(path)?;
    if kind != MediaKind::Video {
        return Err(AppError::validation("Only video clips can be reversed."));
    }

    let meta = probe_media(path)?;
    let rev_dir = std::env::temp_dir().join("cutline_reverse");
    std::fs::create_dir_all(&rev_dir).map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to create temporary reverse directory.",
            Some(e.to_string()),
        )
    })?;

    let job_id = Uuid::new_v4();
    let chunk_dir = rev_dir.join(format!("job_{}", job_id));
    std::fs::create_dir_all(&chunk_dir).map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to create temporary reverse chunk directory.",
            Some(e.to_string()),
        )
    })?;

    let out_path = rev_dir.join(format!("rev_{}.mp4", job_id));
    let out_str = out_path.to_string_lossy().to_string();

    let total_start_ms = source_start_ms.max(0);
    let total_dur_ms = duration_ms.max(200);
    const CHUNK_MS: i64 = 6000;

    // Build chunks in reverse chronological order so concat produces reversed video
    // while bounding per-worker RAM and maximizing multi-core throughput.
    let mut chunks: Vec<(i64, i64)> = Vec::new();
    let mut cursor_end = total_start_ms + total_dur_ms;
    while cursor_end > total_start_ms {
        let chunk_start = (cursor_end - CHUNK_MS).max(total_start_ms);
        let chunk_dur = cursor_end - chunk_start;
        chunks.push((chunk_start, chunk_dur));
        cursor_end = chunk_start;
    }

    emit_reverse_progress(app.as_ref(), clip_id, 1.0);

    let total_chunks = chunks.len().max(1);
    let worker_count = total_chunks.min(3);
    let per_worker_threads = if worker_count == 1 { "0" } else { "4" };

    let next_idx = AtomicUsize::new(0);
    let completed_ms = AtomicI64::new(0);
    let first_err: std::sync::Mutex<Option<AppError>> = std::sync::Mutex::new(None);
    let chunk_results: std::sync::Mutex<Vec<Option<PathBuf>>> =
        std::sync::Mutex::new(vec![None; total_chunks]);

    std::thread::scope(|scope| {
        for _ in 0..worker_count {
            scope.spawn(|| {
                loop {
                    if first_err.lock().map(|g| g.is_some()).unwrap_or(true) {
                        break;
                    }
                    let idx = next_idx.fetch_add(1, Ordering::SeqCst);
                    if idx >= total_chunks {
                        break;
                    }

                    let (c_start_ms, c_dur_ms) = chunks[idx];
                    let chunk_out = chunk_dir.join(format!("chunk_{:04}.mp4", idx));
                    let start_sec = (c_start_ms as f64) / 1000.0;
                    let dur_sec = (c_dur_ms as f64) / 1000.0;

                    let mut args = vec![
                        "-y".to_string(),
                        "-ss".to_string(),
                        format!("{:.3}", start_sec),
                        "-t".to_string(),
                        format!("{:.3}", dur_sec),
                        "-i".to_string(),
                        path.to_string(),
                        "-vf".to_string(),
                        "reverse".to_string(),
                    ];

                    if meta.has_audio {
                        args.push("-af".to_string());
                        args.push("areverse".to_string());
                        args.push("-c:a".to_string());
                        args.push("aac".to_string());
                    } else {
                        args.push("-an".to_string());
                    }

                    args.extend([
                        "-c:v".to_string(),
                        "libx264".to_string(),
                        "-preset".to_string(),
                        "ultrafast".to_string(),
                        "-tune".to_string(),
                        "fastdecode".to_string(),
                        "-crf".to_string(),
                        "22".to_string(),
                        "-threads".to_string(),
                        per_worker_threads.to_string(),
                        "-pix_fmt".to_string(),
                        "yuv420p".to_string(),
                        "-progress".to_string(),
                        "pipe:1".to_string(),
                        "-nostats".to_string(),
                        chunk_out.to_string_lossy().to_string(),
                    ]);

                    let mut child = match hidden_low_prio_command("ffmpeg")
                        .args(&args)
                        .stdout(Stdio::piped())
                        .stderr(Stdio::piped())
                        .spawn()
                    {
                        Ok(c) => c,
                        Err(e) => {
                            if let Ok(mut g) = first_err.lock() {
                                if g.is_none() {
                                    *g = Some(AppError::new(
                                        ErrorCode::InternalError,
                                        "Could not run FFmpeg to reverse video.",
                                        Some(e.to_string()),
                                    ));
                                }
                            }
                            break;
                        }
                    };

                    if let Some(stdout_pipe) = child.stdout.take() {
                        let reader = BufReader::new(stdout_pipe);
                        let mut last_pct = -1.0_f64;
                        for line in reader.lines().map_while(Result::ok) {
                            if let Some(val) = line.strip_prefix("out_time_us=") {
                                if let Ok(us) = val.trim().parse::<i64>() {
                                    let done_so_far = completed_ms.load(Ordering::Relaxed);
                                    let chunk_done = (us as f64 / 1000.0).min(c_dur_ms as f64);
                                    let overall = ((done_so_far as f64
                                        + (chunk_done / worker_count as f64))
                                        / total_dur_ms as f64)
                                        * 95.0;
                                    if (overall - last_pct).abs() >= 2.0 {
                                        last_pct = overall;
                                        emit_reverse_progress(
                                            app.as_ref(),
                                            clip_id,
                                            overall.clamp(1.0, 95.0),
                                        );
                                    }
                                }
                            }
                        }
                    }

                    let output = match child.wait_with_output() {
                        Ok(o) => o,
                        Err(e) => {
                            if let Ok(mut g) = first_err.lock() {
                                if g.is_none() {
                                    *g = Some(AppError::new(
                                        ErrorCode::InternalError,
                                        "Failed waiting for FFmpeg reverse process.",
                                        Some(e.to_string()),
                                    ));
                                }
                            }
                            break;
                        }
                    };

                    if !output.status.success() {
                        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
                        if let Ok(mut g) = first_err.lock() {
                            if g.is_none() {
                                *g = Some(AppError::new(
                                    ErrorCode::InternalError,
                                    "FFmpeg failed to reverse video clip.",
                                    Some(stderr),
                                ));
                            }
                        }
                        break;
                    }

                    let new_done = completed_ms.fetch_add(c_dur_ms, Ordering::SeqCst) + c_dur_ms;
                    let done_pct =
                        ((new_done as f64) / (total_dur_ms as f64) * 95.0).clamp(1.0, 95.0);
                    emit_reverse_progress(app.as_ref(), clip_id, done_pct);

                    if let Ok(mut res) = chunk_results.lock() {
                        res[idx] = Some(chunk_out);
                    }
                }
            });
        }
    });

    if let Some(err) = first_err.into_inner().ok().flatten() {
        let _ = std::fs::remove_dir_all(&chunk_dir);
        return Err(err);
    }

    let chunk_paths: Vec<PathBuf> = chunk_results
        .into_inner()
        .map_err(|_| AppError::new(ErrorCode::InternalError, "Reverse lock poisoned.", None))?
        .into_iter()
        .flatten()
        .collect();

    if chunk_paths.len() != total_chunks {
        let _ = std::fs::remove_dir_all(&chunk_dir);
        return Err(AppError::new(
            ErrorCode::InternalError,
            "Some reversed segments failed to complete.",
            None,
        ));
    }

    if chunk_paths.len() == 1 {
        std::fs::rename(&chunk_paths[0], &out_path)
            .or_else(|_| std::fs::copy(&chunk_paths[0], &out_path).map(|_| ()))
            .map_err(|e| {
                let _ = std::fs::remove_dir_all(&chunk_dir);
                AppError::new(
                    ErrorCode::InternalError,
                    "Failed to finalize reversed video clip.",
                    Some(e.to_string()),
                )
            })?;
    } else {
        let list_path = chunk_dir.join("concat_list.txt");
        let list_content = chunk_paths
            .iter()
            .map(|p| {
                let escaped = p.to_string_lossy().replace('\'', "'\\''");
                format!("file '{}'", escaped)
            })
            .collect::<Vec<_>>()
            .join("\n");

        std::fs::write(&list_path, list_content).map_err(|e| {
            let _ = std::fs::remove_dir_all(&chunk_dir);
            AppError::new(
                ErrorCode::InternalError,
                "Failed to write reverse concat list.",
                Some(e.to_string()),
            )
        })?;

        let concat_out = hidden_low_prio_command("ffmpeg")
            .args([
                "-y",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                &list_path.to_string_lossy(),
                "-c",
                "copy",
                &out_str,
            ])
            .output()
            .map_err(|e| {
                let _ = std::fs::remove_dir_all(&chunk_dir);
                AppError::new(
                    ErrorCode::InternalError,
                    "Failed to concatenate reversed video segments.",
                    Some(e.to_string()),
                )
            })?;

        if !concat_out.status.success() {
            let stderr = String::from_utf8_lossy(&concat_out.stderr).to_string();
            let _ = std::fs::remove_dir_all(&chunk_dir);
            return Err(AppError::new(
                ErrorCode::InternalError,
                "FFmpeg concat failed for reversed video.",
                Some(stderr),
            ));
        }
    }

    let _ = std::fs::remove_dir_all(&chunk_dir);
    emit_reverse_progress(app.as_ref(), clip_id, 100.0);

    let thumb = extract_frame_data_url(&out_str, 0.0, 320);
    let name = Path::new(path)
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| format!("{} (Reversed)", n))
        .unwrap_or_else(|| "Reversed Video".to_string());

    Ok(MediaAsset {
        id: Uuid::new_v4().to_string(),
        name,
        path: out_str,
        kind: MediaKind::Video,
        duration_ms: total_dur_ms,
        width: meta.width,
        height: meta.height,
        thumbnail_data_url: thumb,
        waveform_peaks: Vec::new(),
        has_audio: meta.has_audio,
        preview_path: None,
    })
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct IsolateVocalProgressPayload {
    clip_id: String,
    percent: f64,
}

fn emit_isolate_progress(app: Option<&tauri::AppHandle>, clip_id: &str, percent: f64) {
    if let Some(handle) = app {
        let _ = handle.emit(
            "isolate-vocal-progress",
            IsolateVocalProgressPayload {
                clip_id: clip_id.to_string(),
                percent: percent.clamp(0.0, 100.0),
            },
        );
    }
}

#[tauri::command]
pub async fn isolate_vocal(
    app: tauri::AppHandle,
    clip_id: String,
    path: String,
    mode: String,
    source_start_ms: i64,
    duration_ms: i64,
) -> Result<MediaAsset, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        isolate_vocal_sync(
            Some(app),
            &clip_id,
            &path,
            &mode,
            source_start_ms,
            duration_ms,
        )
    })
    .await
    .map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Vocal isolation background task failed.",
            Some(e.to_string()),
        )
    })?
}

fn isolate_vocal_sync(
    app: Option<tauri::AppHandle>,
    clip_id: &str,
    path: &str,
    mode: &str,
    source_start_ms: i64,
    duration_ms: i64,
) -> Result<MediaAsset, AppError> {
    let _kind = validate_media_path(path)?;
    if mode != "keep" && mode != "remove" {
        return Err(AppError::validation(
            "Isolate vocal mode must be 'keep' or 'remove'.",
        ));
    }

    let stems_root = std::env::temp_dir().join("cutline_stems");
    std::fs::create_dir_all(&stems_root).map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to create temporary stems directory.",
            Some(e.to_string()),
        )
    })?;

    let job_id = Uuid::new_v4();
    let job_dir = stems_root.join(format!("job_{}", job_id));
    let out_dir = job_dir.join("out");
    std::fs::create_dir_all(&out_dir).map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to create temporary demucs job directory.",
            Some(e.to_string()),
        )
    })?;

    struct JobDirGuard(PathBuf);
    impl Drop for JobDirGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    let _guard = JobDirGuard(job_dir.clone());

    emit_isolate_progress(app.as_ref(), clip_id, 5.0);

    let in_wav = job_dir.join("input.wav");
    let in_wav_str = in_wav.to_string_lossy().to_string();
    let ss_sec = (source_start_ms.max(0) as f64) / 1000.0;
    let dur_sec = (duration_ms.max(100) as f64) / 1000.0;

    let extract_out = hidden_low_prio_command("ffmpeg")
        .args([
            "-y",
            "-v",
            "error",
            "-ss",
            &format!("{ss_sec:.3}"),
            "-t",
            &format!("{dur_sec:.3}"),
            "-i",
            path,
            "-vn",
            "-ar",
            "44100",
            "-ac",
            "2",
            "-c:a",
            "pcm_s16le",
            &in_wav_str,
        ])
        .output()
        .map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "Failed to run FFmpeg for vocal isolation audio extraction.",
                Some(e.to_string()),
            )
        })?;

    if !extract_out.status.success() || !in_wav.is_file() {
        let stderr = String::from_utf8_lossy(&extract_out.stderr).to_string();
        return Err(AppError::new(
            ErrorCode::InternalError,
            "Failed to extract audio stream for vocal isolation.",
            Some(stderr),
        ));
    }

    emit_isolate_progress(app.as_ref(), clip_id, 15.0);

    let out_dir_str = out_dir.to_string_lossy().to_string();
    let mut py_cmd = Command::new("python");
    py_cmd
        .env("PYTHONUTF8", "1")
        .env("PYTHONIOENCODING", "utf-8")
        .args([
            "-u",
            "-m",
            "demucs",
            "--two-stems=vocals",
            "-n",
            "htdemucs",
            "-j",
            "4",
            "-o",
            &out_dir_str,
            &in_wav_str,
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    py_cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);

    let mut child = py_cmd.spawn().map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to start Python Demucs (htdemucs).",
            Some(e.to_string()),
        )
    })?;

    let mut stderr_buf = String::new();
    if let Some(mut stderr) = child.stderr.take() {
        let mut chunk = [0_u8; 512];
        let mut line_acc = String::new();
        while let Ok(n) = stderr.read(&mut chunk) {
            if n == 0 {
                break;
            }
            let text = String::from_utf8_lossy(&chunk[..n]);
            stderr_buf.push_str(&text);
            line_acc.push_str(&text);
            if line_acc.contains('%') {
                for part in line_acc.split(&['\r', '\n'][..]) {
                    if let Some(pct_idx) = part.find('%') {
                        let num_str: String = part[..pct_idx]
                            .chars()
                            .rev()
                            .take_while(|c| c.is_ascii_digit() || *c == '.')
                            .collect::<String>()
                            .chars()
                            .rev()
                            .collect();
                        if let Ok(pct) = num_str.parse::<f64>() {
                            emit_isolate_progress(app.as_ref(), clip_id, 15.0 + pct * 0.8);
                        }
                    }
                }
                line_acc.clear();
            }
        }
    }

    let status = child.wait().map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed waiting for Demucs (htdemucs) process.",
            Some(e.to_string()),
        )
    })?;

    if !status.success() {
        let details = if stderr_buf.contains("No module named") {
            "Demucs is not installed in Python. Run: pip install demucs".to_string()
        } else {
            stderr_buf
        };
        return Err(AppError::new(
            ErrorCode::InternalError,
            "Demucs (htdemucs) vocal separation failed.",
            Some(details),
        ));
    }

    let stem_filename = if mode == "keep" {
        "vocals.wav"
    } else {
        "no_vocals.wav"
    };
    let generated_stem = out_dir.join("htdemucs").join("input").join(stem_filename);
    if !generated_stem.is_file() {
        return Err(AppError::new(
            ErrorCode::InternalError,
            format!("Demucs output stem '{}' was not created.", stem_filename),
            None,
        ));
    }

    let final_stem = stems_root.join(format!("stem_{}_{}.wav", mode, job_id));
    std::fs::copy(&generated_stem, &final_stem).map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to save isolated vocal stem.",
            Some(e.to_string()),
        )
    })?;

    emit_isolate_progress(app.as_ref(), clip_id, 98.0);
    let final_str = final_stem.to_string_lossy().to_string();
    let mut asset = import_single_media_path(&final_str)?;
    let suffix = if mode == "keep" {
        "Vocals"
    } else {
        "Instrumental"
    };
    asset.name = Path::new(path)
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| format!("{} ({})", n, suffix))
        .unwrap_or_else(|| format!("Audio ({})", suffix));

    emit_isolate_progress(app.as_ref(), clip_id, 100.0);
    Ok(asset)
}
