use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[ts(export, export_to = "../../src/bindings/")]
pub enum AspectRatio {
    #[serde(rename = "9:16")]
    Portrait9x16,
    #[serde(rename = "16:9")]
    Landscape16x9,
    #[serde(rename = "1:1")]
    Square1x1,
    #[serde(rename = "4:3")]
    Standard4x3,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub enum MediaKind {
    Video,
    Audio,
    Image,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub enum TrackKind {
    Captions,
    Video,
    Audio,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub enum AudioTrackRole {
    Primary,
    Voiceover,
    Music,
    Sfx,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub enum CaptionAlignment {
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct MediaAsset {
    pub id: String,
    pub name: String,
    pub path: String,
    pub kind: MediaKind,
    #[ts(type = "number")]
    pub duration_ms: i64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub thumbnail_data_url: Option<String>,
    pub waveform_peaks: Vec<f32>,
    pub has_audio: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct VideoClipProps {
    pub position_x: f64,
    pub position_y: f64,
    pub scale: f64,
    pub rotation: f64,
    pub opacity: f64,
}

impl Default for VideoClipProps {
    fn default() -> Self {
        Self {
            position_x: 0.0,
            position_y: 0.0,
            scale: 100.0,
            rotation: 0.0,
            opacity: 100.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct AudioClipProps {
    pub volume: f64,
    #[ts(type = "number")]
    pub fade_in_ms: i64,
    #[ts(type = "number")]
    pub fade_out_ms: i64,
    #[serde(default = "default_speed")]
    pub speed: f64,
    #[serde(default)]
    pub preserve_pitch: bool,
}

fn default_speed() -> f64 {
    1.0
}

impl Default for AudioClipProps {
    fn default() -> Self {
        Self {
            volume: 100.0,
            fade_in_ms: 0,
            fade_out_ms: 0,
            speed: 1.0,
            preserve_pitch: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct CaptionClipProps {
    pub text: String,
    pub font_size: u32,
    pub alignment: CaptionAlignment,
    #[serde(default = "default_font_family")]
    pub font_family: String,
    #[serde(default)]
    pub bold: bool,
    #[serde(default)]
    pub italic: bool,
    #[serde(default)]
    pub underline: bool,
    #[serde(default)]
    pub uppercase: bool,
    #[serde(default = "default_fill_color")]
    pub fill_color: String,
    #[serde(default)]
    pub stroke_color: Option<String>,
    #[serde(default = "default_stroke_width")]
    pub stroke_width: u32,
    #[serde(default)]
    pub background_color: Option<String>,
    #[serde(default)]
    pub shadow_color: Option<String>,
    #[serde(default = "default_hundred")]
    pub background_opacity: f64,
    #[serde(default = "default_shadow_opacity")]
    pub shadow_opacity: f64,
    #[serde(default = "default_shadow_blur")]
    pub shadow_blur: f64,
    #[serde(default = "default_shadow_distance")]
    pub shadow_distance: f64,
    #[serde(default = "default_shadow_angle")]
    pub shadow_angle: f64,
    #[serde(default)]
    pub glow: bool,
    #[serde(default = "default_hundred")]
    pub opacity: f64,
    #[serde(default = "default_hundred")]
    pub scale: f64,
    #[serde(default)]
    pub position_x: f64,
    #[serde(default)]
    pub position_y: f64,
    #[serde(default)]
    pub rotation: f64,
    #[serde(default)]
    pub preset_id: Option<String>,
    #[serde(default)]
    pub voice_profile_id: Option<String>,
}

fn default_font_family() -> String {
    "Inter".to_string()
}

fn default_fill_color() -> String {
    "#FFFFFF".to_string()
}

fn default_stroke_width() -> u32 {
    2
}

fn default_hundred() -> f64 {
    100.0
}

fn default_shadow_opacity() -> f64 {
    90.0
}

fn default_shadow_blur() -> f64 {
    33.0
}

fn default_shadow_distance() -> f64 {
    5.0
}

fn default_shadow_angle() -> f64 {
    -45.0
}

impl Default for CaptionClipProps {
    fn default() -> Self {
        Self {
            text: "Caption".to_string(),
            font_size: 28,
            alignment: CaptionAlignment::Center,
            font_family: default_font_family(),
            bold: false,
            italic: false,
            underline: false,
            uppercase: false,
            fill_color: default_fill_color(),
            stroke_color: None,
            stroke_width: default_stroke_width(),
            background_color: Some("#172033".to_string()),
            shadow_color: None,
            background_opacity: 100.0,
            shadow_opacity: 90.0,
            shadow_blur: 33.0,
            shadow_distance: 5.0,
            shadow_angle: -45.0,
            glow: false,
            opacity: 100.0,
            scale: 100.0,
            position_x: 0.0,
            position_y: 0.0,
            rotation: 0.0,
            preset_id: None,
            voice_profile_id: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct TimelineClip {
    pub id: String,
    pub track_id: String,
    pub asset_id: Option<String>,
    pub kind: TrackKind,
    pub name: String,
    #[ts(type = "number")]
    pub start_ms: i64,
    #[ts(type = "number")]
    pub duration_ms: i64,
    #[ts(type = "number")]
    pub source_start_ms: i64,
    #[ts(type = "number")]
    pub source_duration_ms: i64,
    pub video_props: Option<VideoClipProps>,
    pub audio_props: Option<AudioClipProps>,
    pub caption_props: Option<CaptionClipProps>,
    pub thumbnails: Vec<String>,
    pub waveform_peaks: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct TimelineTrack {
    pub id: String,
    pub name: String,
    pub kind: TrackKind,
    pub audio_role: Option<AudioTrackRole>,
    pub muted: bool,
    pub solo: bool,
    pub volume: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct ProjectDocument {
    pub version: u32,
    pub id: String,
    pub name: String,
    pub aspect_ratio: AspectRatio,
    pub assets: Vec<MediaAsset>,
    pub tracks: Vec<TimelineTrack>,
    pub clips: Vec<TimelineClip>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct ImportMediaRequest {
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct ImportMediaResponse {
    pub assets: Vec<MediaAsset>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct GenerateThumbnailsRequest {
    pub path: String,
    pub count: u32,
    pub width: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct GenerateThumbnailsResponse {
    pub thumbnails: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct GetWaveformRequest {
    pub path: String,
    pub bins: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct GetWaveformResponse {
    pub peaks: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct NewProjectRequest {
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct SaveProjectRequest {
    pub path: String,
    pub project: ProjectDocument,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct OpenProjectRequest {
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct ExportSettings {
    pub resolution: String,
    pub fps: u32,
    pub format: String,
    pub quality: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct ExportRequest {
    pub project: ProjectDocument,
    pub output_path: String,
    pub settings: ExportSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct ExportStatusResponse {
    pub implemented: bool,
    pub status_message: String,
    pub supported_formats: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct CaptionCue {
    #[ts(type = "number")]
    pub start_ms: i64,
    #[ts(type = "number")]
    pub duration_ms: i64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct ImportCaptionsRequest {
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct ImportCaptionsResponse {
    pub cues: Vec<CaptionCue>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct TtsVoice {
    pub short_name: String,
    pub friendly_name: String,
    pub locale: String,
    pub gender: String,
    pub category: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct ListTtsVoicesResponse {
    pub voices: Vec<TtsVoice>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct SynthesizeSpeechRequest {
    pub text: String,
    pub voice: String,
    pub rate: Option<String>,
    #[serde(default)]
    #[ts(type = "number | null")]
    pub target_duration_ms: Option<i64>,
    #[serde(default)]
    #[ts(type = "number | null")]
    pub max_duration_ms: Option<i64>,
    #[serde(default)]
    pub fit_to_slot: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/bindings/")]
pub struct SynthesizeSpeechResponse {
    pub asset: MediaAsset,
}
