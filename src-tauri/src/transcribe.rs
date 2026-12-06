use crate::error::{AppError, ErrorCode};
use crate::export::build_atempo_chain;
use crate::media::resolve_binary;
use crate::types::{
    TranscribeTrackRequest, TranscribeTrackResponse, TranscriptSegment,
};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use tauri::Emitter;
use uuid::Uuid;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TranscriptProgressPayload {
    percent: f64,
    message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ClipManifestEntry {
    clip_id: String,
    wav_path: String,
    start_ms: i64,
    duration_ms: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TranscribeManifest {
    model_size: String,
    language: Option<String>,
    clips: Vec<ClipManifestEntry>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum RunnerMessage {
    Progress {
        percent: f64,
        message: String,
    },
    Result {
        language: String,
        #[serde(rename = "languageProbability")]
        language_probability: f64,
        segments: Vec<TranscriptSegment>,
    },
    Error {
        message: String,
        details: Option<String>,
    },
}

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn hidden_bin(program: &str) -> Command {
    let mut cmd = Command::new(resolve_binary(program));
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

fn hidden_python() -> Command {
    let mut cmd = Command::new("python");
    cmd.env("PYTHONUTF8", "1");
    cmd.env("PYTHONIOENCODING", "utf-8");
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

fn extract_clip_wav(
    input_path: &str,
    out_wav: &Path,
    source_start_ms: i64,
    source_duration_ms: i64,
    speed: f64,
) -> Result<bool, AppError> {
    let ss_sec = (source_start_ms.max(0) as f64) / 1000.0;
    let dur_sec = (source_duration_ms.max(50) as f64) / 1000.0;
    let out_str = out_wav.to_string_lossy().to_string();

    let mut args = vec![
        "-y".to_string(),
        "-v".to_string(),
        "error".to_string(),
        "-ss".to_string(),
        format!("{ss_sec:.3}"),
        "-t".to_string(),
        format!("{dur_sec:.3}"),
        "-i".to_string(),
        input_path.to_string(),
        "-vn".to_string(),
    ];

    if (speed - 1.0).abs() > 0.005 {
        let chain = build_atempo_chain(speed);
        if !chain.is_empty() {
            args.push("-af".to_string());
            args.push(chain);
        }
    }

    args.extend([
        "-ar".to_string(),
        "16000".to_string(),
        "-ac".to_string(),
        "1".to_string(),
        "-c:a".to_string(),
        "pcm_s16le".to_string(),
        out_str,
    ]);

    let output = hidden_bin("ffmpeg").args(&args).output().map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to run FFmpeg for audio extraction.",
            Some(e.to_string()),
        )
    })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        // Clips without an audio stream fail extraction cleanly; skip them instead of failing the track.
        if stderr.contains("does not contain any stream")
            || stderr.contains("Stream map")
            || stderr.contains("matches no streams")
        {
            return Ok(false);
        }
        return Err(AppError::new(
            ErrorCode::InternalError,
            "FFmpeg failed while preparing clip audio for transcription.",
            Some(stderr),
        ));
    }

    let len = fs::metadata(out_wav).map(|m| m.len()).unwrap_or(0);
    Ok(len > 44)
}

const TRANSCRIBE_RUNNER_PY: &str = r#"import json
import sys
import uuid
import wave

import numpy as np

def emit(obj):
    print(json.dumps(obj, ensure_ascii=False), flush=True)

def main():
    if len(sys.argv) < 2:
        emit({"type": "error", "message": "Missing manifest path."})
        return

    with open(sys.argv[1], "r", encoding="utf-8") as f:
        manifest = json.load(f)

    try:
        import ctranslate2
        from faster_whisper import WhisperModel
    except Exception as exc:
        emit({
            "type": "error",
            "message": "faster-whisper is not installed in Python.",
            "details": f"Run: pip install faster-whisper ({exc})"
        })
        return

    model_size = manifest.get("modelSize") or "large-v3"
    language = manifest.get("language") or None
    if language == "auto":
        language = None
    clips = manifest.get("clips") or []
    if not clips:
        emit({"type": "result", "language": language or "unknown", "languageProbability": 0.0, "segments": []})
        return

    emit({"type": "progress", "percent": 5.0, "message": f"Loading Faster-Whisper ({model_size})..."})

    use_cuda = False
    try:
        use_cuda = ctranslate2.get_cuda_device_count() > 0
    except Exception:
        use_cuda = False

    def load_model(device, compute_type):
        return WhisperModel(model_size, device=device, compute_type=compute_type)

    model = None
    active_device = "cuda" if use_cuda else "cpu"
    try:
        model = load_model(active_device, "float16" if use_cuda else "int8")
    except Exception:
        active_device = "cpu"
        try:
            model = load_model("cpu", "int8")
        except Exception as exc:
            emit({"type": "error", "message": f"Failed to load Whisper model '{model_size}'.", "details": str(exc)})
            return

    all_segments = []
    detected_lang = language or "unknown"
    detected_prob = 0.0
    total_clips = len(clips)
    sentence_end_chars = (".", "!", "?", "。", "！", "？", "។")

    def split_phrase_words(words, clip_start_ms, clip_end_ms):
        if not words:
            return []
        phrases = []
        buf = []
        max_words = 12
        max_dur_ms = 4500
        pause_split_ms = 420

        for idx, w in enumerate(words):
            w_start = max(clip_start_ms, min(clip_end_ms, clip_start_ms + int(round(w.start * 1000))))
            w_end = max(w_start + 1, min(clip_end_ms, clip_start_ms + int(round(w.end * 1000))))
            w_text = (w.word or "")
            w_obj = {
                "word": w_text,
                "startMs": w_start,
                "endMs": w_end,
                "probability": float(getattr(w, "probability", 1.0) or 1.0),
            }

            if buf:
                gap = w_start - buf[-1]["endMs"]
                span = w_end - buf[0]["startMs"]
                prev_trimmed = buf[-1]["word"].strip()
                ends_sentence = prev_trimmed.endswith(sentence_end_chars)
                if ends_sentence or gap >= pause_split_ms or len(buf) >= max_words or span >= max_dur_ms:
                    phrases.append(buf)
                    buf = []
            buf.append(w_obj)

        if buf:
            phrases.append(buf)
        return phrases

    def load_wav_float32(wav_path):
        with wave.open(wav_path, "rb") as wf:
            frames = wf.readframes(wf.getnframes())
        return np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0

    def transcribe_clip(active_model, wav_path):
        audio = load_wav_float32(wav_path)
        return active_model.transcribe(
            audio,
            language=language,
            task="transcribe",
            beam_size=5,
            best_of=5,
            patience=1.2,
            temperature=[0.0, 0.2, 0.4],
            word_timestamps=True,
            vad_filter=False,
            condition_on_previous_text=False,
            hallucination_silence_threshold=1.5,
            no_speech_threshold=0.85,
            log_prob_threshold=-1.2,
            compression_ratio_threshold=2.6,
        )

    for c_idx, clip in enumerate(clips):
        clip_id = clip["clipId"]
        wav_path = clip["wavPath"]
        clip_start_ms = int(clip["startMs"])
        clip_duration_ms = max(1, int(clip["durationMs"]))
        clip_end_ms = clip_start_ms + clip_duration_ms
        base_pct = 10.0 + (c_idx / total_clips) * 85.0
        span_pct = 85.0 / total_clips

        emit({
            "type": "progress",
            "percent": round(base_pct, 1),
            "message": f"Transcribing clip {c_idx + 1}/{total_clips}..."
        })

        try:
            segments_iter, info = transcribe_clip(model, wav_path)
            raw_segments = []
            for seg in segments_iter:
                raw_segments.append(seg)
                seg_rel = min(1.0, max(0.0, (seg.end * 1000.0) / clip_duration_ms))
                emit({
                    "type": "progress",
                    "percent": round(base_pct + seg_rel * span_pct, 1),
                    "message": f"Transcribing clip {c_idx + 1}/{total_clips} ({int(seg_rel * 100)}%)..."
                })
        except Exception as exc:
            if active_device == "cuda":
                active_device = "cpu"
                emit({"type": "progress", "percent": round(base_pct, 1), "message": "Switching to CPU fallback..."})
                try:
                    model = load_model("cpu", "int8")
                    segments_iter, info = transcribe_clip(model, wav_path)
                    raw_segments = list(segments_iter)
                except Exception as cpu_exc:
                    emit({"type": "error", "message": "Faster-Whisper transcription failed.", "details": str(cpu_exc)})
                    return
            else:
                emit({"type": "error", "message": "Faster-Whisper transcription failed.", "details": str(exc)})
                return

        if c_idx == 0:
            detected_lang = getattr(info, "language", None) or detected_lang
            detected_prob = float(getattr(info, "language_probability", 0.0) or 0.0)

        for seg in raw_segments:
            words = list(getattr(seg, "words", None) or [])
            if words:
                for phrase in split_phrase_words(words, clip_start_ms, clip_end_ms):
                    text = "".join(w["word"] for w in phrase).strip()
                    if not text:
                        continue
                    s_ms = phrase[0]["startMs"]
                    e_ms = max(s_ms + 40, phrase[-1]["endMs"])
                    if all_segments and all_segments[-1]["clipId"] == clip_id and s_ms < all_segments[-1]["endMs"]:
                        s_ms = all_segments[-1]["endMs"]
                        e_ms = max(s_ms + 40, e_ms)
                    e_ms = min(clip_end_ms, e_ms)
                    if e_ms <= s_ms:
                        continue
                    all_segments.append({
                        "id": str(uuid.uuid4()),
                        "clipId": clip_id,
                        "startMs": s_ms,
                        "endMs": e_ms,
                        "text": text,
                        "words": phrase,
                    })
            else:
                text = (seg.text or "").strip()
                if not text:
                    continue
                s_ms = max(clip_start_ms, min(clip_end_ms, clip_start_ms + int(round(seg.start * 1000))))
                e_ms = max(s_ms + 40, min(clip_end_ms, clip_start_ms + int(round(seg.end * 1000))))
                if all_segments and all_segments[-1]["clipId"] == clip_id and s_ms < all_segments[-1]["endMs"]:
                    s_ms = all_segments[-1]["endMs"]
                    e_ms = max(s_ms + 40, e_ms)
                e_ms = min(clip_end_ms, e_ms)
                if e_ms <= s_ms:
                    continue
                all_segments.append({
                    "id": str(uuid.uuid4()),
                    "clipId": clip_id,
                    "startMs": s_ms,
                    "endMs": e_ms,
                    "text": text,
                    "words": [],
                })

    emit({"type": "progress", "percent": 100.0, "message": "Transcription complete."})
    emit({
        "type": "result",
        "language": detected_lang,
        "languageProbability": round(detected_prob, 4),
        "segments": all_segments,
    })

if __name__ == "__main__":
    main()
"#;

#[tauri::command]
pub async fn transcribe_track(
    app: tauri::AppHandle,
    request: TranscribeTrackRequest,
) -> Result<TranscribeTrackResponse, AppError> {
    if request.clips.is_empty() {
        return Err(AppError::new(
            ErrorCode::ValidationError,
            "No clips found on the selected track to transcribe.",
            None,
        ));
    }

    tauri::async_runtime::spawn_blocking(move || transcribe_track_blocking(&app, request))
        .await
        .map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "Transcription task failed unexpectedly.",
                Some(e.to_string()),
            )
        })?
}

