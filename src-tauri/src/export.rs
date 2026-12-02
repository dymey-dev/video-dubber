use crate::error::{AppError, ErrorCode};
use crate::types::{ExportRequest, ExportStatusResponse};
use crate::validation::validate_project;

#[tauri::command]
pub fn get_export_status() -> ExportStatusResponse {
    ExportStatusResponse {
        implemented: false,
        status_message: "Video rendering is not yet implemented in this build. Export settings are validated, and full FFmpeg timeline compositing will be enabled in a future release.".to_string(),
        supported_formats: vec!["mp4".to_string(), "mov".to_string()],
    }
}

#[tauri::command]
pub fn export_project(request: ExportRequest) -> Result<(), AppError> {
    validate_project(&request.project)?;

    if request.output_path.trim().is_empty() {
        return Err(AppError::validation("Export output path cannot be empty."));
    }

    if request.project.clips.is_empty() {
        return Err(AppError::validation(
            "Add at least one clip to the Timeline before exporting.",
        ));
    }

    if request.settings.fps == 0 || request.settings.fps > 120 {
        return Err(AppError::validation("Frame rate must be between 1 and 120 fps."));
    }

    Err(AppError::new(
        ErrorCode::ExportNotImplemented,
        "Video rendering is not yet implemented.",
        Some("Export settings and project data passed validation, but the rendering pipeline is not yet enabled.".to_string()),
    ))
}
