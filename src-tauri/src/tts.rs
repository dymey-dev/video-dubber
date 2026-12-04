use crate::error::{AppError, ErrorCode};
use crate::media::import_single_media_path;
use crate::types::{
    ListTtsVoicesResponse, SynthesizeSpeechRequest, SynthesizeSpeechResponse, TtsVoice,
};
use serde::Deserialize;
use std::fs;
use std::io::Write;
use std::process::{Command, Stdio};
use uuid::Uuid;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn hidden_python() -> Command {
    let mut cmd = Command::new("python");
    cmd.env("PYTHONUTF8", "1");
    cmd.env("PYTHONIOENCODING", "utf-8");
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

#[derive(Debug, Deserialize)]
struct RawEdgeVoice {
    #[serde(rename = "ShortName")]
    short_name: String,
    #[serde(rename = "FriendlyName")]
    friendly_name: Option<String>,
    #[serde(rename = "Locale")]
    locale: String,
    #[serde(rename = "Gender")]
    gender: Option<String>,
}

fn locale_to_category(locale: &str) -> String {
    let lower = locale.to_ascii_lowercase();
    if lower.starts_with("km-") {
        "Khmer".to_string()
    } else if lower == "en-us" {
        "English (US)".to_string()
    } else if lower == "en-gb" {
        "English (UK)".to_string()
    } else if lower.starts_with("en-") {
        "English (Other)".to_string()
    } else if lower.starts_with("zh-") {
        "Chinese".to_string()
    } else if lower.starts_with("vi-") {
        "Vietnamese".to_string()
    } else if lower.starts_with("th-") {
        "Thai".to_string()
    } else if lower.starts_with("id-") {
        "Indonesian".to_string()
    } else if lower.starts_with("ja-") {
        "Japanese".to_string()
    } else if lower.starts_with("ko-") {
        "Korean".to_string()
    } else if lower.starts_with("fr-") {
        "French".to_string()
    } else if lower.starts_with("es-") {
        "Spanish".to_string()
    } else if lower.starts_with("de-") {
        "German".to_string()
    } else {
        "Other".to_string()
    }
}

fn clean_friendly_name(short_name: &str, raw_friendly: Option<&str>) -> String {
    if let Some(f) = raw_friendly {
        let trimmed = f
            .trim()
            .strip_prefix("Microsoft ")
            .unwrap_or(f.trim());
        if let Some((name_part, _)) = trimmed.split_once(" Online") {
            return name_part.trim().to_string();
        }
        return trimmed.to_string();
    }
    short_name.to_string()
}

fn format_tts_error(stderr: &str, fallback_msg: &str) -> AppError {
    let lower = stderr.to_ascii_lowercase();
    if lower.contains("getaddrinfo failed")
        || lower.contains("clientconnectordnserror")
        || lower.contains("nameresolutionerror")
        || lower.contains("clientconnectorerror")
    {
        return AppError::new(
            ErrorCode::InternalError,
            "Cannot connect to Edge TTS server.",
            Some("Please check your internet or DNS connection and try again.".to_string()),
        );
    }

    if lower.contains("noaudioreceived") {
        return AppError::new(
            ErrorCode::InternalError,
            "Edge TTS returned no audio.",
            Some("Check the caption text or selected voice and try again.".to_string()),
        );
    }

    if lower.contains("timeout") || lower.contains("timed out") {
        return AppError::new(
            ErrorCode::InternalError,
            "Edge TTS request timed out.",
            Some("Your connection may be slow or unstable. Please try again.".to_string()),
        );
    }

    if lower.contains("no module named 'edge_tts'") || lower.contains("no module named \"edge_tts\"") {
        return AppError::new(
            ErrorCode::InternalError,
            "edge-tts is not installed in Python.",
            Some("Run: pip install edge-tts".to_string()),
        );
    }

    let summary = stderr
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(|l| l.to_string());

    AppError::new(ErrorCode::InternalError, fallback_msg, summary)
}

#[tauri::command]
pub async fn list_tts_voices() -> Result<ListTtsVoicesResponse, AppError> {
    tauri::async_runtime::spawn_blocking(list_tts_voices_sync)
        .await
        .map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "TTS voice list background task failed.",
                Some(e.to_string()),
            )
        })?
}