fn transcribe_track_blocking(
    app: &tauri::AppHandle,
    request: TranscribeTrackRequest,
) -> Result<TranscribeTrackResponse, AppError> {
    let temp_dir = std::env::temp_dir().join(format!("video-dubber-transcribe-{}", Uuid::new_v4()));
    fs::create_dir_all(&temp_dir).map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Could not create temporary directory for transcription.",
            Some(e.to_string()),
        )
    })?;
    let _guard = TempDirGuard(temp_dir.clone());

    let _ = app.emit(
        "transcript-progress",
        TranscriptProgressPayload {
            percent: 1.0,
            message: "Preparing track audio...".to_string(),
        },
    );

    let mut manifest_clips = Vec::new();
    for (idx, clip) in request.clips.iter().enumerate() {
        if !Path::new(&clip.path).exists() {
            return Err(AppError::new(
                ErrorCode::FileNotFound,
                format!("Media file not found: {}", clip.path),
                None,
            ));
        }
        let wav_path = temp_dir.join(format!("clip_{idx}.wav"));
        let has_audio = extract_clip_wav(
            &clip.path,
            &wav_path,
            clip.source_start_ms,
            clip.source_duration_ms,
            clip.speed,
        )?;
        if has_audio {
            manifest_clips.push(ClipManifestEntry {
                clip_id: clip.clip_id.clone(),
                wav_path: wav_path.to_string_lossy().to_string(),
                start_ms: clip.start_ms,
                duration_ms: clip.duration_ms,
            });
        }
    }

    if manifest_clips.is_empty() {
        return Err(AppError::new(
            ErrorCode::ValidationError,
            "The selected track has no audio stream to transcribe.",
            None,
        ));
    }

    let manifest_path = temp_dir.join("manifest.json");
    let script_path = temp_dir.join("transcribe_runner.py");
    let manifest = TranscribeManifest {
        model_size: request
            .model_size
            .unwrap_or_else(|| "large-v3".to_string()),
        language: request.language,
        clips: manifest_clips,
    };

    let manifest_json = serde_json::to_string(&manifest).map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to serialize transcription manifest.",
            Some(e.to_string()),
        )
    })?;
    fs::write(&manifest_path, manifest_json).map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to write transcription manifest.",
            Some(e.to_string()),
        )
    })?;
    fs::write(&script_path, TRANSCRIBE_RUNNER_PY).map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to write transcription runner script.",
            Some(e.to_string()),
        )
    })?;

    let mut child = hidden_python()
        .args([
            "-u",
            script_path.to_string_lossy().as_ref(),
            manifest_path.to_string_lossy().as_ref(),
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "Could not launch Python for Faster-Whisper transcription.",
                Some(e.to_string()),
            )
        })?;

    let stdout = child.stdout.take().ok_or_else(|| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to capture transcription output.",
            None,
        )
    })?;

    let reader = BufReader::new(stdout);
    let mut final_result: Option<TranscribeTrackResponse> = None;
    let mut runner_error: Option<AppError> = None;

    for line_res in reader.lines() {
        let line = match line_res {
            Ok(l) => l,
            Err(_) => continue,
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(msg) = serde_json::from_str::<RunnerMessage>(trimmed) {
            match msg {
                RunnerMessage::Progress { percent, message } => {
                    let _ = app.emit(
                        "transcript-progress",
                        TranscriptProgressPayload { percent, message },
                    );
                }
                RunnerMessage::Result {
                    language,
                    language_probability,
                    segments,
                } => {
                    final_result = Some(TranscribeTrackResponse {
                        language,
                        language_probability,
                        segments,
                    });
                }
                RunnerMessage::Error { message, details } => {
                    runner_error = Some(AppError::new(ErrorCode::InternalError, message, details));
                }
            }
        }
    }

    let output = child.wait_with_output().map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed waiting for Faster-Whisper process.",
            Some(e.to_string()),
        )
    })?;

    if let Some(err) = runner_error {
        return Err(err);
    }

    if let Some(res) = final_result {
        return Ok(res);
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(AppError::new(
        ErrorCode::InternalError,
        "Faster-Whisper did not return a transcription result.",
        if stderr.is_empty() { None } else { Some(stderr) },
    ))
}
