use crate::error::AppError;
use crate::types::{AudioTrackRole, MediaKind, ProjectDocument, TimelineTrack, TrackKind};
use std::collections::HashSet;
use std::path::Path;

const VIDEO_EXTENSIONS: &[&str] = &["mp4", "mov", "mkv", "webm", "avi", "m4v"];
const AUDIO_EXTENSIONS: &[&str] = &["wav", "mp3"];
const IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "bmp"];

pub fn validate_media_path(path: &str) -> Result<MediaKind, AppError> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(AppError::validation("Media file path cannot be empty."));
    }

    let p = Path::new(trimmed);
    if !p.exists() || !p.is_file() {
        return Err(AppError::not_found(format!(
            "Media file does not exist: {}",
            trimmed
        )));
    }

    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if VIDEO_EXTENSIONS.contains(&ext.as_str()) {
        Ok(MediaKind::Video)
    } else if AUDIO_EXTENSIONS.contains(&ext.as_str()) {
        Ok(MediaKind::Audio)
    } else if IMAGE_EXTENSIONS.contains(&ext.as_str()) {
        Ok(MediaKind::Image)
    } else {
        Err(AppError::unsupported_media(format!(
            "Unsupported media format '.{}'. Supported video: mp4, mov, mkv, webm, avi, m4v. Supported audio: wav, mp3. Supported image: png, jpg, jpeg, webp, gif, bmp.",
            ext
        )))
    }
}

pub fn default_tracks() -> Vec<TimelineTrack> {
    vec![
        TimelineTrack {
            id: "track-captions".to_string(),
            name: "Captions".to_string(),
            kind: TrackKind::Captions,
            audio_role: None,
            muted: false,
            solo: false,
            volume: 100.0,
        },
        TimelineTrack {
            id: "track-video".to_string(),
            name: "Video".to_string(),
            kind: TrackKind::Video,
            audio_role: None,
            muted: false,
            solo: false,
            volume: 100.0,
        },
        TimelineTrack {
            id: "track-audio".to_string(),
            name: "Audio".to_string(),
            kind: TrackKind::Audio,
            audio_role: Some(AudioTrackRole::Primary),
            muted: false,
            solo: false,
            volume: 100.0,
        },
    ]
}

pub fn validate_project(project: &ProjectDocument) -> Result<(), AppError> {
    if project.version != 1 {
        return Err(AppError::validation(format!(
            "Unsupported project version: {}. Expected version 1.",
            project.version
        )));
    }

    if project.id.trim().is_empty() {
        return Err(AppError::validation("Project ID cannot be empty."));
    }

    if project.name.trim().is_empty() {
        return Err(AppError::validation("Project name cannot be empty."));
    }

    let mut track_map = std::collections::HashMap::new();
    for track in &project.tracks {
        if track.id.trim().is_empty() {
            return Err(AppError::validation("Track ID cannot be empty."));
        }
        if !track.volume.is_finite() || track.volume < 0.0 || track.volume > 200.0 {
            return Err(AppError::validation(format!(
                "Track '{}' has invalid volume ({}). Must be between 0 and 200.",
                track.name, track.volume
            )));
        }
        if track_map.insert(track.id.clone(), track.kind).is_some() {
            return Err(AppError::validation(format!(
                "Duplicate track ID '{}'.",
                track.id
            )));
        }
    }

    let mut asset_ids = HashSet::new();
    for asset in &project.assets {
        if asset.id.trim().is_empty() {
            return Err(AppError::validation("Media asset ID cannot be empty."));
        }
        if asset.duration_ms < 0 {
            return Err(AppError::validation(format!(
                "Media asset '{}' has negative duration.",
                asset.name
            )));
        }
        if !asset_ids.insert(asset.id.clone()) {
            return Err(AppError::validation(format!(
                "Duplicate media asset ID '{}'.",
                asset.id
            )));
        }
    }

    let mut clip_ids = HashSet::new();
    for clip in &project.clips {
        if clip.id.trim().is_empty() {
            return Err(AppError::validation("Clip ID cannot be empty."));
        }
        if !clip_ids.insert(clip.id.clone()) {
            return Err(AppError::validation(format!(
                "Duplicate clip ID '{}'.",
                clip.id
            )));
        }
        if clip.start_ms < 0 {
            return Err(AppError::validation(format!(
                "Clip '{}' cannot start before 0 ms.",
                clip.name
            )));
        }
        if clip.duration_ms <= 0 {
            return Err(AppError::validation(format!(
                "Clip '{}' duration must be greater than 0 ms.",
                clip.name
            )));
        }
        if clip.source_start_ms < 0 {
            return Err(AppError::validation(format!(
                "Clip '{}' source start cannot be negative.",
                clip.name
            )));
        }
        let Some(track_kind) = track_map.get(&clip.track_id) else {
            return Err(AppError::validation(format!(
                "Clip '{}' references unknown track '{}'.",
                clip.name, clip.track_id
            )));
        };
        if *track_kind != clip.kind {
            return Err(AppError::validation(format!(
                "Clip '{}' kind does not match its track kind.",
                clip.name
            )));
        }

        if let Some(vp) = &clip.video_props {
            if !vp.opacity.is_finite() || vp.opacity < 0.0 || vp.opacity > 100.0 {
                return Err(AppError::validation(format!(
                    "Video clip '{}' opacity must be between 0 and 100.",
                    clip.name
                )));
            }
            if !vp.scale.is_finite() || vp.scale <= 0.0 || vp.scale > 1000.0 {
                return Err(AppError::validation(format!(
                    "Video clip '{}' scale must be between 1 and 1000.",
                    clip.name
                )));
            }
        }

        if let Some(ap) = &clip.audio_props {
            if !ap.volume.is_finite() || ap.volume < 0.0 || ap.volume > 200.0 {
                return Err(AppError::validation(format!(
                    "Audio clip '{}' volume must be between 0 and 200.",
                    clip.name
                )));
            }
            if ap.fade_in_ms < 0 || ap.fade_out_ms < 0 {
                return Err(AppError::validation(format!(
                    "Audio clip '{}' fade durations cannot be negative.",
                    clip.name
                )));
            }
            if !ap.speed.is_finite() || ap.speed < 0.1 || ap.speed > 10.0 {
                return Err(AppError::validation(format!(
                    "Audio clip '{}' speed must be between 0.1x and 10x.",
                    clip.name
                )));
            }
        }

        if let Some(cp) = &clip.caption_props {
            if cp.font_size < 8 || cp.font_size > 200 {
                return Err(AppError::validation(format!(
                    "Caption '{}' font size must be between 8 and 200.",
                    clip.name
                )));
            }
            if !cp.opacity.is_finite() || cp.opacity < 0.0 || cp.opacity > 100.0 {
                return Err(AppError::validation(format!(
                    "Caption '{}' opacity must be between 0 and 100.",
                    clip.name
                )));
            }
            if !cp.scale.is_finite() || cp.scale <= 0.0 || cp.scale > 1000.0 {
                return Err(AppError::validation(format!(
                    "Caption '{}' scale must be between 1 and 1000.",
                    clip.name
                )));
            }
        }
    }

    Ok(())
}
