pub mod captions;
pub mod error;
pub mod export;
pub mod media;
pub mod project;
pub mod transcribe;
pub mod tts;
pub mod types;
pub mod validation;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            project::new_project,
            project::save_project,
            project::open_project,
            media::import_media,
            media::prepare_video_proxy,
            media::generate_timeline_thumbnails,
            media::get_audio_waveform,
            media::reverse_video_clip,
            media::isolate_vocal,
            captions::import_captions,
            tts::list_tts_voices,
            tts::synthesize_speech,
            transcribe::transcribe_track,
            export::get_export_status,
            export::export_project,
            export::cancel_export,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use crate::error::ErrorCode;
    use crate::project::create_blank_project;
    use crate::types::{
        AspectRatio, AudioClipProps, CaptionAlignment, CaptionClipProps, ProjectDocument,
        TimelineClip, TrackKind, VideoClipProps,
    };
    use crate::validation::{validate_media_path, validate_project};

    #[test]
    fn blank_project_starts_empty_with_three_tracks() {
        let proj = create_blank_project(None).expect("blank project should succeed");
        assert_eq!(proj.aspect_ratio, AspectRatio::Portrait9x16);
        assert!(proj.assets.is_empty());
        assert!(proj.clips.is_empty());
        assert_eq!(proj.tracks.len(), 3);
        assert_eq!(proj.tracks[0].kind, TrackKind::Captions);
        assert_eq!(proj.tracks[1].kind, TrackKind::Video);
        assert_eq!(proj.tracks[2].kind, TrackKind::Audio);
        validate_project(&proj).expect("blank project must validate");
    }

    #[test]
    fn rejects_empty_project_name() {
        let err = create_blank_project(Some("   ".to_string())).unwrap_err();
        assert_eq!(err.code, ErrorCode::ValidationError);
        assert!(!err.message.is_empty());
    }

    #[test]
    fn rejects_missing_and_unsupported_media_paths() {
        let err_empty = validate_media_path("").unwrap_err();
        assert_eq!(err_empty.code, ErrorCode::ValidationError);

        let err_missing = validate_media_path("Z:/nonexistent_file_12345.mp4").unwrap_err();
        assert_eq!(err_missing.code, ErrorCode::FileNotFound);
    }

    #[test]
    fn validates_clip_constraints() {
        let mut proj = create_blank_project(Some("Test".to_string())).unwrap();
        proj.clips.push(TimelineClip {
            id: "c1".to_string(),
            track_id: "track-video".to_string(),
            asset_id: Some("a1".to_string()),
            kind: TrackKind::Video,
            name: "bad.mp4".to_string(),
            start_ms: 0,
            duration_ms: 1000,
            source_start_ms: 0,
            source_duration_ms: 1000,
            video_props: Some(VideoClipProps {
                opacity: 150.0,
                ..Default::default()
            }),
            audio_props: None,
            caption_props: None,
            thumbnails: vec![],
            waveform_peaks: vec![],
            markers: vec![],
            effect_props: None,
        });

        let err = validate_project(&proj).unwrap_err();
        assert_eq!(err.code, ErrorCode::ValidationError);
        assert!(err.message.contains("opacity"));

        proj.clips[0].video_props.as_mut().unwrap().opacity = 100.0;
        validate_project(&proj).expect("valid opacity passes");

        // Also test audio & caption props validation
        proj.clips.push(TimelineClip {
            id: "c2".to_string(),
            track_id: "track-audio".to_string(),
            asset_id: Some("a2".to_string()),
            kind: TrackKind::Audio,
            name: "voice.wav".to_string(),
            start_ms: 0,
            duration_ms: 1000,
            source_start_ms: 0,
            source_duration_ms: 1000,
            video_props: None,
            audio_props: Some(AudioClipProps {
                volume: 100.0,
                fade_in_ms: 200,
                fade_out_ms: 200,
                ..Default::default()
            }),
            caption_props: None,
            thumbnails: vec![],
            waveform_peaks: vec![],
            markers: vec![],
            effect_props: None,
        });
        proj.clips.push(TimelineClip {
            id: "c3".to_string(),
            track_id: "track-captions".to_string(),
            asset_id: None,
            kind: TrackKind::Captions,
            name: "Cap 1".to_string(),
            start_ms: 0,
            duration_ms: 1000,
            source_start_ms: 0,
            source_duration_ms: 1000,
            video_props: None,
            audio_props: None,
            caption_props: Some(CaptionClipProps {
                text: "Hello".to_string(),
                font_size: 28,
                alignment: CaptionAlignment::Center,
                ..Default::default()
            }),
            thumbnails: vec![],
            waveform_peaks: vec![],
            markers: vec![],
            effect_props: None,
        });
        validate_project(&proj).expect("valid project with all clip types");

        // Corrupt version fails
        let bad: ProjectDocument = ProjectDocument {
            version: 99,
            ..proj
        };
        assert_eq!(validate_project(&bad).unwrap_err().code, ErrorCode::ValidationError);
    }

    #[test]
    fn media_import_thumbnails_waveform_and_project_roundtrip() {
        use crate::export::export_project_sync;
        use crate::media::{
            generate_timeline_thumbnails_sync, get_audio_waveform_sync, import_media_sync,
        };
        use crate::project::{open_project, save_project};
        use crate::types::{
            ExportRequest, ExportSettings, GenerateThumbnailsRequest, GetWaveformRequest,
            ImportMediaRequest, MediaKind, OpenProjectRequest, SaveProjectRequest,
        };
        use std::process::Command;

        let tmp_dir = std::env::temp_dir().join("cutline_test_media");
        let _ = std::fs::create_dir_all(&tmp_dir);
        let video_path = tmp_dir.join("sample.mp4");
        let audio_path = tmp_dir.join("tone.wav");
        let proj_path = tmp_dir.join("sample.cutline.json");

        let ffmpeg_bin = crate::media::resolve_binary("ffmpeg");
        let ffprobe_bin = crate::media::resolve_binary("ffprobe");
        assert!(ffmpeg_bin.ends_with("ffmpeg.exe") && ffmpeg_bin.is_file());
        assert!(ffprobe_bin.ends_with("ffprobe.exe") && ffprobe_bin.is_file());

        let v_status = Command::new(&ffmpeg_bin)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=blue:s=320x240:d=1",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=1",
                "-shortest",
                video_path.to_str().unwrap(),
            ])
            .status()
            .expect("ffmpeg should run");
        assert!(v_status.success());

        let a_status = Command::new(&ffmpeg_bin)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=880:duration=1",
                audio_path.to_str().unwrap(),
            ])
            .status()
            .expect("ffmpeg should run");
        assert!(a_status.success());

        let imported = import_media_sync(ImportMediaRequest {
            paths: vec![
                video_path.to_string_lossy().to_string(),
                audio_path.to_string_lossy().to_string(),
            ],
        })
        .expect("import_media should succeed");

        assert_eq!(imported.assets.len(), 2);
        assert_eq!(imported.assets[0].kind, MediaKind::Video);
        assert!(imported.assets[0].thumbnail_data_url.is_some());
        assert!(imported.assets[0].duration_ms >= 900);
        assert_eq!(imported.assets[1].kind, MediaKind::Audio);
        assert!(!imported.assets[1].waveform_peaks.is_empty());

        let thumbs = generate_timeline_thumbnails_sync(GenerateThumbnailsRequest {
            path: video_path.to_string_lossy().to_string(),
            count: 3,
            width: 120,
        })
        .expect("thumbnails should generate");
        assert_eq!(thumbs.thumbnails.len(), 3);

        let wf = get_audio_waveform_sync(GetWaveformRequest {
            path: audio_path.to_string_lossy().to_string(),
            bins: 32,
        })
        .expect("waveform should generate");
        assert_eq!(wf.peaks.len(), 32);

        let mut proj = create_blank_project(Some("Integration".to_string())).unwrap();
        proj.assets = imported.assets;
        save_project(SaveProjectRequest {
            path: proj_path.to_string_lossy().to_string(),
            project: proj.clone(),
        })
        .expect("save_project should succeed");

        let reopened = open_project(OpenProjectRequest {
            path: proj_path.to_string_lossy().to_string(),
        })
        .expect("open_project should succeed");
        assert_eq!(reopened.name, "Integration");
        assert_eq!(reopened.assets.len(), 2);

        let export_err = export_project_sync(ExportRequest {
            project: reopened,
            output_path: "out.mp4".to_string(),
            settings: ExportSettings {
                resolution: "1080p".to_string(),
                fps: 30,
                format: "mp4".to_string(),
                quality: "high".to_string(),
                burn_captions: true,
                preview_width: None,
                preview_height: None,
            },
        })
        .unwrap_err();
        assert_eq!(export_err.code, ErrorCode::ValidationError);

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn parses_srt_vtt_and_txt_caption_files() {
        use crate::captions::import_captions_sync;
        use crate::types::ImportCaptionsRequest;

        let tmp_dir = std::env::temp_dir().join("cutline_test_captions");
        let _ = std::fs::create_dir_all(&tmp_dir);

        let srt_path = tmp_dir.join("sample.srt");
        std::fs::write(
            &srt_path,
            "1\n00:00:01,000 --> 00:00:03,500\nHello world\n\n2\n00:00:04,000 --> 00:00:06,000\nSecond line\n",
        )
        .unwrap();
        let srt_res = import_captions_sync(ImportCaptionsRequest {
            path: srt_path.to_string_lossy().to_string(),
        })
        .expect("srt should parse");
        assert_eq!(srt_res.cues.len(), 2);
        assert_eq!(srt_res.cues[0].start_ms, 1000);
        assert_eq!(srt_res.cues[0].duration_ms, 2500);
        assert_eq!(srt_res.cues[0].text, "Hello world");

        let vtt_path = tmp_dir.join("sample.vtt");
        std::fs::write(
            &vtt_path,
            "WEBVTT\n\n00:00.500 --> 00:02.000 align:start\n<i>Intro</i>\n",
        )
        .unwrap();
        let vtt_res = import_captions_sync(ImportCaptionsRequest {
            path: vtt_path.to_string_lossy().to_string(),
        })
        .expect("vtt should parse");
        assert_eq!(vtt_res.cues.len(), 1);
        assert_eq!(vtt_res.cues[0].start_ms, 500);
        assert_eq!(vtt_res.cues[0].duration_ms, 1500);
        assert_eq!(vtt_res.cues[0].text, "Intro");

        let txt_path = tmp_dir.join("sample.txt");
        std::fs::write(&txt_path, "[00:01.000] First\n[00:03.000] Second\n").unwrap();
        let txt_res = import_captions_sync(ImportCaptionsRequest {
            path: txt_path.to_string_lossy().to_string(),
        })
        .expect("txt should parse");
        assert_eq!(txt_res.cues.len(), 2);
        assert_eq!(txt_res.cues[0].start_ms, 1000);
        assert_eq!(txt_res.cues[0].duration_ms, 2000);
        assert_eq!(txt_res.cues[1].text, "Second");

        let bad_path = tmp_dir.join("sample.ass");
        std::fs::write(&bad_path, "test").unwrap();
        let bad_err = import_captions_sync(ImportCaptionsRequest {
            path: bad_path.to_string_lossy().to_string(),
        })
        .unwrap_err();
        assert_eq!(bad_err.code, ErrorCode::UnsupportedMedia);

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn rejects_empty_tts_inputs() {
        use crate::tts::synthesize_speech_sync;
        use crate::types::SynthesizeSpeechRequest;

        let err_text = synthesize_speech_sync(SynthesizeSpeechRequest {
            text: "   ".to_string(),
            voice: "en-US-AriaNeural".to_string(),
            rate: None,
            target_duration_ms: None,
            max_duration_ms: None,
            fit_to_slot: false,
        })
        .unwrap_err();
        assert_eq!(err_text.code, ErrorCode::ValidationError);

        let err_voice = synthesize_speech_sync(SynthesizeSpeechRequest {
            text: "Hello".to_string(),
            voice: "".to_string(),
            rate: None,
            target_duration_ms: None,
            max_duration_ms: None,
            fit_to_slot: false,
        })
        .unwrap_err();
        assert_eq!(err_voice.code, ErrorCode::ValidationError);
    }

    #[test]
    fn exports_video_with_image_overlay_layer() {
        use crate::export::export_project_sync;
        use crate::media::import_media_sync;
        use crate::types::{
            ExportRequest, ExportSettings, ImportMediaRequest, MediaKind, TimelineClip,
            TimelineTrack, TrackKind, VideoClipProps,
        };
        use std::process::Command;

        let tmp_dir = std::env::temp_dir().join("cutline_test_overlay_export");
        let _ = std::fs::remove_dir_all(&tmp_dir);
        std::fs::create_dir_all(&tmp_dir).unwrap();

        let video_path = tmp_dir.join("bg.mp4");
        let image_path = tmp_dir.join("overlay.png");
        let out_path = tmp_dir.join("muxed.mp4");
        let ffmpeg_bin = crate::media::resolve_binary("ffmpeg");

        assert!(Command::new(&ffmpeg_bin)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=blue:s=320x240:d=1",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=1",
                "-shortest",
                video_path.to_str().unwrap(),
            ])
            .status()
            .unwrap()
            .success());

        assert!(Command::new(&ffmpeg_bin)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=red:s=160x160:d=1",
                "-frames:v",
                "1",
                image_path.to_str().unwrap(),
            ])
            .status()
            .unwrap()
            .success());

        let imported = import_media_sync(ImportMediaRequest {
            paths: vec![
                video_path.to_string_lossy().to_string(),
                image_path.to_string_lossy().to_string(),
            ],
        })
        .unwrap();
        assert_eq!(imported.assets[0].kind, MediaKind::Video);
        assert_eq!(imported.assets[1].kind, MediaKind::Image);

        let mut proj = create_blank_project(Some("Overlay Export".to_string())).unwrap();
        // Insert an overlay video track ABOVE the default video track
        let overlay_track = TimelineTrack {
            id: "track-video-2".to_string(),
            name: "Video 2".to_string(),
            kind: TrackKind::Video,
            audio_role: None,
            muted: false,
            solo: false,
            volume: 100.0,
        };
        proj.tracks.insert(1, overlay_track);
        proj.assets = imported.assets.clone();
        proj.clips = vec![
            // Overlay image placed first in clips vec on the TOP track
            TimelineClip {
                id: "clip-overlay".to_string(),
                track_id: "track-video-2".to_string(),
                asset_id: Some(imported.assets[1].id.clone()),
                kind: TrackKind::Video,
                name: "overlay.png".to_string(),
                start_ms: 0,
                duration_ms: 1000,
                source_start_ms: 0,
                source_duration_ms: 5000,
                video_props: Some(VideoClipProps {
                    position_x: 10.0,
                    position_y: -10.0,
                    scale: 50.0,
                    opacity: 85.0,
                    ..Default::default()
                }),
                audio_props: None,
                caption_props: None,
                thumbnails: vec![],
                waveform_peaks: vec![],
                markers: vec![],
                effect_props: None,
            },
            // Background video on the LOWER track
            TimelineClip {
                id: "clip-bg".to_string(),
                track_id: "track-video".to_string(),
                asset_id: Some(imported.assets[0].id.clone()),
                kind: TrackKind::Video,
                name: "bg.mp4".to_string(),
                start_ms: 0,
                duration_ms: 1000,
                source_start_ms: 0,
                source_duration_ms: 1000,
                video_props: Some(VideoClipProps::default()),
                audio_props: None,
                caption_props: None,
                thumbnails: vec![],
                waveform_peaks: vec![],
                markers: vec![],
                effect_props: None,
            },
        ];

        export_project_sync(ExportRequest {
            project: proj,
            output_path: out_path.to_string_lossy().to_string(),
            settings: ExportSettings {
                resolution: "720p".to_string(),
                fps: 24,
                format: "mp4".to_string(),
                quality: "draft".to_string(),
                burn_captions: true,
                preview_width: None,
                preview_height: None,
            },
        })
        .expect("overlay export should succeed");

        assert!(out_path.is_file());
        assert!(std::fs::metadata(&out_path).unwrap().len() > 0);
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn exports_video_with_filter_preset_and_effect_clips() {
        use crate::export::export_project_sync;
        use crate::media::import_media_sync;
        use crate::types::{
            EffectClipProps, ExportRequest, ExportSettings, ImportMediaRequest, TimelineTrack,
        };
        use std::process::Command;

        let tmp_dir = std::env::temp_dir().join("cutline_test_filter_export");
        let _ = std::fs::remove_dir_all(&tmp_dir);
        std::fs::create_dir_all(&tmp_dir).unwrap();

        let video_path = tmp_dir.join("bg.mp4");
        let out_path = tmp_dir.join("exported_filtered.mp4");
        let ffmpeg_bin = crate::media::resolve_binary("ffmpeg");

        assert!(Command::new(&ffmpeg_bin)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=blue:s=320x240:d=1",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=1",
                "-c:v",
                "libx264",
                "-c:a",
                "aac",
                "-shortest",
                video_path.to_str().unwrap(),
            ])
            .status()
            .unwrap()
            .success());

        let imported = import_media_sync(ImportMediaRequest {
            paths: vec![video_path.to_string_lossy().to_string()],
        })
        .unwrap();

        let mut proj = create_blank_project(Some("Filter Export".to_string())).unwrap();
        let effect_track = TimelineTrack {
            id: "track-effects".to_string(),
            name: "Effects".to_string(),
            kind: TrackKind::Effects,
            audio_role: None,
            muted: false,
            solo: false,
            volume: 100.0,
        };
        proj.tracks.insert(1, effect_track);
        proj.assets = imported.assets.clone();
        let mut vp = VideoClipProps::default();
        vp.brightness = 6.0;
        vp.contrast = 14.0;
        vp.saturation = 12.0;
        vp.temperature = 32.0;

        proj.clips = vec![
            TimelineClip {
                id: "clip-bg".to_string(),
                track_id: "track-video".to_string(),
                asset_id: Some(imported.assets[0].id.clone()),
                kind: TrackKind::Video,
                name: "bg.mp4".to_string(),
                start_ms: 0,
                duration_ms: 1000,
                source_start_ms: 0,
                source_duration_ms: 1000,
                video_props: Some(vp),
                audio_props: None,
                caption_props: None,
                thumbnails: vec![],
                waveform_peaks: vec![],
                markers: vec![],
                effect_props: None,
            },
            TimelineClip {
                id: "clip-filter".to_string(),
                track_id: "track-effects".to_string(),
                asset_id: None,
                kind: TrackKind::Effects,
                name: "Teal & Orange".to_string(),
                start_ms: 0,
                duration_ms: 500,
                source_start_ms: 0,
                source_duration_ms: 500,
                video_props: None,
                audio_props: None,
                caption_props: None,
                thumbnails: vec![],
                waveform_peaks: vec![],
                markers: vec![],
                effect_props: Some(EffectClipProps {
                    effect_type: "filter".to_string(),
                    blur: 6.0,
                    brightness: Some(-4.0),
                    contrast: Some(22.0),
                    saturation: Some(18.0),
                    temperature: Some(-18.0),
                    intensity: Some(80.0),
                    ..EffectClipProps::default()
                }),
            },
            TimelineClip {
                id: "clip-effect".to_string(),
                track_id: "track-effects".to_string(),
                asset_id: None,
                kind: TrackKind::Effects,
                name: "Vignette".to_string(),
                start_ms: 500,
                duration_ms: 500,
                source_start_ms: 0,
                source_duration_ms: 500,
                video_props: None,
                audio_props: None,
                caption_props: None,
                thumbnails: vec![],
                waveform_peaks: vec![],
                markers: vec![],
                effect_props: Some(EffectClipProps {
                    effect_type: "vignette".to_string(),
                    blur: 60.0,
                    ..EffectClipProps::default()
                }),
            },
        ];

        export_project_sync(ExportRequest {
            project: proj,
            output_path: out_path.to_string_lossy().to_string(),
            settings: ExportSettings {
                resolution: "720p".to_string(),
                fps: 24,
                format: "mp4".to_string(),
                quality: "draft".to_string(),
                burn_captions: true,
                preview_width: None,
                preview_height: None,
            },
        })
        .expect("filter and effect export should succeed");

        assert!(out_path.is_file());
        assert!(std::fs::metadata(&out_path).unwrap().len() > 0);
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }
}
