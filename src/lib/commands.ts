import { invoke } from "@tauri-apps/api/core";
import type { AppError } from "@/bindings/AppError";
import type { ExportRequest } from "@/bindings/ExportRequest";
import type { ExportStatusResponse } from "@/bindings/ExportStatusResponse";
import type { GenerateThumbnailsRequest } from "@/bindings/GenerateThumbnailsRequest";
import type { GenerateThumbnailsResponse } from "@/bindings/GenerateThumbnailsResponse";
import type { GetWaveformRequest } from "@/bindings/GetWaveformRequest";
import type { GetWaveformResponse } from "@/bindings/GetWaveformResponse";
import type { ImportCaptionsRequest } from "@/bindings/ImportCaptionsRequest";
import type { ImportCaptionsResponse } from "@/bindings/ImportCaptionsResponse";
import type { ImportMediaRequest } from "@/bindings/ImportMediaRequest";
import type { ImportMediaResponse } from "@/bindings/ImportMediaResponse";
import type { ListTtsVoicesResponse } from "@/bindings/ListTtsVoicesResponse";
import type { MediaAsset } from "@/bindings/MediaAsset";
import type { NewProjectRequest } from "@/bindings/NewProjectRequest";
import type { OpenProjectRequest } from "@/bindings/OpenProjectRequest";
import type { ProjectDocument } from "@/bindings/ProjectDocument";
import type { SaveProjectRequest } from "@/bindings/SaveProjectRequest";
import type { SynthesizeSpeechRequest } from "@/bindings/SynthesizeSpeechRequest";
import type { SynthesizeSpeechResponse } from "@/bindings/SynthesizeSpeechResponse";
import type { TranscribeTrackRequest } from "@/bindings/TranscribeTrackRequest";
import type { TranscribeTrackResponse } from "@/bindings/TranscribeTrackResponse";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function normalizeAppError(err: unknown): AppError {
  if (typeof err === "object" && err !== null && "code" in err && "message" in err) {
    const e = err as AppError;
    return {
      code: e.code,
      message: String(e.message),
      details: e.details ?? null,
    };
  }
  if (err instanceof Error) {
    return {
      code: "internalError",
      message: err.message,
      details: null,
    };
  }
  return {
    code: "internalError",
    message: typeof err === "string" ? err : "An unexpected error occurred.",
    details: null,
  };
}

async function invokeTyped<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (err) {
    throw normalizeAppError(err);
  }
}

export function createBlankProjectFallback(name?: string): ProjectDocument {
  return {
    version: 1,
    id: crypto.randomUUID(),
    name: name?.trim() || "Untitled Project",
    aspectRatio: "9:16",
    assets: [],
    tracks: [
      {
        id: "track-captions",
        name: "Captions",
        kind: "captions",
        audioRole: null,
        muted: false,
        solo: false,
        volume: 100,
      },
      {
        id: "track-video",
        name: "Video",
        kind: "video",
        audioRole: null,
        muted: false,
        solo: false,
        volume: 100,
      },
      {
        id: "track-audio",
        name: "Audio",
        kind: "audio",
        audioRole: "primary",
        muted: false,
        solo: false,
        volume: 100,
      },
    ],
    clips: [],
  };
}

export const commands = {
  async newProject(request: NewProjectRequest): Promise<ProjectDocument> {
    if (!isTauriRuntime()) {
      return createBlankProjectFallback(request.name ?? undefined);
    }
    return invokeTyped<ProjectDocument>("new_project", { request });
  },

  async saveProject(request: SaveProjectRequest): Promise<void> {
    return invokeTyped<void>("save_project", { request });
  },

  async openProject(request: OpenProjectRequest): Promise<ProjectDocument> {
    return invokeTyped<ProjectDocument>("open_project", { request });
  },

  async importMedia(request: ImportMediaRequest): Promise<ImportMediaResponse> {
    return invokeTyped<ImportMediaResponse>("import_media", { request });
  },

  async prepareVideoProxy(path: string): Promise<string | null> {
    return invokeTyped<string | null>("prepare_video_proxy", { path });
  },

  async generateTimelineThumbnails(
    request: GenerateThumbnailsRequest
  ): Promise<GenerateThumbnailsResponse> {
    return invokeTyped<GenerateThumbnailsResponse>("generate_timeline_thumbnails", { request });
  },

  async getAudioWaveform(request: GetWaveformRequest): Promise<GetWaveformResponse> {
    return invokeTyped<GetWaveformResponse>("get_audio_waveform", { request });
  },

  async reverseVideoClip(
    clipId: string,
    path: string,
    sourceStartMs: number,
    durationMs: number
  ): Promise<MediaAsset> {
    return invokeTyped<MediaAsset>("reverse_video_clip", {
      clipId,
      path,
      sourceStartMs,
      durationMs,
    });
  },

  async isolateVocal(
    clipId: string,
    path: string,
    mode: "keep" | "remove",
    sourceStartMs: number,
    durationMs: number
  ): Promise<MediaAsset> {
    return invokeTyped<MediaAsset>("isolate_vocal", {
      clipId,
      path,
      mode,
      sourceStartMs,
      durationMs,
    });
  },

  async importCaptions(request: ImportCaptionsRequest): Promise<ImportCaptionsResponse> {
    return invokeTyped<ImportCaptionsResponse>("import_captions", { request });
  },

  async listTtsVoices(): Promise<ListTtsVoicesResponse> {
    return invokeTyped<ListTtsVoicesResponse>("list_tts_voices");
  },

  async synthesizeSpeech(request: SynthesizeSpeechRequest): Promise<SynthesizeSpeechResponse> {
    return invokeTyped<SynthesizeSpeechResponse>("synthesize_speech", { request });
  },

  async transcribeTrack(request: TranscribeTrackRequest): Promise<TranscribeTrackResponse> {
    return invokeTyped<TranscribeTrackResponse>("transcribe_track", { request });
  },

  async getExportStatus(): Promise<ExportStatusResponse> {
    if (!isTauriRuntime()) {
      return {
        implemented: false,
        statusMessage:
          "Video rendering is not yet implemented in this build. Export settings are validated, and full FFmpeg timeline compositing will be enabled in a future release.",
        supportedFormats: ["mp4", "mov"],
      };
    }
    return invokeTyped<ExportStatusResponse>("get_export_status");
  },

  async exportProject(request: ExportRequest): Promise<void> {
    return invokeTyped<void>("export_project", { request });
  },

  async cancelExport(): Promise<void> {
    return invokeTyped<void>("cancel_export");
  },
};
