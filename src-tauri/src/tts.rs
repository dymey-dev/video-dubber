use crate::error::{AppError, ErrorCode};
use crate::media::import_single_media_path;
use crate::types::{
    ListTtsVoicesResponse, SynthesizeSpeechRequest, SynthesizeSpeechResponse, TtsVoice,
};
use serde::Deserialize;
use std::fs;
use std::process::Command;
use uuid::Uuid;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn hidden_python() -> Command {
    let mut cmd = Command::new("python");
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

#[tauri::command]
pub fn list_tts_voices() -> Result<ListTtsVoicesResponse, AppError> {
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
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        return Err(AppError::new(
            ErrorCode::InternalError,
            "Failed to load Edge TTS voices. Make sure Python and edge-tts are installed.",
            Some(stderr),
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

#[tauri::command]
pub fn synthesize_speech(
    request: SynthesizeSpeechRequest,
) -> Result<SynthesizeSpeechResponse, AppError> {
    let text = request.text.trim();
    if text.is_empty() {
        return Err(AppError::validation("Caption text cannot be empty for speech synthesis."));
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

    let mut args = vec![
        "-m".to_string(),
        "edge_tts".to_string(),
        "--voice".to_string(),
        voice.to_string(),
        "--text".to_string(),
        text.to_string(),
        "--write-media".to_string(),
        out_str.clone(),
    ];

    if let Some(rate) = request.rate.as_deref().map(str::trim).filter(|r| !r.is_empty()) {
        args.push("--rate".to_string());
        args.push(rate.to_string());
    }

    let output = hidden_python()
        .args(&args)
        .output()
        .map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "Could not run Edge TTS synthesis.",
                Some(e.to_string()),
            )
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        return Err(AppError::new(
            ErrorCode::InternalError,
            "Edge TTS failed to generate speech audio.",
            Some(stderr),
        ));
    }

    let mut asset = import_single_media_path(&out_str)?;
    let snippet: String = text.chars().take(24).collect();
    asset.name = format!("TTS - {}.mp3", snippet);

    Ok(SynthesizeSpeechResponse { asset })
}
