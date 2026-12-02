use crate::error::{AppError, ErrorCode};
use crate::types::{AspectRatio, NewProjectRequest, OpenProjectRequest, ProjectDocument, SaveProjectRequest};
use crate::validation::{default_tracks, validate_project};
use std::fs;
use std::path::Path;
use uuid::Uuid;

pub fn create_blank_project(name: Option<String>) -> Result<ProjectDocument, AppError> {
    let project_name = match name {
        Some(n) => {
            let trimmed = n.trim().to_string();
            if trimmed.is_empty() {
                return Err(AppError::validation("Project name cannot be empty."));
            }
            trimmed
        }
        None => "Untitled Project".to_string(),
    };

    Ok(ProjectDocument {
        version: 1,
        id: Uuid::new_v4().to_string(),
        name: project_name,
        aspect_ratio: AspectRatio::Portrait9x16,
        assets: Vec::new(),
        tracks: default_tracks(),
        clips: Vec::new(),
    })
}

#[tauri::command]
pub fn new_project(request: NewProjectRequest) -> Result<ProjectDocument, AppError> {
    create_blank_project(request.name)
}

#[tauri::command]
pub fn save_project(request: SaveProjectRequest) -> Result<(), AppError> {
    let trimmed_path = request.path.trim();
    if trimmed_path.is_empty() {
        return Err(AppError::validation("Save file path cannot be empty."));
    }

    validate_project(&request.project)?;

    let json = serde_json::to_string_pretty(&request.project).map_err(|e| {
        AppError::new(
            ErrorCode::ProjectWriteFailed,
            "Failed to serialize project document.",
            Some(e.to_string()),
        )
    })?;

    if let Some(parent) = Path::new(trimmed_path).parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent).map_err(|e| {
                AppError::new(
                    ErrorCode::ProjectWriteFailed,
                    format!("Failed to create directory for project file: {}", trimmed_path),
                    Some(e.to_string()),
                )
            })?;
        }
    }

    fs::write(trimmed_path, json).map_err(|e| {
        AppError::new(
            ErrorCode::ProjectWriteFailed,
            format!("Failed to write project file '{}'.", trimmed_path),
            Some(e.to_string()),
        )
    })
}

#[tauri::command]
pub fn open_project(request: OpenProjectRequest) -> Result<ProjectDocument, AppError> {
    let trimmed_path = request.path.trim();
    if trimmed_path.is_empty() {
        return Err(AppError::validation("Project file path cannot be empty."));
    }

    if !Path::new(trimmed_path).exists() {
        return Err(AppError::not_found(format!(
            "Project file not found: {}",
            trimmed_path
        )));
    }

    let raw = fs::read_to_string(trimmed_path).map_err(|e| {
        AppError::new(
            ErrorCode::ProjectReadFailed,
            format!("Failed to read project file '{}'.", trimmed_path),
            Some(e.to_string()),
        )
    })?;

    let project: ProjectDocument = serde_json::from_str(&raw).map_err(|e| {
        AppError::new(
            ErrorCode::ProjectReadFailed,
            "Project file is corrupted or not a valid Cutline project.",
            Some(e.to_string()),
        )
    })?;

    validate_project(&project)?;
    Ok(project)
}