pub fn list_tts_voices_sync() -> Result<ListTtsVoicesResponse, AppError> {
    let script = "import asyncio, json, edge_tts; print(json.dumps(asyncio.run(edge_tts.list_voices())))";
    let output = hidden_python()
        .args(["-c", script])
        .output()
        .map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "Could not run Python to load Edge TTS voices.",
                Some(e.to_string()),
            )
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format_tts_error(
            &stderr,
            "Failed to load Edge TTS voices. Make sure Python and edge-tts are installed.",
        ));
    }

    let raw_voices: Vec<RawEdgeVoice> = serde_json::from_slice(&output.stdout).map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to parse Edge TTS voice list.",
            Some(e.to_string()),
        )
    })?;

    let voices = raw_voices
        .into_iter()
        .map(|v| {
            let category = locale_to_category(&v.locale);
            let friendly_name = clean_friendly_name(&v.short_name, v.friendly_name.as_deref());
            TtsVoice {
                short_name: v.short_name,
                friendly_name,
                locale: v.locale,
                gender: v.gender.unwrap_or_else(|| "Neutral".to_string()),
                category,
            }
        })
        .collect();

    Ok(ListTtsVoicesResponse { voices })
}

fn strip_gender_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find('[') {
        out.push_str(&rest[..start]);
        let after_bracket = &rest[start + 1..];
        if let Some(end) = after_bracket.find(']') {
            let inner = after_bracket[..end].trim();
            if inner.eq_ignore_ascii_case("male") || inner.eq_ignore_ascii_case("female") {
                rest = &after_bracket[end + 1..];
                continue;
            }
        }
        out.push('[');
        rest = after_bracket;
    }
    out.push_str(rest);
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[tauri::command]
pub async fn synthesize_speech(
    request: SynthesizeSpeechRequest,
) -> Result<SynthesizeSpeechResponse, AppError> {
    tauri::async_runtime::spawn_blocking(move || synthesize_speech_sync(request))
        .await
        .map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "TTS synthesis background task failed.",
                Some(e.to_string()),
            )
        })?
}

pub fn synthesize_speech_sync(
    request: SynthesizeSpeechRequest,
) -> Result<SynthesizeSpeechResponse, AppError> {
    let raw_text = request.text.trim();
    if raw_text.is_empty() {
        return Err(AppError::validation("Caption text cannot be empty for speech synthesis."));
    }

    let cleaned_text = strip_gender_tags(raw_text);
    if !cleaned_text.chars().any(char::is_alphanumeric) {
        return Err(AppError::validation(
            "Caption text contains no speakable characters for speech synthesis.",
        ));
    }

    let voice = request.voice.trim();
    if voice.is_empty() {
        return Err(AppError::validation("Please select an Edge TTS voice."));
    }

    let tts_dir = std::env::temp_dir().join("cutline_tts");
    fs::create_dir_all(&tts_dir).map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Failed to create temporary directory for TTS audio.",
            Some(e.to_string()),
        )
    })?;

    let out_path = tts_dir.join(format!("tts_{}.mp3", Uuid::new_v4()));
    let out_str = out_path.to_string_lossy().to_string();

    let payload = serde_json::json!({
        "text": cleaned_text,
        "voice": voice,
        "rate": request.rate.as_deref().map(str::trim).filter(|r| !r.is_empty()),
        "out": out_str,
    });

    let script = r#"
import asyncio, json, sys, time, edge_tts
p = json.loads(sys.stdin.buffer.read().decode('utf-8'))
t = p['text'].encode('utf-8', 'ignore').decode('utf-8').strip()
kw = {'rate': p['rate']} if p.get('rate') else {}
last_err = None
for attempt in range(3):
    try:
        asyncio.run(edge_tts.Communicate(t, p['voice'], **kw).save(p['out']))
        last_err = None
        break
    except Exception as e:
        last_err = e
        if attempt < 2:
            time.sleep(0.6 * (attempt + 1))
if last_err is not None:
    raise last_err
"#;

    let mut child = hidden_python()
        .args(["-c", script])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "Could not run Edge TTS synthesis.",
                Some(e.to_string()),
            )
        })?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(payload.to_string().as_bytes());
    }

    let output = child.wait_with_output().map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Could not run Edge TTS synthesis.",
            Some(e.to_string()),
        )
    })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format_tts_error(
            &stderr,
            "Edge TTS failed to generate speech audio.",
        ));
    }

    let mut asset = import_single_media_path(&out_str)?;
    let snippet: String = cleaned_text.chars().take(24).collect();
    asset.name = format!("TTS - {}.mp3", snippet);

    Ok(SynthesizeSpeechResponse { asset })
}
