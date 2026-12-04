use crate::error::{AppError, ErrorCode};
use crate::types::{CaptionCue, ImportCaptionsRequest, ImportCaptionsResponse};
use std::fs;
use std::path::Path;

const CAPTION_EXTENSIONS: &[&str] = &["srt", "vtt", "txt"];

fn parse_timestamp_ms(raw: &str) -> Option<i64> {
    let cleaned = raw.trim().replace(',', ".");
    let parts: Vec<&str> = cleaned.split(':').collect();
    let (hours, minutes, sec_part) = match parts.len() {
        2 => (0_i64, parts[0].trim().parse::<i64>().ok()?, parts[1].trim()),
        3 => (
            parts[0].trim().parse::<i64>().ok()?,
            parts[1].trim().parse::<i64>().ok()?,
            parts[2].trim(),
        ),
        _ => return None,
    };

    let (secs, millis) = if let Some((s, ms)) = sec_part.split_once('.') {
        let s_val = s.parse::<i64>().ok()?;
        let ms_digits: String = ms.chars().take(3).collect();
        let padded = format!("{:0<3}", ms_digits);
        let ms_val = padded.parse::<i64>().ok()?;
        (s_val, ms_val)
    } else {
        (sec_part.parse::<i64>().ok()?, 0_i64)
    };

    if hours < 0 || minutes < 0 || secs < 0 || millis < 0 {
        return None;
    }

    Some(((hours * 3600) + (minutes * 60) + secs) * 1000 + millis)
}

fn parse_time_range(line: &str) -> Option<(i64, i64)> {
    let (left, right_raw) = line.split_once("-->")?;
    let start_ms = parse_timestamp_ms(left)?;
    // VTT cue lines can have trailing settings like "align:start position:0%"
    let right_token = right_raw.trim().split_whitespace().next()?;
    let end_ms = parse_timestamp_ms(right_token)?;
    let duration_ms = (end_ms - start_ms).max(200);
    Some((start_ms, duration_ms))
}

fn strip_basic_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.trim().to_string()
}

pub fn parse_srt_or_vtt(content: &str) -> Vec<CaptionCue> {
    let normalized = content
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n");

    let mut cues = Vec::new();
    for block in normalized.split("\n\n") {
        let lines: Vec<&str> = block
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .collect();
        if lines.is_empty() {
            continue;
        }

        let first_upper = lines[0].to_ascii_uppercase();
        if first_upper.starts_with("WEBVTT")
            || first_upper.starts_with("NOTE")
            || first_upper.starts_with("STYLE")
            || first_upper.starts_with("REGION")
        {
            continue;
        }

        let range_idx = lines.iter().position(|l| l.contains("-->"));
        let Some(idx) = range_idx else {
            continue;
        };

        let Some((start_ms, duration_ms)) = parse_time_range(lines[idx]) else {
            continue;
        };

        let text = strip_basic_tags(&lines[idx + 1..].join(" "));
        if text.is_empty() {
            continue;
        }

        cues.push(CaptionCue {
            start_ms,
            duration_ms,
            text,
        });
    }

    cues
}

pub fn parse_txt(content: &str) -> Vec<CaptionCue> {
    let normalized = content
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n");

    // If the .txt actually contains `-->` ranges, reuse SRT/VTT parser
    if normalized.contains("-->") {
        let range_cues = parse_srt_or_vtt(&normalized);
        if !range_cues.is_empty() {
            return range_cues;
        }
    }

    let mut cues = Vec::new();
    let mut cursor_ms = 0_i64;
    let default_duration_ms = 3000_i64;

    for raw_line in normalized.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }

        // Support optional `[MM:SS.mmm] text` or `[HH:MM:SS] text`
        if line.starts_with('[') {
            if let Some((bracketed, rest)) = line[1..].split_once(']') {
                if let Some(ts_ms) = parse_timestamp_ms(bracketed) {
                    let text = rest.trim().to_string();
                    if !text.is_empty() {
                        cues.push(CaptionCue {
                            start_ms: ts_ms,
                            duration_ms: default_duration_ms,
                            text,
                        });
                        cursor_ms = ts_ms + default_duration_ms;
                        continue;
                    }
                }
            }
        }

        cues.push(CaptionCue {
            start_ms: cursor_ms,
            duration_ms: default_duration_ms,
            text: line.to_string(),
        });
        cursor_ms += default_duration_ms;
    }

    // Adjust overlapping durations for bracketed timestamps
    for i in 0..cues.len().saturating_sub(1) {
        let next_start = cues[i + 1].start_ms;
        if next_start > cues[i].start_ms && cues[i].start_ms + cues[i].duration_ms > next_start {
            cues[i].duration_ms = (next_start - cues[i].start_ms).max(300);
        }
    }

    cues
}

#[tauri::command]
pub async fn import_captions(request: ImportCaptionsRequest) -> Result<ImportCaptionsResponse, AppError> {
    tauri::async_runtime::spawn_blocking(move || import_captions_sync(request))
        .await
        .map_err(|e| {
            AppError::new(
                ErrorCode::InternalError,
                "Caption import background task failed.",
                Some(e.to_string()),
            )
        })?
}

pub fn import_captions_sync(request: ImportCaptionsRequest) -> Result<ImportCaptionsResponse, AppError> {
    let trimmed = request.path.trim();
    if trimmed.is_empty() {
        return Err(AppError::validation("Caption file path cannot be empty."));
    }

    let path = Path::new(trimmed);
    if !path.exists() || !path.is_file() {
        return Err(AppError::not_found(format!(
            "Caption file does not exist: {}",
            trimmed
        )));
    }

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if !CAPTION_EXTENSIONS.contains(&ext.as_str()) {
        return Err(AppError::unsupported_media(format!(
            "Unsupported caption format '.{}'. Supported formats: .srt, .vtt, .txt.",
            ext
        )));
    }

    let content = fs::read_to_string(path).map_err(|e| {
        AppError::new(
            ErrorCode::ProjectReadFailed,
            format!("Failed to read caption file '{}'.", trimmed),
            Some(e.to_string()),
        )
    })?;

    let cues = match ext.as_str() {
        "srt" | "vtt" => parse_srt_or_vtt(&content),
        "txt" => parse_txt(&content),
        _ => Vec::new(),
    };

    if cues.is_empty() {
        return Err(AppError::validation(
            "No valid caption entries were found in the selected file.",
        ));
    }

    Ok(ImportCaptionsResponse { cues })
}
