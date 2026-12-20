import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { join, videoDir } from "@tauri-apps/api/path";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import type { UiLanguage } from "@/lib/i18n";
import type { AppError } from "@/bindings/AppError";
import type { AspectRatio } from "@/bindings/AspectRatio";
import type { AudioClipProps } from "@/bindings/AudioClipProps";
import type { AudioTrackRole } from "@/bindings/AudioTrackRole";
import type { CaptionClipProps } from "@/bindings/CaptionClipProps";
import type { EffectClipProps } from "@/bindings/EffectClipProps";
import type { FilterPreset } from "@/lib/filterPresets";
import type { MediaAsset } from "@/bindings/MediaAsset";
import type { ProjectDocument } from "@/bindings/ProjectDocument";
import type { TimelineClip } from "@/bindings/TimelineClip";
import type { TimelineTrack } from "@/bindings/TimelineTrack";
import type { TrackKind } from "@/bindings/TrackKind";
import type { TranscriptClipInput } from "@/bindings/TranscriptClipInput";
import type { TranscriptSegment } from "@/bindings/TranscriptSegment";
import type { VideoClipProps } from "@/bindings/VideoClipProps";
import {
  commands,
  createBlankProjectFallback,
  isTauriRuntime,
  normalizeAppError,
} from "@/lib/commands";
import { createDefaultCaptionProps } from "@/lib/captionPresets";
import { clamp } from "@/lib/timecode";

export type ToolTab = "media" | "audio" | "text" | "captions" | "effects" | "transcript" | "filters";

export interface TimelineSession {
  id: string;
  name: string;
  project: ProjectDocument;
  past: ProjectDocument[];
  future: ProjectDocument[];
  currentTimeMs: number;
  selectedClipId: string | null;
  selectedClipIds: string[];
  transcriptSegments: TranscriptSegment[];
  transcriptLanguage: string | null;
  projectFilePath: string | null;
}

export interface TimelineTabSummary {
  id: string;
  name: string;
  hasPlayableMedia: boolean;
  clipCount: number;
}

export type ClipLayerDropTarget =
  | { mode: "existing"; trackId: string }
  | { mode: "new-above" | "new-below"; anchorTrackId: string };

export type LibraryDragPayload =
  | { kind: "asset"; asset: MediaAsset }
  | { kind: "effect"; effectType: string; label: string }
  | { kind: "filter"; preset: FilterPreset; label: string };

export type CanvasTool = "move" | "hand" | "none";

export type HoverPreviewEffect =
  | { kind: "effect"; effectType: string; blur: number }
  | { kind: "filter"; preset: FilterPreset }
  | null;

export interface LibraryDragState {
  payload: LibraryDragPayload;
  clientX: number;
  clientY: number;
}

const TRACK_KIND_ORDER: Record<TrackKind, number> = {
  captions: 0,
  effects: 1,
  video: 2,
  audio: 3,
};

function normalizeTrackOrder(tracks: TimelineTrack[]): TimelineTrack[] {
  return [...tracks].sort((a, b) => TRACK_KIND_ORDER[a.kind] - TRACK_KIND_ORDER[b.kind]);
}

function pruneEmptyExtraTracks(
  tracks: TimelineTrack[],
  clips: TimelineClip[]
): TimelineTrack[] {
  const usedTrackIds = new Set(clips.map((c) => c.trackId));
  const countsByKind: Record<TrackKind, number> = {
    captions: 0,
    effects: 0,
    video: 0,
    audio: 0,
  };
  for (const t of tracks) {
    countsByKind[t.kind] += 1;
  }

  const remaining: TimelineTrack[] = [];
  const droppedByKind: Record<TrackKind, number> = {
    captions: 0,
    effects: 0,
    video: 0,
    audio: 0,
  };

  for (const t of tracks) {
    const isEmpty = !usedTrackIds.has(t.id);
    const availableOfKind = countsByKind[t.kind] - droppedByKind[t.kind];
    if (isEmpty && (t.kind === "effects" || availableOfKind > 1)) {
      droppedByKind[t.kind] += 1;
      continue;
    }
    remaining.push(t);
  }

  return normalizeTrackOrder(remaining);
}

function compactMagneticVideoTrack(
  clips: TimelineClip[],
  tracks: TimelineTrack[]
): TimelineClip[] {
  const videoTracks = tracks.filter((t) => t.kind === "video");
  const baseTrack = videoTracks[videoTracks.length - 1];
  if (!baseTrack) return clips;

  const baseClips = clips
    .filter((c) => c.trackId === baseTrack.id)
    .sort((a, b) => a.startMs - b.startMs);

  let cursor = 0;
  const startMap = new Map<string, number>();
  for (const c of baseClips) {
    startMap.set(c.id, cursor);
    cursor += c.durationMs;
  }

  return clips.map((c) => {
    const nextStart = startMap.get(c.id);
    return nextStart !== undefined && nextStart !== c.startMs
      ? { ...c, startMs: nextStart }
      : c;
  });
}

function isSharedLibraryAsset(asset: MediaAsset): boolean {
  const p = asset.path.toLowerCase();
  return (
    !p.includes("cutline_tts") &&
    !p.includes("cutline_stems") &&
    !p.includes("cutline_reversed") &&
    !p.includes("cutline_voice")
  );
}

function collectSharedLibraryAssets(sessions: TimelineSession[]): MediaAsset[] {
  const byId = new Map<string, MediaAsset>();
  for (const tl of sessions) {
    for (const a of tl.project.assets) {
      if (isSharedLibraryAsset(a) && !byId.has(a.id)) {
        byId.set(a.id, a);
      }
    }
  }
  return Array.from(byId.values());
}

export function resolveSameTrackNonOverlap(
  clips: TimelineClip[],
  activeClipId: string,
  tracks: TimelineTrack[] = []
): TimelineClip[] {
  const active = clips.find((c) => c.id === activeClipId);
  if (!active) return clips;

  const videoTracks = tracks.filter((t) => t.kind === "video");
  const baseVideoTrackId = videoTracks[videoTracks.length - 1]?.id;
  const isMagneticBase = active.kind === "video" && active.trackId === baseVideoTrackId;

  const others = clips
    .filter((c) => c.trackId === active.trackId && c.id !== active.id)
    .sort((a, b) => a.startMs - b.startMs);

  if (isMagneticBase) {
    // Pack existing clips flush from 0, then insert `active` at the closest slot by center
    const packedOthers = others.map((c) => ({ ...c }));
    let packCursor = 0;
    for (const c of packedOthers) {
      c.startMs = packCursor;
      packCursor += c.durationMs;
    }

    const activeStart = Math.max(0, active.startMs);
    let insertIdx = 0;
    for (let i = 0; i < packedOthers.length; i++) {
      const cCenter = packedOthers[i].startMs + packedOthers[i].durationMs / 2;
      if (cCenter <= activeStart) {
        insertIdx = i + 1;
      }
    }

    const ordered: TimelineClip[] = [
      ...packedOthers.slice(0, insertIdx),
      { ...active },
      ...packedOthers.slice(insertIdx),
    ];

    let cursor = 0;
    const updatedMap = new Map<string, number>();
    for (const c of ordered) {
      updatedMap.set(c.id, cursor);
      cursor += c.durationMs;
    }

    return clips.map((c) => {
      const nextStart = updatedMap.get(c.id);
      return nextStart !== undefined && nextStart !== c.startMs
        ? { ...c, startMs: nextStart }
        : c;
    });
  }

  if (others.length === 0) return clips;

  let activeStart = Math.max(0, active.startMs);

  const before: TimelineClip[] = [];
  const after: TimelineClip[] = [];

  for (const c of others) {
    const cCenter = c.startMs + c.durationMs / 2;
    if (cCenter <= activeStart) {
      before.push({ ...c });
    } else {
      after.push({ ...c });
    }
  }

  let limitEnd = activeStart;
  for (let i = before.length - 1; i >= 0; i--) {
    const c = before[i];
    if (c.startMs + c.durationMs > limitEnd) {
      c.startMs = Math.max(0, limitEnd - c.durationMs);
    }
    limitEnd = c.startMs;
  }

  let cursor = 0;
  for (const c of before) {
    if (c.startMs < cursor) {
      c.startMs = cursor;
    }
    cursor = c.startMs + c.durationMs;
  }

  if (cursor > activeStart) {
    activeStart = cursor;
  }

  let afterCursor = activeStart + active.durationMs;
  for (const c of after) {
    if (c.startMs < afterCursor) {
      c.startMs = afterCursor;
    }
    afterCursor = c.startMs + c.durationMs;
  }

  const updatedMap = new Map<string, number>();
  updatedMap.set(active.id, activeStart);
  for (const c of before) updatedMap.set(c.id, c.startMs);
  for (const c of after) updatedMap.set(c.id, c.startMs);

  return clips.map((c) => {
    const nextStart = updatedMap.get(c.id);
    return nextStart !== undefined && nextStart !== c.startMs
      ? { ...c, startMs: nextStart }
      : c;
  });
}

export interface VoiceProfile {
  id: string;
  name: string;
  voiceShortName: string;
  rate?: string | null;
  gender?: string | null;
  isDefault?: boolean;
}

export const DEFAULT_VOICE_PROFILES: VoiceProfile[] = [
  {
    id: "default-km-piseth",
    name: "Khmer Piseth",
    voiceShortName: "km-KH-PisethNeural",
    rate: null,
    gender: "Male",
    isDefault: true,
  },
  {
    id: "default-km-sreymom",
    name: "Khmer Sreymom",
    voiceShortName: "km-KH-SreymomNeural",
    rate: null,
    gender: "Female",
    isDefault: true,
  },
];

function detectCaptionGenderTag(text: string): "male" | "female" | null {
  const match = text.match(/\[(male|female)\]/i);
  if (!match) return null;
  return match[1].toLowerCase() === "female" ? "female" : "male";
}

function findVoiceProfileForGender(
  profiles: VoiceProfile[],
  targetGender: "male" | "female",
  voiceGenderMap?: Map<string, string>
): VoiceProfile | undefined {
  return profiles.find((profile) => {
    const explicit = profile.gender?.trim().toLowerCase();
    if (explicit === "male" || explicit === "female") {
      return explicit === targetGender;
    }
    const mapped = voiceGenderMap?.get(profile.voiceShortName)?.trim().toLowerCase();
    if (mapped === "male" || mapped === "female") {
      return mapped === targetGender;
    }
    const combined = `${profile.name} ${profile.voiceShortName}`;
    if (targetGender === "female") {
      return /\bfemale\b|sreymom/i.test(combined);
    }
    return !/\bfemale\b/i.test(combined) && /\bmale\b|piseth/i.test(combined);
  });
}

const VOICE_PROFILES_STORAGE_KEY = "cutline.voiceProfiles.v1";

function loadVoiceProfiles(): VoiceProfile[] {
  try {
    const raw = localStorage.getItem(VOICE_PROFILES_STORAGE_KEY);
    if (raw === null) return DEFAULT_VOICE_PROFILES;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_VOICE_PROFILES;
    return parsed.filter(
      (item): item is VoiceProfile =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as VoiceProfile).id === "string" &&
        typeof (item as VoiceProfile).name === "string" &&
        typeof (item as VoiceProfile).voiceShortName === "string"
    );
  } catch {
    return DEFAULT_VOICE_PROFILES;
  }
}

function saveVoiceProfiles(profiles: VoiceProfile[]): void {
  try {
    localStorage.setItem(VOICE_PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export interface PronunciationEntry {
  id: string;
  word: string;
  phonetic: string;
  matchCase?: boolean;
}

const PRONUNCIATION_STORAGE_KEY = "cutline.pronunciationDict.v1";

function loadPronunciationDict(): PronunciationEntry[] {
  try {
    const raw = localStorage.getItem(PRONUNCIATION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PronunciationEntry =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as PronunciationEntry).id === "string" &&
        typeof (item as PronunciationEntry).word === "string" &&
        typeof (item as PronunciationEntry).phonetic === "string"
    );
  } catch {
    return [];
  }
}

function savePronunciationDict(entries: PronunciationEntry[]): void {
  try {
    localStorage.setItem(PRONUNCIATION_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function applyPronunciationDictionary(
  text: string,
  entries: PronunciationEntry[]
): string {
  let result = text
    .replace(/\[(male|female)\]/gi, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, " ");

  const active = entries
    .filter((e) => e.word.trim().length > 0 && e.phonetic.trim().length > 0)
    .sort((a, b) => b.word.trim().length - a.word.trim().length);

  for (const entry of active) {
    const term = entry.word.trim();
    const phonetic = entry.phonetic.trim();
    const escaped = escapeRegExp(term);
    const hasAscii = /[A-Za-z0-9]/.test(term);
    const pattern = hasAscii
      ? `(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`
      : escaped;
    const flags = entry.matchCase ? "g" : "gi";
    const regex = new RegExp(pattern, flags);
    result = result.replace(regex, ` ${phonetic} `);
  }

  return result.replace(/\s+/g, " ").trim();
}

interface EditorContextValue {
  project: ProjectDocument;
  themeMode: "light" | "dark";
  setThemeMode: (mode: "light" | "dark") => void;
  uiLanguage: UiLanguage;
  setUiLanguage: (lang: UiLanguage) => void;
  exportDir: string;
  defaultExportDir: string;
  setExportDir: (dir: string) => void;
  resetExportDir: () => void;
  projectFilePath: string | null;
  getCurrentTimeMs: () => number;
  subscribeCurrentTime: (listener: (ms: number) => void) => () => void;
  isPlaying: boolean;
  selectedClipId: string | null;
  selectedClipIds: string[];
  selectedClip: TimelineClip | null;
  activeTool: ToolTab;
  zoomPxPerSec: number;
  snapEnabled: boolean;
  showCaptionsOnPreview: boolean;
  previewStageSize: { width: number; height: number };
  isImporting: boolean;
  errorBanner: AppError | null;
  canUndo: boolean;
  canRedo: boolean;
  hasPlayableMedia: boolean;
  hasAnyPlayableMedia: boolean;
  timelines: TimelineTabSummary[];
  activeTimelineId: string;
  createTimeline: () => void;
  switchTimeline: (timelineId: string) => void;
  closeTimeline: (timelineId: string) => void;
  renameTimeline: (timelineId: string, name: string) => void;
  getTimelineProjects: () => { id: string; name: string; project: ProjectDocument }[];
  totalDurationMs: number;
  voiceProfiles: VoiceProfile[];
  addVoiceProfile: (
    name: string,
    voiceShortName: string,
    rate?: string | null,
    gender?: string | null
  ) => VoiceProfile;
  updateVoiceProfile: (
    profileId: string,
    patch: { name?: string; voiceShortName?: string; rate?: string | null }
  ) => void;
  removeVoiceProfile: (profileId: string) => void;
  resetVoiceProfiles: () => void;
  applyVoiceProfileToAllCaptions: (profileId: string) => void;
  pronunciationDict: PronunciationEntry[];
  addPronunciationEntry: (word: string, phonetic: string, matchCase?: boolean) => void;
  updatePronunciationEntry: (
    entryId: string,
    word: string,
    phonetic: string,
    matchCase?: boolean
  ) => void;
  removePronunciationEntry: (entryId: string) => void;
  importPronunciationEntries: (
    entries: Array<{ word: string; phonetic: string; matchCase?: boolean }>
  ) => number;
  setActiveTool: (tool: ToolTab) => void;
  setCurrentTimeMs: (ms: number) => void;
  setIsPlaying: (playing: boolean) => void;
  togglePlayback: () => void;
  selectClip: (clipId: string | null) => void;
  selectClips: (clipIds: string[]) => void;
  toggleClipSelection: (clipId: string) => void;
  selectAllClips: () => void;
  setZoomPxPerSec: (px: number) => void;
  setSnapEnabled: (enabled: boolean) => void;
  setShowCaptionsOnPreview: (visible: boolean) => void;
  setPreviewStageSize: (size: { width: number; height: number }) => void;
  dismissError: () => void;
  reportError: (err: unknown) => void;
  setProjectName: (name: string) => void;
  setAspectRatio: (ratio: AspectRatio) => void;
  newProject: () => Promise<void>;
  openProject: () => Promise<void>;
  saveProject: (saveAs?: boolean) => Promise<void>;
  importMediaFiles: (paths?: string[]) => Promise<void>;
  addAssetToTimeline: (asset: MediaAsset, targetTrackId?: string, startMs?: number) => void;
  addCaptionClip: (
    text?: string,
    startMs?: number,
    durationMs?: number,
    captionPatch?: Partial<CaptionClipProps>
  ) => void;
  addEffectClip: (effectType?: string, blur?: number, startMs?: number, durationMs?: number) => void;
  addFilterClip: (preset: FilterPreset, startMs?: number, durationMs?: number) => void;
  libraryDrag: LibraryDragState | null;
  startLibraryDrag: (payload: LibraryDragPayload, startX: number, startY: number) => void;
  hoverPreviewEffect: HoverPreviewEffect;
  setHoverPreviewEffect: (preview: HoverPreviewEffect) => void;
  canvasTool: CanvasTool;
  setCanvasTool: React.Dispatch<React.SetStateAction<CanvasTool>>;
  canvasZoom: number;
  setCanvasZoom: React.Dispatch<React.SetStateAction<number>>;
  canvasPan: { x: number; y: number };
  setCanvasPan: React.Dispatch<React.SetStateAction<{ x: number; y: number }>>;
  importCaptionFile: () => Promise<void>;
  importCaptionsFromText: (rawText: string) => Promise<boolean>;
  generateCaptionTts: (
    clipIds: string[],
    voiceShortName: string,
    syncSpeechAndText: boolean,
    fitToSlot?: boolean,
    onProgress?: (completed: number, total: number) => void
  ) => Promise<void>;
  ttsGenerating: boolean;
  ttsProgress: { completed: number; total: number } | null;
  ttsFailedCount: number;
  transcriptSegments: TranscriptSegment[];
  transcriptLanguage: string | null;
  isTranscribing: boolean;
  transcriptProgress: { percent: number; message: string } | null;
  transcribeTrack: (trackId: string, language: string | null, modelSize?: string) => Promise<void>;
  updateTranscriptSegment: (segmentId: string, text: string) => void;
  deleteTranscriptSegment: (segmentId: string) => void;
  addTranscriptToCaptions: (replaceExisting?: boolean) => void;
  addAudioTrack: (role: AudioTrackRole) => void;
  moveClip: (
    clipId: string,
    newStartMs: number,
    newTrackId?: string,
    layerTarget?: ClipLayerDropTarget,
    resolveOverlap?: boolean
  ) => void;
  trimClip: (clipId: string, edge: "left" | "right", newBoundaryMs: number) => void;
  fitClipToTimeline: (clipId: string) => void;
  splitClipAtPlayhead: (clipId: string) => void;
  deleteClipLeftAtPlayhead: (clipId: string) => void;
  deleteClipRightAtPlayhead: (clipId: string) => void;
  toggleClipMarkerAtPlayhead: (clipId: string) => void;
  removeClipMarker: (clipId: string, offsetMs: number) => void;
  deleteClip: (clipId: string) => void;
  deleteClips: (clipIds: string[]) => void;
  deleteAssets: (assetIds: string[]) => void;
  hasClipboardClip: boolean;
  copyClip: (clipId: string) => void;
  cutClip: (clipId: string) => void;
  pasteClip: (targetStartMs?: number) => void;
  duplicateClip: (clipId: string) => void;
  replaceClipMedia: (clipId: string) => Promise<void>;
  addOverlayMedia: (targetStartMs?: number) => Promise<void>;
  separateAudioFromClip: (clipId: string) => Promise<void>;
  reverseVideoClip: (clipId: string) => Promise<void>;
  reversingClipId: string | null;
  reverseProgress: { clipId: string; percent: number } | null;
  isolateVocalFromClip: (clipId: string, mode: "keep" | "remove") => Promise<void>;
  restoreOriginalAudioClip: (clipId: string) => void;
  canRestoreOriginalAudio: (clipId: string) => boolean;
  isolatingClipId: string | null;
  isolateProgress: { clipId: string; percent: number } | null;
  updateClipProps: (
    clipId: string,
    patch: {
      videoProps?: Partial<VideoClipProps>;
      audioProps?: Partial<AudioClipProps>;
      captionProps?: Partial<CaptionClipProps>;
      effectProps?: Partial<EffectClipProps>;
    },
    commitHistory?: boolean
  ) => void;
  updateClipsProps: (
    clipIds: string[],
    patch: {
      videoProps?: Partial<VideoClipProps>;
      audioProps?: Partial<AudioClipProps>;
      captionProps?: Partial<CaptionClipProps>;
      effectProps?: Partial<EffectClipProps>;
    },
    commitHistory?: boolean
  ) => void;
  updateTrack: (
    trackId: string,
    patch: Partial<Pick<TimelineTrack, "muted" | "solo" | "volume">>
  ) => void;
  undo: () => void;
  redo: () => void;
}

const GLOBAL_EDITOR_CONTEXT_KEY = "__cutline_editor_context__";
const EditorContext: React.Context<EditorContextValue | null> =
  ((globalThis as Record<string, unknown>)[GLOBAL_EDITOR_CONTEXT_KEY] as
    | React.Context<EditorContextValue | null>
    | undefined) ??
  (((globalThis as Record<string, unknown>)[GLOBAL_EDITOR_CONTEXT_KEY] =
    createContext<EditorContextValue | null>(null)) as React.Context<EditorContextValue | null>);

const MAX_HISTORY = 50;

export function EditorProvider({ children }: { children: React.ReactNode }) {
  const [project, setProject] = useState<ProjectDocument>(() =>
    createBlankProjectFallback("Timeline 01")
  );
  const [past, setPast] = useState<ProjectDocument[]>([]);
  const [future, setFuture] = useState<ProjectDocument[]>([]);
  const [themeMode, setThemeModeState] = useState<"light" | "dark">(() => {
    try {
      return localStorage.getItem("cutline.theme.v1") === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  });
  const [uiLanguage, setUiLanguageState] = useState<UiLanguage>(() => {
    try {
      return localStorage.getItem("cutline.lang.v1") === "km" ? "km" : "en";
    } catch {
      return "en";
    }
  });
  const [defaultExportDir, setDefaultExportDir] = useState<string>("%USERPROFILE%\\Videos\\Cutline");
  const [exportDir, setExportDirState] = useState<string>(() => {
    try {
      return localStorage.getItem("cutline.exportDir.v1") || "%USERPROFILE%\\Videos\\Cutline";
    } catch {
      return "%USERPROFILE%\\Videos\\Cutline";
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", themeMode === "dark");
  }, [themeMode]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    void (async () => {
      try {
        const vDir = await videoDir();
        const resolved = await join(vDir, "Cutline");
        if (cancelled) return;
        setDefaultExportDir(resolved);
        const saved = localStorage.getItem("cutline.exportDir.v1");
        if (!saved) {
          setExportDirState(resolved);
        }
      } catch {
        // Keep fallback path
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const setThemeMode = useCallback((mode: "light" | "dark") => {
    setThemeModeState(mode);
    try {
      localStorage.setItem("cutline.theme.v1", mode);
    } catch {
      // Ignore storage error
    }
  }, []);

  const setUiLanguage = useCallback((lang: UiLanguage) => {
    setUiLanguageState(lang);
    try {
      localStorage.setItem("cutline.lang.v1", lang);
    } catch {
      // Ignore storage error
    }
  }, []);

  const setExportDir = useCallback((dir: string) => {
    const clean = dir.trim();
    if (!clean) return;
    setExportDirState(clean);
    try {
      localStorage.setItem("cutline.exportDir.v1", clean);
    } catch {
      // Ignore storage error
    }
  }, []);

  const resetExportDir = useCallback(() => {
    setExportDirState(defaultExportDir);
    try {
      localStorage.removeItem("cutline.exportDir.v1");
    } catch {
      // Ignore storage error
    }
  }, [defaultExportDir]);

  const [projectFilePath, setProjectFilePath] = useState<string | null>(null);
  const [activeTimelineId, setActiveTimelineId] = useState<string>("timeline-1");
  const [timelinesState, setTimelinesState] = useState<TimelineSession[]>(() => [
    {
      id: "timeline-1",
      name: "Timeline 01",
      project: createBlankProjectFallback("Timeline 01"),
      past: [],
      future: [],
      currentTimeMs: 0,
      selectedClipId: null,
      selectedClipIds: [],
      transcriptSegments: [],
      transcriptLanguage: null,
      projectFilePath: null,
    },
  ]);

  const [isPlaying, setIsPlayingState] = useState<boolean>(false);
  const [selectedClipId, setSelectedClipIdState] = useState<string | null>(null);
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([]);
  const setSelectedClipId = useCallback(
    (updater: string | null | ((curr: string | null) => string | null)) => {
      setSelectedClipIdState((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        setSelectedClipIds(next ? [next] : []);
        return next;
      });
    },
    []
  );
  const selectClips = useCallback((clipIds: string[]) => {
    const unique = Array.from(new Set(clipIds));
    setSelectedClipIds(unique);
    setSelectedClipIdState(unique[unique.length - 1] ?? null);
  }, []);
  const toggleClipSelection = useCallback((clipId: string) => {
    setSelectedClipIds((prev) => {
      const exists = prev.includes(clipId);
      const next = exists ? prev.filter((id) => id !== clipId) : [...prev, clipId];
      setSelectedClipIdState((curr) =>
        exists ? (curr === clipId ? (next[next.length - 1] ?? null) : curr) : clipId
      );
      return next;
    });
  }, []);
  const selectAllClips = useCallback(() => {
    const allIds = projectRef.current.clips.map((c) => c.id);
    setSelectedClipIds(allIds);
    setSelectedClipIdState(allIds[allIds.length - 1] ?? null);
  }, []);
  const [clipboardClip, setClipboardClip] = useState<TimelineClip | null>(null);
  const [activeTool, setActiveTool] = useState<ToolTab>("media");
  const [zoomPxPerSec, setZoomPxPerSecState] = useState<number>(15);
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);
  const [showCaptionsOnPreview, setShowCaptionsOnPreview] = useState<boolean>(true);
  const [previewStageSize, setPreviewStageSize] = useState<{ width: number; height: number }>({
    width: 220,
    height: 391,
  });
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const [hoverPreviewEffect, setHoverPreviewEffect] = useState<HoverPreviewEffect>(null);
  const [canvasTool, setCanvasTool] = useState<CanvasTool>("move");
  const [canvasZoom, setCanvasZoom] = useState<number>(100);
  const [canvasPan, setCanvasPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [reversingClipId, setReversingClipId] = useState<string | null>(null);
  const [reverseProgress, setReverseProgress] = useState<{
    clipId: string;
    percent: number;
  } | null>(null);
  const [isolatingClipId, setIsolatingClipId] = useState<string | null>(null);
  const [isolateProgress, setIsolateProgress] = useState<{
    clipId: string;
    percent: number;
  } | null>(null);
  const isolatedStemCacheRef = useRef<
    Map<
      string,
      {
        original: {
          assetId: string;
          sourceStartMs: number;
          sourceDurationMs: number;
          durationMs: number;
          waveformPeaks: number[];
          name: string;
        };
        isRestored: boolean;
        keep?: {
          assetId: string;
          sourceStartMs: number;
          sourceDurationMs: number;
          durationMs: number;
          waveformPeaks: number[];
          name: string;
        };
        remove?: {
          assetId: string;
          sourceStartMs: number;
          sourceDurationMs: number;
          durationMs: number;
          waveformPeaks: number[];
          name: string;
        };
      }
    >
  >(new Map());
  const reversedPairCacheRef = useRef<
    Map<
      string,
      {
        original: {
          assetId: string;
          sourceStartMs: number;
          sourceDurationMs: number;
          durationMs: number;
          thumbnails: string[];
        };
        reversed?: {
          assetId: string;
          sourceStartMs: number;
          sourceDurationMs: number;
          durationMs: number;
          thumbnails: string[];
        };
      }
    >
  >(new Map());
  const [ttsGenerating, setTtsGenerating] = useState<boolean>(false);
  const [transcriptSegments, setTranscriptSegments] = useState<TranscriptSegment[]>([]);
  const [transcriptLanguage, setTranscriptLanguage] = useState<string | null>(null);
  const [isTranscribing, setIsTranscribing] = useState<boolean>(false);
  const [transcriptProgress, setTranscriptProgress] = useState<{
    percent: number;
    message: string;
  } | null>(null);
  const [ttsProgress, setTtsProgress] = useState<{ completed: number; total: number } | null>(null);
  const [ttsFailedCount, setTtsFailedCount] = useState<number>(0);
  const [errorBanner, setErrorBanner] = useState<AppError | null>(null);
  const [voiceProfiles, setVoiceProfiles] = useState<VoiceProfile[]>(() => loadVoiceProfiles());
  const [pronunciationDict, setPronunciationDict] = useState<PronunciationEntry[]>(() =>
    loadPronunciationDict()
  );
  const [libraryDrag, setLibraryDrag] = useState<LibraryDragState | null>(null);

  const ttsGeneratingRef = useRef(false);
  const videoThumbStripCacheRef = useRef<Map<string, string[]>>(new Map());

  const voiceProfilesRef = useRef(voiceProfiles);
  voiceProfilesRef.current = voiceProfiles;

  const pronunciationDictRef = useRef(pronunciationDict);
  pronunciationDictRef.current = pronunciationDict;

  const projectRef = useRef(project);
  projectRef.current = project;

  const pastRef = useRef(past);
  pastRef.current = past;

  const futureRef = useRef(future);
  futureRef.current = future;

  const selectedClipIdRef = useRef(selectedClipId);
  selectedClipIdRef.current = selectedClipId;

  const selectedClipIdsRef = useRef(selectedClipIds);
  selectedClipIdsRef.current = selectedClipIds;

  const transcriptSegmentsRef = useRef(transcriptSegments);
  transcriptSegmentsRef.current = transcriptSegments;

  const transcriptLanguageRef = useRef(transcriptLanguage);
  transcriptLanguageRef.current = transcriptLanguage;

  const projectFilePathRef = useRef(projectFilePath);
  projectFilePathRef.current = projectFilePath;

  const activeTimelineIdRef = useRef(activeTimelineId);
  activeTimelineIdRef.current = activeTimelineId;

  const timelinesRef = useRef(timelinesState);
  timelinesRef.current = timelinesState;

  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  const currentTimeRef = useRef<number>(0);
  const timeListenersRef = useRef<Set<(ms: number) => void>>(new Set());

  const emitCurrentTime = useCallback((ms: number) => {
    const clamped = Math.max(0, ms);
    currentTimeRef.current = clamped;
    const rounded = Math.round(clamped);
    for (const listener of timeListenersRef.current) {
      listener(rounded);
    }
  }, []);

  const getCurrentTimeMs = useCallback(() => Math.round(currentTimeRef.current), []);

  const subscribeCurrentTime = useCallback((listener: (ms: number) => void) => {
    timeListenersRef.current.add(listener);
    return () => {
      timeListenersRef.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (isTauriRuntime()) {
      commands
        .newProject({ name: null })
        .then((blank) => {
          setProject(blank);
        })
        .catch((err) => setErrorBanner(normalizeAppError(err)));
    }
  }, []);

  const hasPlayableMedia = useMemo(
    () => project.clips.some((c) => c.kind === "video" || c.kind === "audio"),
    [project.clips]
  );

  const inactiveTimelineSummaries = useMemo(() => {
    const map = new Map<string, TimelineTabSummary>();
    for (const tl of timelinesState) {
      if (tl.id === activeTimelineId) continue;
      map.set(tl.id, {
        id: tl.id,
        name: tl.name,
        hasPlayableMedia: tl.project.clips.some((c) => c.kind === "video" || c.kind === "audio"),
        clipCount: tl.project.clips.length,
      });
    }
    return map;
  }, [timelinesState, activeTimelineId]);

  const timelines = useMemo<TimelineTabSummary[]>(() => {
    return timelinesState.map((tl) => {
      if (tl.id === activeTimelineId) {
        return {
          id: tl.id,
          name: tl.name,
          hasPlayableMedia,
          clipCount: project.clips.length,
        };
      }
      return (
        inactiveTimelineSummaries.get(tl.id) ?? {
          id: tl.id,
          name: tl.name,
          hasPlayableMedia: false,
          clipCount: 0,
        }
      );
    });
  }, [timelinesState, activeTimelineId, hasPlayableMedia, project.clips.length, inactiveTimelineSummaries]);

  const hasAnyPlayableMedia = useMemo(
    () => timelines.some((t) => t.hasPlayableMedia),
    [timelines]
  );

  const buildActiveSnapshot = useCallback(
    (list: TimelineSession[]): TimelineSession[] =>
      list.map((tl) =>
        tl.id === activeTimelineIdRef.current
          ? {
              ...tl,
              project: projectRef.current,
              past: pastRef.current,
              future: futureRef.current,
              currentTimeMs: currentTimeRef.current,
              selectedClipId: selectedClipIdRef.current,
              selectedClipIds: selectedClipIdsRef.current,
              transcriptSegments: transcriptSegmentsRef.current,
              transcriptLanguage: transcriptLanguageRef.current,
              projectFilePath: projectFilePathRef.current,
            }
          : tl
      ),
    []
  );

  const loadTimelineSession = useCallback(
    (tl: TimelineSession) => {
      setIsPlayingState(false);
      setActiveTimelineId(tl.id);
      setProject(tl.project);
      setPast(tl.past);
      setFuture(tl.future);
      setSelectedClipIdState(tl.selectedClipId);
      setSelectedClipIds(tl.selectedClipIds);
      setTranscriptSegments(tl.transcriptSegments);
      setTranscriptLanguage(tl.transcriptLanguage);
      setProjectFilePath(tl.projectFilePath);
      emitCurrentTime(tl.currentTimeMs);
    },
    [emitCurrentTime]
  );

  const createTimeline = useCallback(() => {
    const snapped = buildActiveSnapshot(timelinesRef.current);
    const sharedAssets = collectSharedLibraryAssets(snapped);
    const existingNames = new Set(snapped.map((t) => t.name));
    let num = snapped.length + 1;
    while (existingNames.has(`Timeline ${String(num).padStart(2, "0")}`)) {
      num += 1;
    }
    const name = `Timeline ${String(num).padStart(2, "0")}`;
    const nextProject: ProjectDocument = {
      ...createBlankProjectFallback(name),
      assets: sharedAssets,
    };
    const nextSession: TimelineSession = {
      id: `timeline-${crypto.randomUUID().slice(0, 8)}`,
      name,
      project: nextProject,
      past: [],
      future: [],
      currentTimeMs: 0,
      selectedClipId: null,
      selectedClipIds: [],
      transcriptSegments: [],
      transcriptLanguage: null,
      projectFilePath: null,
    };
    const nextList = [...snapped, nextSession];
    setTimelinesState(nextList);
    loadTimelineSession(nextSession);
  }, [buildActiveSnapshot, loadTimelineSession]);

  const switchTimeline = useCallback(
    (timelineId: string) => {
      if (timelineId === activeTimelineIdRef.current) return;
      const snapped = buildActiveSnapshot(timelinesRef.current);
      const target = snapped.find((t) => t.id === timelineId);
      if (!target) return;
      setTimelinesState(snapped);
      loadTimelineSession(target);
    },
    [buildActiveSnapshot, loadTimelineSession]
  );

  const closeTimeline = useCallback(
    (timelineId: string) => {
      const snapped = buildActiveSnapshot(timelinesRef.current);
      if (snapped.length <= 1) return;
      const idx = snapped.findIndex((t) => t.id === timelineId);
      if (idx === -1) return;
      const nextList = snapped.filter((t) => t.id !== timelineId);
      setTimelinesState(nextList);
      if (timelineId === activeTimelineIdRef.current) {
        const fallback = nextList[Math.max(0, idx - 1)] ?? nextList[0];
        loadTimelineSession(fallback);
      }
    },
    [buildActiveSnapshot, loadTimelineSession]
  );

  const renameTimeline = useCallback((timelineId: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setTimelinesState((prev) =>
      prev.map((tl) =>
        tl.id === timelineId
          ? { ...tl, name: trimmed, project: { ...tl.project, name: trimmed } }
          : tl
      )
    );
    if (timelineId === activeTimelineIdRef.current) {
      setProject((prev) => ({ ...prev, name: trimmed }));
    }
  }, []);

  const getTimelineProjects = useCallback(() => {
    return buildActiveSnapshot(timelinesRef.current).map((tl) => ({
      id: tl.id,
      name: tl.name,
      project: tl.project,
    }));
  }, [buildActiveSnapshot]);

  const totalDurationMs = useMemo(() => {
    if (project.clips.length === 0) return 0;
    return project.clips.reduce((max, c) => Math.max(max, c.startMs + c.durationMs), 0);
  }, [project.clips]);

  const totalDurationRef = useRef(totalDurationMs);
  totalDurationRef.current = totalDurationMs;

  const selectedClip = useMemo(
    () => project.clips.find((c) => c.id === selectedClipId) ?? null,
    [project.clips, selectedClipId]
  );

  const commitProject = useCallback((updater: (prev: ProjectDocument) => ProjectDocument) => {
    setProject((prev) => {
      const next = updater(prev);
      if (next === prev) return prev;
      setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), prev]);
      setFuture([]);
      return next;
    });
  }, []);

  const updateProjectTransient = useCallback(
    (updater: (prev: ProjectDocument) => ProjectDocument) => {
      setProject((prev) => updater(prev));
    },
    []
  );

  const updateTimelineSessionProject = useCallback(
    (timelineId: string, updater: (prev: ProjectDocument) => ProjectDocument) => {
      if (activeTimelineIdRef.current === timelineId) {
        setProject((prev) => updater(prev));
      } else {
        setTimelinesState((prevList) =>
          prevList.map((tl) =>
            tl.id === timelineId ? { ...tl, project: updater(tl.project) } : tl
          )
        );
      }
    },
    []
  );

  const commitToTimeline = useCallback(
    (timelineId: string, updater: (prev: ProjectDocument) => ProjectDocument) => {
      if (activeTimelineIdRef.current === timelineId) {
        commitProject(updater);
        return;
      }
      setTimelinesState((prevList) =>
        prevList.map((tl) => {
          if (tl.id !== timelineId) return tl;
          const next = updater(tl.project);
          if (next === tl.project) return tl;
          return {
            ...tl,
            project: next,
            past: [...tl.past.slice(-(MAX_HISTORY - 1)), tl.project],
            future: [],
          };
        })
      );
    },
    [commitProject]
  );

  const setCurrentTimeMs = useCallback(
    (ms: number) => {
      const maxMs = totalDurationRef.current;
      emitCurrentTime(Math.min(maxMs, Math.max(0, Math.round(ms))));
    },
    [emitCurrentTime]
  );

  const setIsPlaying = useCallback(
    (playing: boolean) => {
      if (playing && !hasPlayableMedia) return;
      if (playing && currentTimeRef.current >= totalDurationRef.current && totalDurationRef.current > 0) {
        emitCurrentTime(0);
      }
      setIsPlayingState(playing);
    },
    [hasPlayableMedia, emitCurrentTime]
  );

  const togglePlayback = useCallback(() => {
    setIsPlaying(!isPlayingRef.current);
  }, [setIsPlaying]);

  useEffect(() => {
    if (!hasPlayableMedia && isPlaying) {
      setIsPlayingState(false);
    }
  }, [hasPlayableMedia, isPlaying]);

  useEffect(() => {
    if (currentTimeRef.current > totalDurationMs) {
      emitCurrentTime(totalDurationMs);
    }
  }, [totalDurationMs, emitCurrentTime]);

  // Shared project clock loop (no React re-render per frame)
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTimestamp = performance.now();

    const tick = (now: number) => {
      const delta = Math.min(100, Math.max(0, now - lastTimestamp));
      lastTimestamp = now;
      const nextMs = currentTimeRef.current + delta;
      const endMs = totalDurationRef.current;

      if (endMs > 0 && nextMs >= endMs) {
        emitCurrentTime(endMs);
        setIsPlayingState(false);
        return;
      }

      emitCurrentTime(nextMs);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, emitCurrentTime]);

  const dismissError = useCallback(() => setErrorBanner(null), []);
  const reportError = useCallback((err: unknown) => {
    setErrorBanner(normalizeAppError(err));
  }, []);

  const setZoomPxPerSec = useCallback((px: number) => {
    setZoomPxPerSecState(clamp(Math.round(px), 15, 240));
  }, []);

  const setProjectName = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      commitProject((prev) => ({ ...prev, name: trimmed }));
    },
    [commitProject]
  );

  const setAspectRatio = useCallback(
    (aspectRatio: AspectRatio) => {
      commitProject((prev) => ({ ...prev, aspectRatio }));
    },
    [commitProject]
  );

  const newProject = useCallback(async () => {
    try {
      setIsPlayingState(false);
      const blank = await commands.newProject({ name: "Timeline 01" });
      const freshSession: TimelineSession = {
        id: "timeline-1",
        name: "Timeline 01",
        project: blank,
        past: [],
        future: [],
        currentTimeMs: 0,
        selectedClipId: null,
        selectedClipIds: [],
        transcriptSegments: [],
        transcriptLanguage: null,
        projectFilePath: null,
      };
      setTimelinesState([freshSession]);
      setActiveTimelineId(freshSession.id);
      setProject(blank);
      setPast([]);
      setFuture([]);
      setSelectedClipId(null);
      setTranscriptSegments([]);
      setTranscriptLanguage(null);
      emitCurrentTime(0);
      setProjectFilePath(null);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(normalizeAppError(err));
    }
  }, []);

  const openProject = useCallback(async () => {
    try {
      if (!isTauriRuntime()) {
        setErrorBanner({
          code: "validationError",
          message: "Opening project files requires the desktop app runtime.",
          details: null,
        });
        return;
      }
      const chosen = await openDialog({
        multiple: false,
        filters: [{ name: "Cutline Project", extensions: ["cutline", "json"] }],
      });
      if (!chosen || typeof chosen !== "string") return;

      setIsPlayingState(false);
      const loaded = await commands.openProject({ path: chosen });
      const loadedName = loaded.name.trim() || "Timeline 01";
      const loadedSession: TimelineSession = {
        id: "timeline-1",
        name: loadedName,
        project: loaded,
        past: [],
        future: [],
        currentTimeMs: 0,
        selectedClipId: null,
        selectedClipIds: [],
        transcriptSegments: [],
        transcriptLanguage: null,
        projectFilePath: chosen,
      };
      setTimelinesState([loadedSession]);
      setActiveTimelineId(loadedSession.id);
      setProject(loaded);
      setPast([]);
      setFuture([]);
      setSelectedClipId(null);
      setTranscriptSegments([]);
      setTranscriptLanguage(null);
      emitCurrentTime(0);
      setProjectFilePath(chosen);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(normalizeAppError(err));
    }
  }, []);

  const saveProject = useCallback(
    async (saveAs = false) => {
      try {
        if (!isTauriRuntime()) {
          setErrorBanner({
            code: "validationError",
            message: "Saving project files requires the desktop app runtime.",
            details: null,
          });
          return;
        }
        let targetPath = saveAs ? null : projectFilePath;
        if (!targetPath) {
          const chosen = await saveDialog({
            defaultPath: `${projectRef.current.name.replace(/[^a-zA-Z0-9_-]/g, "_")}.cutline.json`,
            filters: [{ name: "Cutline Project", extensions: ["cutline.json", "json"] }],
          });
          if (!chosen) return;
          targetPath = chosen;
        }

        await commands.saveProject({ path: targetPath, project: projectRef.current });
        setProjectFilePath(targetPath);
        setErrorBanner(null);
      } catch (err) {
        setErrorBanner(normalizeAppError(err));
      }
    },
    [projectFilePath]
  );

  const importMediaFiles = useCallback(
    async (providedPaths?: string[]) => {
      try {
        let paths = providedPaths;
        if (!paths) {
          if (!isTauriRuntime()) {
            setErrorBanner({
              code: "validationError",
              message: "File import requires the desktop app runtime.",
              details: null,
            });
            return;
          }
          const selected = await openDialog({
            multiple: true,
            filters: [
              {
                name: "Media Files",
                extensions: [
                  "mp4",
                  "mov",
                  "mkv",
                  "webm",
                  "avi",
                  "m4v",
                  "wav",
                  "mp3",
                  "png",
                  "jpg",
                  "jpeg",
                  "webp",
                  "gif",
                  "bmp",
                ],
              },
              {
                name: "Images",
                extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"],
              },
            ],
          });
          if (!selected) return;
          paths = Array.isArray(selected) ? selected : [selected];
        }

        if (paths.length === 0) return;
        setIsImporting(true);

        const targetTimelineId = activeTimelineIdRef.current;
        const importedAll: MediaAsset[] = [];
        const CHUNK_SIZE = 6;
        for (let offset = 0; offset < paths.length; offset += CHUNK_SIZE) {
          const chunk = paths.slice(offset, offset + CHUNK_SIZE);
          const res = await commands.importMedia({ paths: chunk });
          if (res.assets.length > 0) {
            importedAll.push(...res.assets);
            commitToTimeline(targetTimelineId, (prev) => ({
              ...prev,
              assets: [...prev.assets, ...res.assets],
            }));
            setTimelinesState((prevList) =>
              prevList.map((tl) => {
                if (tl.id === targetTimelineId) return tl;
                const existingIds = new Set(tl.project.assets.map((a) => a.id));
                const added = res.assets.filter((a) => !existingIds.has(a.id));
                if (added.length === 0) return tl;
                return {
                  ...tl,
                  project: {
                    ...tl.project,
                    assets: [...tl.project.assets, ...added],
                  },
                };
              })
            );
          }
        }
        setIsImporting(false);

        if (isTauriRuntime() && importedAll.length > 0) {
          const runWithLimit = async <T,>(
            items: T[],
            limit: number,
            worker: (item: T) => Promise<void>
          ) => {
            let nextIdx = 0;
            const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
              while (nextIdx < items.length) {
                const idx = nextIdx++;
                await worker(items[idx]).catch(() => {});
              }
            });
            await Promise.all(runners);
          };

          const videoAssets = importedAll.filter((a) => a.kind === "video");
          const audioWaveAssets = importedAll.filter(
            (a) =>
              a.waveformPeaks.length === 0 &&
              (a.kind === "audio" || (a.kind === "video" && a.hasAudio))
          );
          const proxyCandidates = videoAssets.filter((a) => !a.previewPath);

          void runWithLimit(videoAssets, 2, async (importedAsset) => {
            const frameCount = clamp(Math.ceil(importedAsset.durationMs / 2500), 3, 16);
            const thumbRes = await commands.generateTimelineThumbnails({
              path: importedAsset.path,
              count: frameCount,
              width: 140,
            });
            if (thumbRes.thumbnails.length === 0) return;
            videoThumbStripCacheRef.current.set(importedAsset.id, thumbRes.thumbnails);
            updateTimelineSessionProject(targetTimelineId, (prev) => ({
              ...prev,
              clips: prev.clips.map((c) =>
                c.assetId === importedAsset.id && c.thumbnails.length <= 1
                  ? { ...c, thumbnails: thumbRes.thumbnails }
                  : c
              ),
            }));
          });

          void runWithLimit(audioWaveAssets, 2, async (importedAsset) => {
            const waveRes = await commands.getAudioWaveform({
              path: importedAsset.path,
              bins: 360,
            });
            if (waveRes.peaks.length === 0) return;
            const applyWave = (prev: ProjectDocument): ProjectDocument => ({
              ...prev,
              assets: prev.assets.map((a) =>
                a.id === importedAsset.id ? { ...a, waveformPeaks: waveRes.peaks } : a
              ),
              clips: prev.clips.map((c) =>
                c.assetId === importedAsset.id && c.waveformPeaks.length === 0
                  ? { ...c, waveformPeaks: waveRes.peaks }
                  : c
              ),
            });
            setProject(applyWave);
            setTimelinesState((prevList) =>
              prevList.map((tl) =>
                tl.id === activeTimelineIdRef.current
                  ? tl
                  : { ...tl, project: applyWave(tl.project) }
              )
            );
          });

          void runWithLimit(proxyCandidates, 1, async (importedAsset) => {
            const proxyPath = await commands.prepareVideoProxy(importedAsset.path);
            if (!proxyPath) return;
            const applyProxy = (prev: ProjectDocument): ProjectDocument => ({
              ...prev,
              assets: prev.assets.map((a) =>
                a.id === importedAsset.id ? { ...a, previewPath: proxyPath } : a
              ),
            });
            setProject(applyProxy);
            setTimelinesState((prevList) =>
              prevList.map((tl) =>
                tl.id === activeTimelineIdRef.current
                  ? tl
                  : { ...tl, project: applyProxy(tl.project) }
              )
            );
          });
        }
        setErrorBanner(null);
      } catch (err) {
        setErrorBanner(normalizeAppError(err));
      } finally {
        setIsImporting(false);
      }
    },
    [commitToTimeline, updateTimelineSessionProject]
  );

  const addAssetToTimeline = useCallback(
    (asset: MediaAsset, targetTrackId?: string, startMs?: number) => {
      const targetKind = asset.kind === "audio" ? "audio" : "video";
      const track =
        (targetTrackId
          ? projectRef.current.tracks.find((t) => t.id === targetTrackId && t.kind === targetKind)
          : undefined) ?? projectRef.current.tracks.find((t) => t.kind === targetKind);

      if (!track) return;

      const existingTrackClips = projectRef.current.clips.filter((c) => c.trackId === track.id);
      const defaultStart =
        startMs !== undefined
          ? Math.max(0, Math.round(startMs))
          : existingTrackClips.reduce((end, c) => Math.max(end, c.startMs + c.durationMs), 0);

      const cachedStrip =
        asset.kind === "video" ? videoThumbStripCacheRef.current.get(asset.id) : undefined;
      const initialThumbnails =
        cachedStrip && cachedStrip.length > 0
          ? cachedStrip
          : asset.thumbnailDataUrl
            ? [asset.thumbnailDataUrl]
            : asset.kind === "image"
              ? [isTauriRuntime() ? convertFileSrc(asset.path) : asset.path]
              : [];

      const newClipId = crypto.randomUUID();
      const newClip: TimelineClip = {
        id: newClipId,
        trackId: track.id,
        assetId: asset.id,
        kind: targetKind,
        name: asset.name,
        startMs: defaultStart,
        durationMs: asset.durationMs,
        sourceStartMs: 0,
        sourceDurationMs: asset.durationMs,
        videoProps:
          targetKind === "video"
            ? {
                positionX: 0,
                positionY: 0,
                scale: 100,
                rotation: 0,
                opacity: 100,
                maskType: "none",
                maskFeather: 0,
                maskSize: 100,
                maskPositionX: 0,
                maskPositionY: 0,
                maskRotation: 0,
                maskInvert: false,
                brightness: 0,
                contrast: 0,
                saturation: 0,
                temperature: 0,
                blendMode: "normal",
                stabilize: false,
                reduceNoise: false,
                removeFlicker: false,
                flipHorizontal: false,
                flipVertical: false,
                reversed: false,
                cropX: 0,
                cropY: 0,
                cropW: 100,
                cropH: 100,
                blur: 0,
              }
            : null,
        audioProps:
          targetKind === "audio"
            ? {
                volume: 100,
                fadeInMs: 0,
                fadeOutMs: 0,
                speed: 1,
                preservePitch: false,
                voiceChanger: null,
              }
            : null,
        captionProps: null,
        effectProps: null,
        thumbnails: initialThumbnails,
        waveformPeaks: asset.waveformPeaks,
        markers: [],
      };

      commitProject((prev) => {
        const nextClips = resolveSameTrackNonOverlap(
          [...prev.clips, newClip],
          newClipId,
          prev.tracks
        );
        return {
          ...prev,
          clips: nextClips,
        };
      });
      setSelectedClipId(newClipId);

      // Generate real multi-frame thumbnail strip in the background for video clips if not cached
      if (asset.kind === "video" && isTauriRuntime() && !cachedStrip) {
        const frameCount = clamp(Math.ceil(asset.durationMs / 2500), 3, 16);
        commands
          .generateTimelineThumbnails({
            path: asset.path,
            count: frameCount,
            width: 140,
          })
          .then((res) => {
            if (res.thumbnails.length === 0) return;
            videoThumbStripCacheRef.current.set(asset.id, res.thumbnails);
            setProject((prev) => ({
              ...prev,
              clips: prev.clips.map((c) =>
                c.id === newClipId ? { ...c, thumbnails: res.thumbnails } : c
              ),
            }));
          })
          .catch(() => {
            // Keep poster thumbnail if strip extraction fails
          });
      }
    },
    [commitProject]
  );

  const addCaptionClip = useCallback(
    (
      text = "New caption",
      startMs?: number,
      durationMs = 3000,
      captionPatch?: Partial<CaptionClipProps>
    ) => {
      const clipStart = startMs !== undefined ? Math.max(0, Math.round(startMs)) : currentTimeRef.current;
      const clipDuration = Math.max(300, Math.round(durationMs));
      const newClipId = crypto.randomUUID();

      commitProject((prev) => {
        const baseTrack = prev.tracks.find((t) => t.kind === "captions");
        if (!baseTrack) return prev;

        const clipEnd = clipStart + clipDuration;
        const overlapsBase = prev.clips.some(
          (c) =>
            c.trackId === baseTrack.id &&
            clipStart < c.startMs + c.durationMs &&
            clipEnd > c.startMs
        );
        let nextTracks = prev.tracks;
        let destTrackId = baseTrack.id;

        if (overlapsBase) {
          const anchorIdx = prev.tracks.findIndex((t) => t.id === baseTrack.id);
          if (anchorIdx !== -1) {
            const sameKindCount = prev.tracks.filter((t) => t.kind === "captions").length;
            const newTrack: TimelineTrack = {
              id: `track-captions-${crypto.randomUUID().slice(0, 8)}`,
              name: `Captions ${sameKindCount + 1}`,
              kind: "captions",
              audioRole: null,
              muted: false,
              solo: false,
              volume: 100,
            };
            nextTracks = [
              ...prev.tracks.slice(0, anchorIdx),
              newTrack,
              ...prev.tracks.slice(anchorIdx),
            ];
            destTrackId = newTrack.id;
          }
        }

        const clip: TimelineClip = {
          id: newClipId,
          trackId: destTrackId,
          assetId: null,
          kind: "captions",
          name: text.trim() || "Caption",
          startMs: clipStart,
          durationMs: clipDuration,
          sourceStartMs: 0,
          sourceDurationMs: clipDuration,
          videoProps: null,
          audioProps: null,
          captionProps: {
            ...createDefaultCaptionProps(text.trim() || "Caption"),
            ...captionPatch,
          },
          effectProps: null,
          thumbnails: [],
          waveformPeaks: [],
          markers: [],
        };

        return {
          ...prev,
          tracks: nextTracks,
          clips: [...prev.clips, clip],
        };
      });
      setSelectedClipId(newClipId);
    },
    [commitProject]
  );

  const addEffectClip = useCallback(
    (effectType = "blur", blur = 50, startMs?: number, durationMs = 3000) => {
      const clipStart =
        startMs !== undefined ? Math.max(0, Math.round(startMs)) : currentTimeRef.current;
      const newClipId = crypto.randomUUID();

      commitProject((prev) => {
        let effectTrack = prev.tracks.find((t) => t.kind === "effects");
        let nextTracks = prev.tracks;
        if (!effectTrack) {
          effectTrack = {
            id: `track-effects-${crypto.randomUUID().slice(0, 8)}`,
            name: "Effects",
            kind: "effects",
            audioRole: null,
            muted: false,
            solo: false,
            volume: 100,
          };
          nextTracks = normalizeTrackOrder([...prev.tracks, effectTrack]);
        }

        const effectLabels: Record<string, string> = {
          blur: "Blur",
          pixelate: "Pixelate",
          grayscale: "Grayscale",
          sepia: "Sepia",
          invert: "Invert",
          vignette: "Vignette",
          sharpen: "Sharpen",
        };
        const clip: TimelineClip = {
          id: newClipId,
          trackId: effectTrack.id,
          assetId: null,
          kind: "effects",
          name: effectLabels[effectType] ?? effectType,
          startMs: clipStart,
          durationMs: Math.max(300, Math.round(durationMs)),
          sourceStartMs: 0,
          sourceDurationMs: Math.max(300, Math.round(durationMs)),
          videoProps: null,
          audioProps: null,
          captionProps: null,
          effectProps: {
            effectType,
            blur: clamp(Math.round(blur), 0, 100),
            maskType: null,
            maskFeather: null,
            maskSize: null,
            maskWidth: null,
            maskHeight: null,
            maskPositionX: null,
            maskPositionY: null,
            maskRotation: null,
            maskInvert: null,
            brightness: null,
            contrast: null,
            saturation: null,
            temperature: null,
            intensity: null,
          },
          thumbnails: [],
          waveformPeaks: [],
          markers: [],
        };

        const nextClips = resolveSameTrackNonOverlap(
          [...prev.clips, clip],
          newClipId,
          nextTracks
        );
        return {
          ...prev,
          tracks: nextTracks,
          clips: nextClips,
        };
      });
      setSelectedClipId(newClipId);
    },
    [commitProject]
  );

  const addFilterClip = useCallback(
    (preset: FilterPreset, startMs?: number, durationMs = 5000) => {
      const clipStart =
        startMs !== undefined ? Math.max(0, Math.round(startMs)) : currentTimeRef.current;
      const newClipId = crypto.randomUUID();

      commitProject((prev) => {
        let effectTrack = prev.tracks.find((t) => t.kind === "effects");
        let nextTracks = prev.tracks;
        if (!effectTrack) {
          effectTrack = {
            id: `track-effects-${crypto.randomUUID().slice(0, 8)}`,
            name: "Effects",
            kind: "effects",
            audioRole: null,
            muted: false,
            solo: false,
            volume: 100,
          };
          nextTracks = normalizeTrackOrder([...prev.tracks, effectTrack]);
        }

        const clip: TimelineClip = {
          id: newClipId,
          trackId: effectTrack.id,
          assetId: null,
          kind: "effects",
          name: preset.name,
          startMs: clipStart,
          durationMs: Math.max(300, Math.round(durationMs)),
          sourceStartMs: 0,
          sourceDurationMs: Math.max(300, Math.round(durationMs)),
          videoProps: null,
          audioProps: null,
          captionProps: null,
          effectProps: {
            effectType: "filter",
            blur: clamp(Math.round(preset.blur ?? 0), 0, 100),
            maskType: null,
            maskFeather: null,
            maskSize: null,
            maskWidth: null,
            maskHeight: null,
            maskPositionX: null,
            maskPositionY: null,
            maskRotation: null,
            maskInvert: null,
            brightness: preset.brightness,
            contrast: preset.contrast,
            saturation: preset.saturation,
            temperature: preset.temperature,
            intensity: 100,
          },
          thumbnails: [],
          waveformPeaks: [],
          markers: [],
        };

        const nextClips = resolveSameTrackNonOverlap(
          [...prev.clips, clip],
          newClipId,
          nextTracks
        );
        return {
          ...prev,
          tracks: nextTracks,
          clips: nextClips,
        };
      });
      setSelectedClipId(newClipId);
    },
    [commitProject]
  );

  const importCaptionFile = useCallback(async () => {
    try {
      if (!isTauriRuntime()) {
        setErrorBanner({
          code: "validationError",
          message: "Uploading caption files requires the desktop app runtime.",
          details: null,
        });
        return;
      }

      const selected = await openDialog({
        multiple: false,
        filters: [
          {
            name: "Caption Files",
            extensions: ["srt", "vtt", "txt"],
          },
        ],
      });
      if (!selected || typeof selected !== "string") return;

      const track = projectRef.current.tracks.find((t) => t.kind === "captions");
      if (!track) return;

      const res = await commands.importCaptions({ path: selected });
      const hasGenderTags = res.cues.some((cue) => detectCaptionGenderTag(cue.text) !== null);
      let voiceGenderMap: Map<string, string> | undefined;
      if (
        hasGenderTags &&
        isTauriRuntime() &&
        voiceProfilesRef.current.some((p) => !p.gender)
      ) {
        try {
          const voicesRes = await commands.listTtsVoices();
          voiceGenderMap = new Map(voicesRes.voices.map((v) => [v.shortName, v.gender]));
        } catch {
          // Fall back to local profile metadata and name heuristics
        }
      }

      const newClips: TimelineClip[] = res.cues.map((cue) => {
        const genderTag = detectCaptionGenderTag(cue.text);
        const matchedProfile = genderTag
          ? findVoiceProfileForGender(voiceProfilesRef.current, genderTag, voiceGenderMap)
          : undefined;
        const cleanedText = cue.text
          .replace(/\[(male|female)\]\s*/gi, "")
          .replace(/\s+/g, " ")
          .trim();
        return {
          id: crypto.randomUUID(),
          trackId: track.id,
          assetId: null,
          kind: "captions",
          name: cleanedText.slice(0, 40) || "Caption",
          startMs: Math.max(0, Math.round(cue.startMs)),
          durationMs: Math.max(200, Math.round(cue.durationMs)),
          sourceStartMs: 0,
          sourceDurationMs: Math.max(200, Math.round(cue.durationMs)),
          videoProps: null,
          audioProps: null,
          captionProps: {
            ...createDefaultCaptionProps(cleanedText),
            voiceProfileId: matchedProfile?.id ?? null,
          },
          effectProps: null,
          thumbnails: [],
          waveformPeaks: [],
          markers: [],
        };
      });

      if (newClips.length === 0) return;

      commitProject((prev) => ({
        ...prev,
        clips: [...prev.clips, ...newClips],
      }));
      setSelectedClipId(newClips[0].id);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(normalizeAppError(err));
    }
  }, [commitProject]);

  const importCaptionsFromText = useCallback(async (rawText: string): Promise<boolean> => {
    try {
      const clipText = rawText.trim();
      if (!clipText) {
        setErrorBanner({
          code: "validationError",
          message: "Caption text is empty. Paste .srt, .vtt, or plain text first.",
          details: null,
        });
        return false;
      }

      const track = projectRef.current.tracks.find((t) => t.kind === "captions");
      if (!track) return false;

      const parseTimestampMs = (raw: string): number | null => {
        const clean = raw.trim().replace(",", ".");
        const parts = clean.split(":");
        if (parts.length === 3) {
          const h = Number(parts[0]);
          const m = Number(parts[1]);
          const s = Number(parts[2]);
          if (Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s)) {
            return Math.round((h * 3600 + m * 60 + s) * 1000);
          }
        } else if (parts.length === 2) {
          const m = Number(parts[0]);
          const s = Number(parts[1]);
          if (Number.isFinite(m) && Number.isFinite(s)) {
            return Math.round((m * 60 + s) * 1000);
          }
        }
        return null;
      };

      const cues: { startMs: number; durationMs: number; text: string }[] = [];
      const blocks = clipText.replace(/\r\n/g, "\n").split(/\n{2,}/);
      const timeArrowRe =
        /(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)/;

      if (timeArrowRe.test(clipText)) {
        for (const block of blocks) {
          const lines = block
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean);
          const timeIdx = lines.findIndex((l) => timeArrowRe.test(l));
          if (timeIdx === -1) continue;
          const m = lines[timeIdx].match(timeArrowRe);
          if (!m) continue;
          const startMs = parseTimestampMs(m[1]);
          const endMs = parseTimestampMs(m[2]);
          if (startMs === null || endMs === null) continue;
          const body = lines
            .slice(timeIdx + 1)
            .join(" ")
            .replace(/<[^>]+>/g, "")
            .trim();
          if (!body) continue;
          cues.push({
            startMs: Math.max(0, startMs),
            durationMs: Math.max(200, endMs - startMs),
            text: body,
          });
        }
      } else {
        const lines = clipText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        let cursorMs = Math.max(0, Math.round(currentTimeRef.current));
        for (const line of lines) {
          cues.push({
            startMs: cursorMs,
            durationMs: 3000,
            text: line,
          });
          cursorMs += 3000;
        }
      }

      if (cues.length === 0) {
        setErrorBanner({
          code: "validationError",
          message: "No valid caption lines found in clipboard.",
          details: null,
        });
        return false;
      }

      const hasGenderTags = cues.some((cue) => detectCaptionGenderTag(cue.text) !== null);
      let voiceGenderMap: Map<string, string> | undefined;
      if (
        hasGenderTags &&
        isTauriRuntime() &&
        voiceProfilesRef.current.some((p) => !p.gender)
      ) {
        try {
          const voicesRes = await commands.listTtsVoices();
          voiceGenderMap = new Map(voicesRes.voices.map((v) => [v.shortName, v.gender]));
        } catch {
          // Fall back to local profile metadata and name heuristics
        }
      }

      const newClips: TimelineClip[] = cues.map((cue) => {
        const genderTag = detectCaptionGenderTag(cue.text);
        const matchedProfile = genderTag
          ? findVoiceProfileForGender(voiceProfilesRef.current, genderTag, voiceGenderMap)
          : undefined;
        const cleanedText = cue.text
          .replace(/\[(male|female)\]\s*/gi, "")
          .replace(/\s+/g, " ")
          .trim();
        return {
          id: crypto.randomUUID(),
          trackId: track.id,
          assetId: null,
          kind: "captions",
          name: cleanedText.slice(0, 40) || "Caption",
          startMs: cue.startMs,
          durationMs: cue.durationMs,
          sourceStartMs: 0,
          sourceDurationMs: cue.durationMs,
          videoProps: null,
          audioProps: null,
          captionProps: {
            ...createDefaultCaptionProps(cleanedText),
            voiceProfileId: matchedProfile?.id ?? null,
          },
          effectProps: null,
          thumbnails: [],
          waveformPeaks: [],
          markers: [],
        };
      });

      commitProject((prev) => ({
        ...prev,
        clips: [...prev.clips, ...newClips],
      }));
      setSelectedClipId(newClips[0].id);
      setErrorBanner(null);
      return true;
    } catch (err) {
      setErrorBanner(normalizeAppError(err));
      return false;
    }
  }, [commitProject]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    listen<{ percent: number; message: string }>("transcript-progress", (ev) => {
      setTranscriptProgress({
        percent: ev.payload.percent,
        message: ev.payload.message,
      });
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, []);

  const transcribeTrack = useCallback(
    async (trackId: string, language: string | null, modelSize = "large-v3") => {
      const current = projectRef.current;
      const track = current.tracks.find((t) => t.id === trackId);
      if (!track) {
        setErrorBanner({
          code: "validationError",
          message: "Selected track not found.",
          details: null,
        });
        return;
      }

      const assetMap = new Map(current.assets.map((a) => [a.id, a]));
      const trackClips = current.clips
        .filter((c) => {
          if (c.trackId !== trackId || !c.assetId) return false;
          const vol = c.audioProps?.volume ?? 100;
          return vol > 0;
        })
        .sort((a, b) => a.startMs - b.startMs);

      const inputs: TranscriptClipInput[] = [];
      for (const clip of trackClips) {
        const asset = clip.assetId ? assetMap.get(clip.assetId) : undefined;
        if (!asset || asset.kind === "image") continue;
        inputs.push({
          clipId: clip.id,
          path: asset.path,
          startMs: clip.startMs,
          durationMs: clip.durationMs,
          sourceStartMs: clip.sourceStartMs,
          sourceDurationMs: clip.sourceDurationMs,
          speed: clip.audioProps?.speed ?? 1,
        });
      }

      if (inputs.length === 0) {
        setErrorBanner({
          code: "validationError",
          message: "No video or audio clips with sound found on the selected track.",
          details: null,
        });
        return;
      }

      setIsTranscribing(true);
      setTranscriptProgress({ percent: 0, message: "Starting Faster-Whisper..." });
      setErrorBanner(null);

      try {
        const res = await commands.transcribeTrack({
          clips: inputs,
          language: language && language !== "auto" ? language : null,
          modelSize,
        });
        setTranscriptSegments(res.segments);
        setTranscriptLanguage(res.language);
      } catch (err) {
        setErrorBanner(normalizeAppError(err));
      } finally {
        setIsTranscribing(false);
        setTranscriptProgress(null);
      }
    },
    []
  );

  const updateTranscriptSegment = useCallback((segmentId: string, text: string) => {
    setTranscriptSegments((prev) =>
      prev.map((seg) => (seg.id === segmentId ? { ...seg, text } : seg))
    );
  }, []);

  const deleteTranscriptSegment = useCallback((segmentId: string) => {
    setTranscriptSegments((prev) => prev.filter((seg) => seg.id !== segmentId));
  }, []);

  const addTranscriptToCaptions = useCallback(
    (replaceExisting = false) => {
      if (transcriptSegments.length === 0) return;
      const track = projectRef.current.tracks.find((t) => t.kind === "captions");
      if (!track) return;

      const newClips: TimelineClip[] = transcriptSegments
        .filter((seg) => seg.text.trim().length > 0)
        .map((seg) => {
          const clean = seg.text.trim();
          const durMs = Math.max(120, seg.endMs - seg.startMs);
          return {
            id: crypto.randomUUID(),
            trackId: track.id,
            assetId: null,
            kind: "captions",
            name: clean.slice(0, 40) || "Caption",
            startMs: seg.startMs,
            durationMs: durMs,
            sourceStartMs: 0,
            sourceDurationMs: durMs,
            videoProps: null,
            audioProps: null,
            captionProps: createDefaultCaptionProps(clean),
            effectProps: null,
            thumbnails: [],
            waveformPeaks: [],
            markers: [],
          };
        });

      if (newClips.length === 0) return;
      commitProject((prev) => ({
        ...prev,
        clips: replaceExisting
          ? [
              ...prev.clips.filter((c) => !(c.kind === "captions" && !c.captionProps?.isText)),
              ...newClips,
            ]
          : [...prev.clips, ...newClips],
      }));
      setSelectedClipId(newClips[0].id);
      setErrorBanner(null);
    },
    [commitProject, setSelectedClipId, transcriptSegments]
  );

  const generateCaptionTts = useCallback(
    async (
      clipIds: string[],
      voiceShortName: string,
      syncSpeechAndText: boolean,
      fitToSlot = true,
      onProgress?: (completed: number, total: number) => void
    ) => {
      if (ttsGeneratingRef.current) return;
      ttsGeneratingRef.current = true;
      try {
        if (!isTauriRuntime()) {
          setErrorBanner({
            code: "validationError",
            message: "Edge TTS synthesis requires the desktop app runtime.",
            details: null,
          });
          return;
        }

        const targetTimelineId = activeTimelineIdRef.current;
        const allCaptionsSorted = projectRef.current.clips
          .filter((c) => c.kind === "captions")
          .sort((a, b) => a.startMs - b.startMs);

        const targets = allCaptionsSorted.filter((c) => clipIds.includes(c.id));
        if (targets.length === 0) return;

        setTtsGenerating(true);
        setTtsFailedCount(0);
        setTtsProgress({ completed: 0, total: targets.length });
        onProgress?.(0, targets.length);

        const snapshotBeforeBatch = projectRef.current;
        let successCount = 0;
        let completedCount = 0;
        let firstError: AppError | null = null;
        let failedCount = 0;
        const retryTargets: TimelineClip[] = [];

        const synthesizeAndPlace = async (cap: TimelineClip): Promise<boolean> => {
          const rawText = (cap.captionProps?.text || cap.name).trim();
          const spokenText = applyPronunciationDictionary(
            rawText,
            pronunciationDictRef.current
          );

          if (!spokenText || !/[\p{L}\p{N}]/u.test(spokenText)) {
            return true;
          }

          const capIdx = allCaptionsSorted.findIndex((c) => c.id === cap.id);
          const nextCap = capIdx >= 0 ? allCaptionsSorted[capIdx + 1] : undefined;
          const maxDurationMs = nextCap
            ? Math.max(250, nextCap.startMs - cap.startMs - 80)
            : null;

          const profileId = cap.captionProps?.voiceProfileId;
          const profile = profileId
            ? voiceProfilesRef.current.find((p) => p.id === profileId)
            : undefined;
          const resolvedVoice =
            profile?.voiceShortName ||
            voiceShortName ||
            DEFAULT_VOICE_PROFILES[0].voiceShortName;
          const resolvedRate = profile?.rate ?? null;

          const res = await commands.synthesizeSpeech({
            text: spokenText,
            voice: resolvedVoice,
            rate: resolvedRate,
            targetDurationMs: Math.max(250, cap.durationMs),
            maxDurationMs,
            fitToSlot,
          });
          successCount += 1;

          // Place each generated audio clip on the timeline immediately as it completes
          updateTimelineSessionProject(targetTimelineId, (prev) => {
            let voiceoverTrack = prev.tracks.find(
              (t) => t.kind === "audio" && t.audioRole === "voiceover"
            );
            let nextTracks = prev.tracks;
            if (!voiceoverTrack) {
              voiceoverTrack = {
                id: `track-voiceover-${crypto.randomUUID().slice(0, 8)}`,
                name: "Voiceover",
                kind: "audio",
                audioRole: "voiceover",
                muted: false,
                solo: false,
                volume: 100,
              };
              nextTracks = [...prev.tracks, voiceoverTrack];
            }

            const newAudioClip: TimelineClip = {
              id: crypto.randomUUID(),
              trackId: voiceoverTrack.id,
              assetId: res.asset.id,
              kind: "audio",
              name: res.asset.name,
              startMs: cap.startMs,
              durationMs: res.asset.durationMs,
              sourceStartMs: 0,
              sourceDurationMs: res.asset.durationMs,
              videoProps: null,
              audioProps: {
                volume: 100,
                fadeInMs: 0,
                fadeOutMs: 0,
                speed: 1,
                preservePitch: false,
                voiceChanger: null,
              },
              captionProps: null,
              effectProps: null,
              thumbnails: [],
              waveformPeaks: res.asset.waveformPeaks,
              markers: [],
            };

            // Remove previous voiceover clip at this regenerated caption slot to prevent overlap
            const filteredPrevClips = prev.clips.filter(
              (c) =>
                !(
                  c.trackId === voiceoverTrack!.id &&
                  c.kind === "audio" &&
                  Math.abs(c.startMs - cap.startMs) <= 40
                )
            );

            const updatedClips = syncSpeechAndText
              ? filteredPrevClips.map((c) =>
                  c.id === cap.id ? { ...c, durationMs: res.asset.durationMs } : c
                )
              : filteredPrevClips;

            return {
              ...prev,
              tracks: nextTracks,
              assets: [...prev.assets, res.asset],
              clips: [...updatedClips, newAudioClip],
            };
          });
          return true;
        };

        let nextIndex = 0;
        const concurrency = Math.min(3, targets.length);

        const runWorker = async () => {
          while (true) {
            const idx = nextIndex;
            nextIndex += 1;
            if (idx >= targets.length) break;

            const cap = targets[idx];
            try {
              await synthesizeAndPlace(cap);
              completedCount += 1;
              setTtsProgress({ completed: completedCount, total: targets.length });
              onProgress?.(completedCount, targets.length);
            } catch {
              retryTargets.push(cap);
              await new Promise((resolve) => setTimeout(resolve, 600));
            }
          }
        };

        await Promise.all(Array.from({ length: concurrency }, () => runWorker()));

        // Pass 2: sequentially retry any captions that hit transient Edge TTS throttling
        if (retryTargets.length > 0) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          for (let i = 0; i < retryTargets.length; i += 1) {
            const cap = retryTargets[i];
            if (i > 0) {
              await new Promise((resolve) => setTimeout(resolve, 400));
            }
            try {
              await synthesizeAndPlace(cap);
            } catch (err) {
              failedCount += 1;
              if (!firstError) {
                const rawText = (cap.captionProps?.text || cap.name).trim();
                const snippet = rawText.length > 40 ? `${rawText.slice(0, 40)}...` : rawText;
                const normalized = normalizeAppError(err);
                firstError = {
                  ...normalized,
                  details: `${normalized.details ?? normalized.message} ("${snippet}")`,
                };
              }
            } finally {
              completedCount += 1;
              setTtsProgress({ completed: completedCount, total: targets.length });
              onProgress?.(completedCount, targets.length);
            }
          }
        }

        if (successCount > 0) {
          if (activeTimelineIdRef.current === targetTimelineId) {
            setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), snapshotBeforeBatch]);
            setFuture([]);
          } else {
            setTimelinesState((prevList) =>
              prevList.map((tl) =>
                tl.id === targetTimelineId
                  ? {
                      ...tl,
                      past: [...tl.past.slice(-(MAX_HISTORY - 1)), snapshotBeforeBatch],
                      future: [],
                    }
                  : tl
              )
            );
          }
        }

        if (successCount === 0) {
          setTtsFailedCount(failedCount);
          if (firstError) {
            setErrorBanner(firstError);
          }
          return;
        }

        setTtsFailedCount(failedCount);
        if (failedCount > 0) {
          setErrorBanner({
            code: firstError?.code ?? "internalError",
            message: `Generated ${successCount} caption(s); ${failedCount} failed.`,
            details: firstError?.details ?? firstError?.message ?? null,
          });
        } else {
          setErrorBanner(null);
        }
      } catch (err) {
        setErrorBanner(normalizeAppError(err));
      } finally {
        ttsGeneratingRef.current = false;
        setTtsGenerating(false);
        setTtsProgress(null);
      }
    },
    [updateTimelineSessionProject]
  );

  const addAudioTrack = useCallback(
    (role: AudioTrackRole) => {
      const labelMap: Record<AudioTrackRole, string> = {
        primary: "Audio",
        voiceover: "Voiceover",
        music: "Music",
        sfx: "SFX",
      };
      const existingCount = projectRef.current.tracks.filter((t) => t.audioRole === role).length;
      const suffix = existingCount > 0 ? ` ${existingCount + 1}` : "";
      const newTrack: TimelineTrack = {
        id: `track-audio-${crypto.randomUUID().slice(0, 8)}`,
        name: `${labelMap[role]}${suffix}`,
        kind: "audio",
        audioRole: role,
        muted: false,
        solo: false,
        volume: 100,
      };
      commitProject((prev) => ({
        ...prev,
        tracks: normalizeTrackOrder([...prev.tracks, newTrack]),
      }));
    },
    [commitProject]
  );


  const moveClip = useCallback(
    (
      clipId: string,
      newStartMs: number,
      newTrackId?: string,
      layerTarget?: ClipLayerDropTarget,
      resolveOverlap = false
    ) => {
      commitProject((prev) => {
        const movingClip = prev.clips.find((c) => c.id === clipId);
        if (!movingClip) return prev;

        let nextTracks = prev.tracks;
        let resolvedTrackId = movingClip.trackId;

        if (layerTarget?.mode === "existing") {
          const existing = prev.tracks.find(
            (t) => t.id === layerTarget.trackId && t.kind === movingClip.kind
          );
          if (existing) {
            resolvedTrackId = existing.id;
          }
        } else if (
          layerTarget?.mode === "new-above" ||
          layerTarget?.mode === "new-below"
        ) {
          const anchorIdx = prev.tracks.findIndex(
            (t) => t.id === layerTarget.anchorTrackId && t.kind === movingClip.kind
          );
          if (anchorIdx !== -1) {
            const anchor = prev.tracks[anchorIdx];
            const kindLabel =
              movingClip.kind === "video"
                ? "Video"
                : movingClip.kind === "captions"
                  ? "Captions"
                  : "Audio";
            const sameKindCount = prev.tracks.filter((t) => t.kind === movingClip.kind).length;
            const newTrack: TimelineTrack = {
              id: `track-${movingClip.kind}-${crypto.randomUUID().slice(0, 8)}`,
              name: `${kindLabel} ${sameKindCount + 1}`,
              kind: movingClip.kind,
              audioRole: anchor.audioRole,
              muted: false,
              solo: false,
              volume: 100,
            };
            const insertIdx = layerTarget.mode === "new-above" ? anchorIdx : anchorIdx + 1;
            nextTracks = [
              ...prev.tracks.slice(0, insertIdx),
              newTrack,
              ...prev.tracks.slice(insertIdx),
            ];
            resolvedTrackId = newTrack.id;
          }
        } else if (newTrackId) {
          const existing = prev.tracks.find(
            (t) => t.id === newTrackId && t.kind === movingClip.kind
          );
          if (existing) {
            resolvedTrackId = existing.id;
          }
        }

        let nextClips = prev.clips.map((c) =>
          c.id === clipId
            ? {
                ...c,
                startMs: Math.max(0, Math.round(newStartMs)),
                trackId: resolvedTrackId,
              }
            : c
        );

        const finalTracks = pruneEmptyExtraTracks(nextTracks, nextClips);
        if (resolveOverlap) {
          nextClips = resolveSameTrackNonOverlap(nextClips, clipId, finalTracks);
          nextClips = compactMagneticVideoTrack(nextClips, finalTracks);
        }

        return {
          ...prev,
          tracks: finalTracks,
          clips: nextClips,
        };
      });
    },
    [commitProject]
  );

  const trimClip = useCallback(
    (clipId: string, edge: "left" | "right", newBoundaryMs: number) => {
      const minDuration = 200;
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (c.id !== clipId) return c;
          const rounded = Math.max(0, Math.round(newBoundaryMs));
          const isExtendable =
            c.kind === "captions" ||
            c.kind === "effects" ||
            prev.assets.find((a) => a.id === c.assetId)?.kind === "image";

          if (edge === "left") {
            const clipEnd = c.startMs + c.durationMs;
            const maxStart = clipEnd - minDuration;
            const prevNeighborEnd =
              c.kind === "video"
                ? prev.clips
                    .filter(
                      (other) =>
                        other.trackId === c.trackId &&
                        other.id !== c.id &&
                        other.startMs + other.durationMs <= c.startMs
                    )
                    .reduce((max, other) => Math.max(max, other.startMs + other.durationMs), 0)
                : 0;
            const minStart = Math.max(
              prevNeighborEnd,
              isExtendable ? 0 : Math.max(0, c.startMs - c.sourceStartMs)
            );
            const clampedStart = clamp(rounded, minStart, maxStart);
            const delta = clampedStart - c.startMs;
            const nextDuration = clipEnd - clampedStart;
            return {
              ...c,
              startMs: clampedStart,
              durationMs: nextDuration,
              sourceStartMs: Math.max(0, c.sourceStartMs + delta),
              markers: (c.markers ?? [])
                .map((m) => m - delta)
                .filter((m) => m >= 0 && m <= nextDuration),
            };
          } else {
            const minEnd = c.startMs + minDuration;
            const nextNeighborStart =
              c.kind === "video"
                ? prev.clips
                    .filter(
                      (other) =>
                        other.trackId === c.trackId &&
                        other.id !== c.id &&
                        other.startMs >= c.startMs + c.durationMs
                    )
                    .reduce((min, other) => Math.min(min, other.startMs), Number.MAX_SAFE_INTEGER)
                : Number.MAX_SAFE_INTEGER;
            const maxEnd = Math.min(
              nextNeighborStart,
              isExtendable
                ? Number.MAX_SAFE_INTEGER
                : c.startMs + (c.sourceDurationMs - c.sourceStartMs)
            );
            const clampedEnd = clamp(rounded, minEnd, maxEnd);
            const nextDuration = clampedEnd - c.startMs;
            return {
              ...c,
              durationMs: nextDuration,
              markers: (c.markers ?? []).filter((m) => m >= 0 && m <= nextDuration),
            };
          }
        }),
      }));
    },
    [commitProject]
  );


  const fitClipToTimeline = useCallback(
    (clipId: string) => {
      const minDuration = 200;
      commitProject((prev) => {
        const target = prev.clips.find((c) => c.id === clipId);
        if (!target) return prev;
        const isImage = prev.assets.find((a) => a.id === target.assetId)?.kind === "image";
        if (target.kind !== "effects" && !isImage) return prev;

        const timelineEndMs = prev.clips
          .filter((c) => c.id !== clipId)
          .reduce((max, c) => Math.max(max, c.startMs + c.durationMs), 0);
        if (timelineEndMs < minDuration) return prev;

        const prevNeighborEnd = prev.clips
          .filter(
            (other) =>
              other.trackId === target.trackId &&
              other.id !== target.id &&
              other.startMs + other.durationMs <= target.startMs
          )
          .reduce((max, other) => Math.max(max, other.startMs + other.durationMs), 0);

        const nextNeighborStart = prev.clips
          .filter(
            (other) =>
              other.trackId === target.trackId &&
              other.id !== target.id &&
              other.startMs >= target.startMs + target.durationMs
          )
          .reduce((min, other) => Math.min(min, other.startMs), Number.MAX_SAFE_INTEGER);

        const newStartMs = prevNeighborEnd;
        const targetEndMs = Math.min(timelineEndMs, nextNeighborStart);
        if (targetEndMs - newStartMs < minDuration) return prev;

        return {
          ...prev,
          clips: prev.clips.map((c) =>
            c.id === clipId
              ? {
                  ...c,
                  startMs: newStartMs,
                  durationMs: targetEndMs - newStartMs,
                }
              : c
          ),
        };
      });
    },
    [commitProject]
  );

  const splitClipAtPlayhead = useCallback(
    (clipId: string) => {
      const playhead = currentTimeRef.current;
      const target = projectRef.current.clips.find((c) => c.id === clipId);
      if (!target) return;
      if (playhead <= target.startMs + 100 || playhead >= target.startMs + target.durationMs - 100) {
        return;
      }

      const firstDuration = playhead - target.startMs;
      const secondDuration = target.durationMs - firstDuration;
      const secondId = crypto.randomUUID();

      const firstHalf: TimelineClip = {
        ...target,
        durationMs: firstDuration,
        markers: (target.markers ?? []).filter((m) => m >= 0 && m < firstDuration),
      };
      const secondHalf: TimelineClip = {
        ...target,
        id: secondId,
        startMs: playhead,
        durationMs: secondDuration,
        sourceStartMs: target.sourceStartMs + firstDuration,
        markers: (target.markers ?? [])
          .filter((m) => m >= firstDuration && m <= target.durationMs)
          .map((m) => m - firstDuration),
      };

      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.flatMap((c) => (c.id === clipId ? [firstHalf, secondHalf] : [c])),
      }));
      setSelectedClipId(secondId);
    },
    [commitProject]
  );

  const trimClipSideAtPlayhead = useCallback(
    (clipId: string, side: "left" | "right") => {
      const playhead = currentTimeRef.current;
      const target = projectRef.current.clips.find((c) => c.id === clipId);
      if (!target) return;
      if (playhead <= target.startMs + 100 || playhead >= target.startMs + target.durationMs - 100) {
        return;
      }

      const cutDelta = playhead - target.startMs;
      const updatedClip: TimelineClip =
        side === "left"
          ? {
              ...target,
              startMs: playhead,
              durationMs: target.durationMs - cutDelta,
              sourceStartMs: target.sourceStartMs + cutDelta,
              markers: (target.markers ?? [])
                .filter((m) => m >= cutDelta && m <= target.durationMs)
                .map((m) => m - cutDelta),
            }
          : {
              ...target,
              durationMs: cutDelta,
              markers: (target.markers ?? []).filter((m) => m >= 0 && m <= cutDelta),
            };

      let nextPlayhead = playhead;
      commitProject((prev) => {
        const replaced = prev.clips.map((c) => (c.id === clipId ? updatedClip : c));
        const nextClips = compactMagneticVideoTrack(replaced, prev.tracks);
        if (side === "left") {
          const compacted = nextClips.find((c) => c.id === clipId);
          if (compacted && compacted.startMs !== playhead) {
            nextPlayhead = compacted.startMs;
          }
        }
        return { ...prev, clips: nextClips };
      });
      if (nextPlayhead !== playhead) {
        setCurrentTimeMs(nextPlayhead);
      }
    },
    [commitProject, setCurrentTimeMs]
  );

  const deleteClipLeftAtPlayhead = useCallback(
    (clipId: string) => trimClipSideAtPlayhead(clipId, "left"),
    [trimClipSideAtPlayhead]
  );

  const deleteClipRightAtPlayhead = useCallback(
    (clipId: string) => trimClipSideAtPlayhead(clipId, "right"),
    [trimClipSideAtPlayhead]
  );

  const toggleClipMarkerAtPlayhead = useCallback(
    (clipId: string) => {
      const target = projectRef.current.clips.find((c) => c.id === clipId);
      if (!target || (target.kind !== "video" && target.kind !== "audio")) return;
      const playhead = currentTimeRef.current;
      if (playhead < target.startMs || playhead > target.startMs + target.durationMs) {
        return;
      }
      const offsetMs = Math.round(playhead - target.startMs);
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (c.id !== clipId) return c;
          const existing = c.markers ?? [];
          const nearIdx = existing.findIndex((m) => Math.abs(m - offsetMs) <= 50);
          const nextMarkers =
            nearIdx >= 0
              ? existing.filter((_, i) => i !== nearIdx)
              : [...existing, offsetMs].sort((a, b) => a - b);
          return { ...c, markers: nextMarkers };
        }),
      }));
    },
    [commitProject]
  );

  const removeClipMarker = useCallback(
    (clipId: string, offsetMs: number) => {
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (c.id !== clipId) return c;
          return {
            ...c,
            markers: (c.markers ?? []).filter((m) => m !== offsetMs),
          };
        }),
      }));
    },
    [commitProject]
  );

  const deleteClip = useCallback(
    (clipId: string) => {
      commitProject((prev) => {
        const filtered = prev.clips.filter((c) => c.id !== clipId);
        const finalTracks = pruneEmptyExtraTracks(prev.tracks, filtered);
        const nextClips = compactMagneticVideoTrack(filtered, finalTracks);
        return {
          ...prev,
          tracks: finalTracks,
          clips: nextClips,
        };
      });
      setSelectedClipIds((prev) => {
        const next = prev.filter((id) => id !== clipId);
        setSelectedClipIdState((curr) => (curr === clipId ? (next[next.length - 1] ?? null) : curr));
        return next;
      });
    },
    [commitProject]
  );

  const deleteClips = useCallback(
    (clipIds: string[]) => {
      if (clipIds.length === 0) return;
      const toDelete = new Set(clipIds);
      commitProject((prev) => {
        const filtered = prev.clips.filter((c) => !toDelete.has(c.id));
        const finalTracks = pruneEmptyExtraTracks(prev.tracks, filtered);
        const nextClips = compactMagneticVideoTrack(filtered, finalTracks);
        return {
          ...prev,
          tracks: finalTracks,
          clips: nextClips,
        };
      });
      setSelectedClipIds((prev) => {
        const next = prev.filter((id) => !toDelete.has(id));
        setSelectedClipIdState((curr) =>
          curr && toDelete.has(curr) ? (next[next.length - 1] ?? null) : curr
        );
        return next;
      });
    },
    [commitProject]
  );

  const deleteAssets = useCallback(
    (assetIds: string[]) => {
      if (assetIds.length === 0) return;
      const toDelete = new Set(assetIds);
      const removedClipIds = new Set(
        projectRef.current.clips
          .filter((c) => c.assetId && toDelete.has(c.assetId))
          .map((c) => c.id)
      );
      commitProject((prev) => {
        const nextAssets = prev.assets.filter((a) => !toDelete.has(a.id));
        const filteredClips = prev.clips.filter(
          (c) => !(c.assetId && toDelete.has(c.assetId))
        );
        const finalTracks = pruneEmptyExtraTracks(prev.tracks, filteredClips);
        const nextClips = compactMagneticVideoTrack(filteredClips, finalTracks);
        return {
          ...prev,
          assets: nextAssets,
          tracks: finalTracks,
          clips: nextClips,
        };
      });
      setTimelinesState((prevList) =>
        prevList.map((tl) => {
          if (tl.id === activeTimelineIdRef.current) return tl;
          const nextAssets = tl.project.assets.filter((a) => !toDelete.has(a.id));
          const filteredClips = tl.project.clips.filter(
            (c) => !(c.assetId && toDelete.has(c.assetId))
          );
          const finalTracks = pruneEmptyExtraTracks(tl.project.tracks, filteredClips);
          const nextClips = compactMagneticVideoTrack(filteredClips, finalTracks);
          return {
            ...tl,
            project: {
              ...tl.project,
              assets: nextAssets,
              tracks: finalTracks,
              clips: nextClips,
            },
          };
        })
      );
      if (removedClipIds.size > 0) {
        setSelectedClipIds((prev) => {
          const next = prev.filter((id) => !removedClipIds.has(id));
          setSelectedClipIdState((curr) =>
            curr && removedClipIds.has(curr) ? (next[next.length - 1] ?? null) : curr
          );
          return next;
        });
      }
    },
    [commitProject]
  );

  const copyClip = useCallback((clipId: string) => {
    const target = projectRef.current.clips.find((c) => c.id === clipId);
    if (!target) return;
    setClipboardClip(structuredClone(target));
  }, []);

  const cutClip = useCallback(
    (clipId: string) => {
      copyClip(clipId);
      deleteClip(clipId);
    },
    [copyClip, deleteClip]
  );

  const pasteClip = useCallback(
    (targetStartMs?: number) => {
      if (!clipboardClip) return;
      const startMs = Math.max(0, Math.round(targetStartMs ?? currentTimeRef.current));
      const newId = crypto.randomUUID();
      commitProject((prev) => {
        const track =
          prev.tracks.find((t) => t.id === clipboardClip.trackId) ??
          prev.tracks.find((t) => t.kind === clipboardClip.kind);
        if (!track) return prev;
        const pasted: TimelineClip = {
          ...structuredClone(clipboardClip),
          id: newId,
          trackId: track.id,
          startMs,
        };
        const nextClips = compactMagneticVideoTrack([...prev.clips, pasted], prev.tracks);
        return { ...prev, clips: nextClips };
      });
      setSelectedClipId(newId);
    },
    [clipboardClip, commitProject]
  );

  const duplicateClip = useCallback(
    (clipId: string) => {
      const target = projectRef.current.clips.find((c) => c.id === clipId);
      if (!target) return;
      const newId = crypto.randomUUID();
      const playheadMs = Math.max(0, Math.round(currentTimeRef.current));
      commitProject((prev) => {
        if (target.kind === "video") {
          const anchorIdx = prev.tracks.findIndex(
            (t) => t.id === target.trackId && t.kind === "video"
          );
          let nextTracks = prev.tracks;
          let destTrackId = target.trackId;
          if (anchorIdx !== -1) {
            const sameKindCount = prev.tracks.filter((t) => t.kind === "video").length;
            const newTrack: TimelineTrack = {
              id: `track-video-${crypto.randomUUID().slice(0, 8)}`,
              name: `Video ${sameKindCount + 1}`,
              kind: "video",
              audioRole: null,
              muted: false,
              solo: false,
              volume: 100,
            };
            nextTracks = [
              ...prev.tracks.slice(0, anchorIdx),
              newTrack,
              ...prev.tracks.slice(anchorIdx),
            ];
            destTrackId = newTrack.id;
          }
          const dup: TimelineClip = {
            ...structuredClone(target),
            id: newId,
            trackId: destTrackId,
            startMs: playheadMs,
          };
          return { ...prev, tracks: nextTracks, clips: [...prev.clips, dup] };
        }

        if (target.kind === "audio") {
          const anchorIdx = prev.tracks.findIndex(
            (t) => t.id === target.trackId && t.kind === "audio"
          );
          let nextTracks = prev.tracks;
          let destTrackId = target.trackId;
          if (anchorIdx !== -1) {
            const anchor = prev.tracks[anchorIdx];
            const sameKindCount = prev.tracks.filter((t) => t.kind === "audio").length;
            const newTrack: TimelineTrack = {
              id: `track-audio-${crypto.randomUUID().slice(0, 8)}`,
              name: `Audio ${sameKindCount + 1}`,
              kind: "audio",
              audioRole: anchor.audioRole,
              muted: false,
              solo: false,
              volume: 100,
            };
            nextTracks = [
              ...prev.tracks.slice(0, anchorIdx + 1),
              newTrack,
              ...prev.tracks.slice(anchorIdx + 1),
            ];
            destTrackId = newTrack.id;
          }
          const dup: TimelineClip = {
            ...structuredClone(target),
            id: newId,
            trackId: destTrackId,
            startMs: playheadMs,
          };
          return { ...prev, tracks: nextTracks, clips: [...prev.clips, dup] };
        }

        if (target.kind === "captions") {
          const newStartMs = playheadMs;
          const newEndMs = newStartMs + target.durationMs;
          const overlapsSameTrack = prev.clips.some(
            (c) =>
              c.trackId === target.trackId &&
              newStartMs < c.startMs + c.durationMs &&
              newEndMs > c.startMs
          );
          let nextTracks = prev.tracks;
          let destTrackId = target.trackId;
          if (overlapsSameTrack) {
            const anchorIdx = prev.tracks.findIndex(
              (t) => t.id === target.trackId && t.kind === "captions"
            );
            if (anchorIdx !== -1) {
              const sameKindCount = prev.tracks.filter((t) => t.kind === "captions").length;
              const newTrack: TimelineTrack = {
                id: `track-captions-${crypto.randomUUID().slice(0, 8)}`,
                name: `Captions ${sameKindCount + 1}`,
                kind: "captions",
                audioRole: null,
                muted: false,
                solo: false,
                volume: 100,
              };
              nextTracks = [
                ...prev.tracks.slice(0, anchorIdx),
                newTrack,
                ...prev.tracks.slice(anchorIdx),
              ];
              destTrackId = newTrack.id;
            }
          }
          const dup: TimelineClip = {
            ...structuredClone(target),
            id: newId,
            trackId: destTrackId,
            startMs: newStartMs,
          };
          return { ...prev, tracks: nextTracks, clips: [...prev.clips, dup] };
        }

        if (target.kind === "effects") {
          const dup: TimelineClip = {
            ...structuredClone(target),
            id: newId,
            startMs: playheadMs,
          };
          const nextClips = resolveSameTrackNonOverlap(
            [...prev.clips, dup],
            newId,
            prev.tracks
          );
          return { ...prev, clips: nextClips };
        }

        const dup: TimelineClip = {
          ...structuredClone(target),
          id: newId,
          startMs: target.startMs + target.durationMs,
        };
        const nextClips = compactMagneticVideoTrack([...prev.clips, dup], prev.tracks);
        return { ...prev, clips: nextClips };
      });
      setSelectedClipId(newId);
    },
    [commitProject]
  );

  const replaceClipMedia = useCallback(
    async (clipId: string) => {
      try {
        if (!isTauriRuntime()) {
          setErrorBanner({
            code: "validationError",
            message: "Replacing media requires the desktop app runtime.",
            details: null,
          });
          return;
        }
        const target = projectRef.current.clips.find((c) => c.id === clipId);
        if (!target || target.kind !== "video") return;

        const selected = await openDialog({
          multiple: false,
          filters: [
            {
              name: "Video & Image Files",
              extensions: ["mp4", "mov", "mkv", "webm", "avi", "m4v", "png", "jpg", "jpeg", "webp", "gif", "bmp"],
            },
          ],
        });
        if (!selected || typeof selected !== "string") return;

        setIsImporting(true);
        const res = await commands.importMedia({ paths: [selected] });
        const asset = res.assets[0];
        if (!asset) return;

        const initialThumbs = asset.thumbnailDataUrl
          ? [asset.thumbnailDataUrl]
          : asset.kind === "image"
            ? [convertFileSrc(asset.path)]
            : [];

        commitProject((prev) => {
          const updatedClips = prev.clips.map((c) =>
            c.id === clipId
              ? {
                  ...c,
                  assetId: asset.id,
                  name: asset.name,
                  durationMs: asset.durationMs,
                  sourceStartMs: 0,
                  sourceDurationMs: asset.durationMs,
                  thumbnails: initialThumbs,
                  waveformPeaks: asset.waveformPeaks,
                }
              : c
          );
          return {
            ...prev,
            assets: [...prev.assets, asset],
            clips: compactMagneticVideoTrack(updatedClips, prev.tracks),
          };
        });

        if (asset.kind === "video") {
          const frameCount = clamp(Math.ceil(asset.durationMs / 2500), 3, 16);
          commands
            .generateTimelineThumbnails({ path: asset.path, count: frameCount, width: 140 })
            .then((thumbRes) => {
              if (thumbRes.thumbnails.length === 0) return;
              setProject((prev) => ({
                ...prev,
                clips: prev.clips.map((c) =>
                  c.id === clipId ? { ...c, thumbnails: thumbRes.thumbnails } : c
                ),
              }));
            })
            .catch(() => {});
        }
        setErrorBanner(null);
      } catch (err) {
        setErrorBanner(normalizeAppError(err));
      } finally {
        setIsImporting(false);
      }
    },
    [commitProject]
  );

  const addOverlayMedia = useCallback(
    async (targetStartMs?: number) => {
      try {
        if (!isTauriRuntime()) {
          setErrorBanner({
            code: "validationError",
            message: "Adding an overlay requires the desktop app runtime.",
            details: null,
          });
          return;
        }

        const selected = await openDialog({
          multiple: false,
          filters: [
            {
              name: "Video & Image Files",
              extensions: ["mp4", "mov", "mkv", "webm", "avi", "m4v", "png", "jpg", "jpeg", "webp", "gif", "bmp"],
            },
          ],
        });
        if (!selected || typeof selected !== "string") return;

        setIsImporting(true);
        const res = await commands.importMedia({ paths: [selected] });
        const asset = res.assets[0];
        if (!asset) return;

        const initialThumbs = asset.thumbnailDataUrl
          ? [asset.thumbnailDataUrl]
          : asset.kind === "image"
            ? [convertFileSrc(asset.path)]
            : [];

        const startMs = Math.max(0, Math.round(targetStartMs ?? currentTimeRef.current));
        const newClipId = crypto.randomUUID();

        commitProject((prev) => {
          const topVideoIdx = prev.tracks.findIndex((t) => t.kind === "video");
          const sameKindCount = prev.tracks.filter((t) => t.kind === "video").length;
          const overlayTrack: TimelineTrack = {
            id: `track-video-${crypto.randomUUID().slice(0, 8)}`,
            name: `Video ${sameKindCount + 1}`,
            kind: "video",
            audioRole: null,
            muted: false,
            solo: false,
            volume: 100,
          };
          const insertIdx = topVideoIdx === -1 ? 0 : topVideoIdx;
          const nextTracks = [
            ...prev.tracks.slice(0, insertIdx),
            overlayTrack,
            ...prev.tracks.slice(insertIdx),
          ];

          const newClip: TimelineClip = {
            id: newClipId,
            trackId: overlayTrack.id,
            assetId: asset.id,
            kind: "video",
            name: asset.name,
            startMs,
            durationMs: asset.durationMs,
            sourceStartMs: 0,
            sourceDurationMs: asset.durationMs,
            videoProps: {
              positionX: 0,
              positionY: 0,
              scale: 50,
              rotation: 0,
              opacity: 100,
              maskType: "none",
              maskFeather: 0,
              maskSize: 100,
              maskPositionX: 0,
              maskPositionY: 0,
              maskRotation: 0,
              maskInvert: false,
              brightness: 0,
              contrast: 0,
              saturation: 0,
              temperature: 0,
              blendMode: "normal",
              stabilize: false,
              reduceNoise: false,
              removeFlicker: false,
              flipHorizontal: false,
              flipVertical: false,
              reversed: false,
              cropX: 0,
              cropY: 0,
              cropW: 100,
              cropH: 100,
              blur: 0,
            },
            audioProps: null,
            captionProps: null,
            effectProps: null,
            thumbnails: initialThumbs,
            waveformPeaks: asset.waveformPeaks,
            markers: [],
          };

          return {
            ...prev,
            tracks: nextTracks,
            assets: [...prev.assets, asset],
            clips: [...prev.clips, newClip],
          };
        });

        setSelectedClipId(newClipId);

        if (asset.kind === "video") {
          const frameCount = clamp(Math.ceil(asset.durationMs / 2500), 3, 16);
          commands
            .generateTimelineThumbnails({ path: asset.path, count: frameCount, width: 140 })
            .then((thumbRes) => {
              if (thumbRes.thumbnails.length === 0) return;
              setProject((prev) => ({
                ...prev,
                clips: prev.clips.map((c) =>
                  c.id === newClipId ? { ...c, thumbnails: thumbRes.thumbnails } : c
                ),
              }));
            })
            .catch(() => {});
        }
        setErrorBanner(null);
      } catch (err) {
        setErrorBanner(normalizeAppError(err));
      } finally {
        setIsImporting(false);
      }
    },
    [commitProject]
  );

  const separateAudioFromClip = useCallback(
    async (clipId: string) => {
      try {
        const target = projectRef.current.clips.find((c) => c.id === clipId);
        if (!target || target.kind !== "video" || !target.assetId) return;
        const origAsset = projectRef.current.assets.find((a) => a.id === target.assetId);
        if (!origAsset || origAsset.kind !== "video" || !origAsset.hasAudio) return;

        let waveformPeaks = origAsset.waveformPeaks;
        if (waveformPeaks.length === 0 && isTauriRuntime()) {
          try {
            const wf = await commands.getAudioWaveform({ path: origAsset.path, bins: 360 });
            waveformPeaks = wf.peaks;
          } catch {
            // Keep empty peaks if extraction fails
          }
        }

        const mutedVideoAssetId = crypto.randomUUID();
        const audioAssetId = crypto.randomUUID();
        const audioClipId = crypto.randomUUID();

        const mutedVideoAsset: MediaAsset = {
          ...origAsset,
          id: mutedVideoAssetId,
          hasAudio: false,
        };
        const separatedAudioAsset: MediaAsset = {
          ...origAsset,
          id: audioAssetId,
          name: `${origAsset.name} (Audio)`,
          kind: "audio",
          hasAudio: true,
          waveformPeaks,
        };

        commitProject((prev) => {
          let audioTrack = prev.tracks.find((t) => t.kind === "audio");
          let nextTracks = prev.tracks;
          if (!audioTrack) {
            audioTrack = {
              id: `track-audio-${crypto.randomUUID().slice(0, 8)}`,
              name: "Audio",
              kind: "audio",
              audioRole: "primary",
              muted: false,
              solo: false,
              volume: 100,
            };
            nextTracks = [...prev.tracks, audioTrack];
          }

          const newAudioClip: TimelineClip = {
            id: audioClipId,
            trackId: audioTrack.id,
            assetId: audioAssetId,
            kind: "audio",
            name: separatedAudioAsset.name,
            startMs: target.startMs,
            durationMs: target.durationMs,
            sourceStartMs: target.sourceStartMs,
            sourceDurationMs: target.sourceDurationMs,
            videoProps: null,
            audioProps: {
              volume: 100,
              fadeInMs: 0,
              fadeOutMs: 0,
              speed: 1,
              preservePitch: false,
              voiceChanger: null,
            },
            captionProps: null,
            effectProps: null,
            thumbnails: [],
            waveformPeaks,
            markers: [],
          };

          return {
            ...prev,
            tracks: nextTracks,
            assets: [...prev.assets, mutedVideoAsset, separatedAudioAsset],
            clips: [
              ...prev.clips.map((c) =>
                c.id === clipId ? { ...c, assetId: mutedVideoAssetId } : c
              ),
              newAudioClip,
            ],
          };
        });
        setSelectedClipId(audioClipId);
        setErrorBanner(null);
      } catch (err) {
        setErrorBanner(normalizeAppError(err));
      }
    },
    [commitProject]
  );

  const reverseVideoClip = useCallback(
    async (clipId: string) => {
      let unlisten: (() => void) | null = null;
      try {
        if (!isTauriRuntime()) {
          setErrorBanner({
            code: "validationError",
            message: "Reversing video requires the desktop app runtime.",
            details: null,
          });
          return;
        }
        const target = projectRef.current.clips.find((c) => c.id === clipId);
        if (!target || target.kind !== "video" || !target.assetId) return;
        const asset = projectRef.current.assets.find((a) => a.id === target.assetId);
        if (!asset || asset.kind !== "video") return;

        const isCurrentlyReversed = Boolean(target.videoProps?.reversed);
        const cached = reversedPairCacheRef.current.get(clipId);

        // Instant revert back to original when clicking Reverse a second time
        if (isCurrentlyReversed && cached?.original) {
          const orig = cached.original;
          commitProject((prev) => ({
            ...prev,
            clips: prev.clips.map((c) =>
              c.id === clipId
                ? {
                    ...c,
                    assetId: orig.assetId,
                    sourceStartMs: orig.sourceStartMs,
                    sourceDurationMs: orig.sourceDurationMs,
                    durationMs: orig.durationMs,
                    thumbnails: orig.thumbnails,
                    videoProps: c.videoProps ? { ...c.videoProps, reversed: false } : c.videoProps,
                  }
                : c
            ),
          }));
          setErrorBanner(null);
          return;
        }

        // Instant re-apply if this exact clip range was already reversed earlier
        if (
          !isCurrentlyReversed &&
          cached?.reversed &&
          cached.original.assetId === target.assetId &&
          cached.original.sourceStartMs === target.sourceStartMs &&
          cached.original.durationMs === target.durationMs
        ) {
          const rev = cached.reversed;
          commitProject((prev) => ({
            ...prev,
            clips: prev.clips.map((c) =>
              c.id === clipId
                ? {
                    ...c,
                    assetId: rev.assetId,
                    sourceStartMs: rev.sourceStartMs,
                    sourceDurationMs: rev.sourceDurationMs,
                    durationMs: rev.durationMs,
                    thumbnails: rev.thumbnails,
                    videoProps: c.videoProps ? { ...c.videoProps, reversed: true } : c.videoProps,
                  }
                : c
            ),
          }));
          setErrorBanner(null);
          return;
        }

        const originalSnapshot = {
          assetId: target.assetId,
          sourceStartMs: target.sourceStartMs,
          sourceDurationMs: target.sourceDurationMs,
          durationMs: target.durationMs,
          thumbnails: target.thumbnails,
        };

        setReversingClipId(clipId);
        setReverseProgress({ clipId, percent: 0 });
        unlisten = await listen<{ clipId: string; percent: number }>("reverse-progress", (e) => {
          if (e.payload.clipId === clipId) {
            setReverseProgress({ clipId, percent: e.payload.percent });
          }
        });

        const reversedAsset = await commands.reverseVideoClip(
          clipId,
          asset.path,
          target.sourceStartMs,
          target.durationMs
        );
        const initialThumbs = reversedAsset.thumbnailDataUrl
          ? [reversedAsset.thumbnailDataUrl]
          : [];

        const reversedSnapshot = {
          assetId: reversedAsset.id,
          sourceStartMs: 0,
          sourceDurationMs: reversedAsset.durationMs,
          durationMs: reversedAsset.durationMs,
          thumbnails: initialThumbs,
        };

        reversedPairCacheRef.current.set(clipId, {
          original: originalSnapshot,
          reversed: reversedSnapshot,
        });

        commitProject((prev) => ({
          ...prev,
          assets: [...prev.assets, reversedAsset],
          clips: prev.clips.map((c) =>
            c.id === clipId
              ? {
                  ...c,
                  assetId: reversedAsset.id,
                  sourceStartMs: 0,
                  sourceDurationMs: reversedAsset.durationMs,
                  durationMs: reversedAsset.durationMs,
                  thumbnails: initialThumbs,
                  videoProps: c.videoProps
                    ? { ...c.videoProps, reversed: !isCurrentlyReversed }
                    : c.videoProps,
                }
              : c
          ),
        }));

        const frameCount = clamp(Math.ceil(reversedAsset.durationMs / 2500), 3, 16);
        commands
          .generateTimelineThumbnails({
            path: reversedAsset.path,
            count: frameCount,
            width: 140,
          })
          .then((res) => {
            if (res.thumbnails.length === 0) return;
            const entry = reversedPairCacheRef.current.get(clipId);
            if (entry?.reversed && entry.reversed.assetId === reversedAsset.id) {
              entry.reversed.thumbnails = res.thumbnails;
            }
            setProject((prev) => ({
              ...prev,
              clips: prev.clips.map((c) =>
                c.id === clipId ? { ...c, thumbnails: res.thumbnails } : c
              ),
            }));
          })
          .catch(() => {});
        setErrorBanner(null);
      } catch (err) {
        setErrorBanner(normalizeAppError(err));
      } finally {
        unlisten?.();
        setReversingClipId(null);
        setReverseProgress(null);
      }
    },
    [commitProject]
  );

  const canRestoreOriginalAudio = useCallback((clipId: string) => {
    const entry = isolatedStemCacheRef.current.get(clipId);
    return Boolean(entry && !entry.isRestored);
  }, []);

  const restoreOriginalAudioClip = useCallback(
    (clipId: string) => {
      const entry = isolatedStemCacheRef.current.get(clipId);
      if (!entry || entry.isRestored) return;
      const orig = entry.original;
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.id === clipId
            ? {
                ...c,
                assetId: orig.assetId,
                sourceStartMs: orig.sourceStartMs,
                sourceDurationMs: orig.sourceDurationMs,
                durationMs: orig.durationMs,
                waveformPeaks: orig.waveformPeaks,
                name: orig.name,
              }
            : c
        ),
      }));
      entry.isRestored = true;
    },
    [commitProject]
  );

  const isolateVocalFromClip = useCallback(
    async (clipId: string, mode: "keep" | "remove") => {
      if (!isTauriRuntime()) {
        setErrorBanner({
          code: "validationError",
          message: "Isolating vocals with htdemucs requires the desktop app runtime.",
          details: null,
        });
        return;
      }
      if (isolatingClipId) return;

      let unlisten: (() => void) | undefined;
      try {
        const targetTimelineId = activeTimelineIdRef.current;
        const target = projectRef.current.clips.find((c) => c.id === clipId);
        if (!target || target.kind !== "audio" || !target.assetId) return;

        let cacheEntry = isolatedStemCacheRef.current.get(clipId);
        if (
          cacheEntry?.isRestored &&
          (target.assetId !== cacheEntry.original.assetId ||
            target.sourceStartMs !== cacheEntry.original.sourceStartMs ||
            target.durationMs !== cacheEntry.original.durationMs)
        ) {
          cacheEntry = undefined;
          isolatedStemCacheRef.current.delete(clipId);
        }

        const cachedStem = cacheEntry?.[mode];
        if (
          cacheEntry &&
          cachedStem &&
          projectRef.current.assets.some((a) => a.id === cachedStem.assetId)
        ) {
          commitToTimeline(targetTimelineId, (prev) => ({
            ...prev,
            clips: prev.clips.map((c) =>
              c.id === clipId
                ? {
                    ...c,
                    assetId: cachedStem.assetId,
                    sourceStartMs: cachedStem.sourceStartMs,
                    sourceDurationMs: cachedStem.sourceDurationMs,
                    durationMs: cachedStem.durationMs,
                    waveformPeaks: cachedStem.waveformPeaks,
                    name: cachedStem.name,
                  }
                : c
            ),
          }));
          cacheEntry.isRestored = false;
          setErrorBanner(null);
          return;
        }

        const originalSnapshot = cacheEntry?.original ?? {
          assetId: target.assetId,
          sourceStartMs: target.sourceStartMs,
          sourceDurationMs: target.sourceDurationMs,
          durationMs: target.durationMs,
          waveformPeaks: target.waveformPeaks,
          name: target.name,
        };
        const asset = projectRef.current.assets.find((a) => a.id === originalSnapshot.assetId);
        if (!asset) return;

        setIsolatingClipId(clipId);
        setIsolateProgress({ clipId, percent: 0 });
        unlisten = await listen<{ clipId: string; percent: number }>(
          "isolate-vocal-progress",
          (e) => {
            if (e.payload.clipId === clipId) {
              setIsolateProgress({ clipId, percent: e.payload.percent });
            }
          }
        );

        const stemAsset = await commands.isolateVocal(
          clipId,
          asset.path,
          mode,
          originalSnapshot.sourceStartMs,
          originalSnapshot.durationMs
        );

        const stemSnapshot = {
          assetId: stemAsset.id,
          sourceStartMs: 0,
          sourceDurationMs: stemAsset.durationMs,
          durationMs: Math.min(originalSnapshot.durationMs, stemAsset.durationMs),
          waveformPeaks: stemAsset.waveformPeaks,
          name: stemAsset.name,
        };

        const nextEntry = cacheEntry ?? {
          original: originalSnapshot,
          isRestored: false,
        };
        nextEntry[mode] = stemSnapshot;
        nextEntry.isRestored = false;
        isolatedStemCacheRef.current.set(clipId, nextEntry);

        commitToTimeline(targetTimelineId, (prev) => ({
          ...prev,
          assets: [...prev.assets, stemAsset],
          clips: prev.clips.map((c) =>
            c.id === clipId
              ? {
                  ...c,
                  assetId: stemSnapshot.assetId,
                  sourceStartMs: stemSnapshot.sourceStartMs,
                  sourceDurationMs: stemSnapshot.sourceDurationMs,
                  durationMs: stemSnapshot.durationMs,
                  waveformPeaks: stemSnapshot.waveformPeaks,
                  name: stemSnapshot.name,
                }
              : c
          ),
        }));
        setErrorBanner(null);
      } catch (err) {
        setErrorBanner(normalizeAppError(err));
      } finally {
        unlisten?.();
        setIsolatingClipId(null);
        setIsolateProgress(null);
      }
    },
    [commitToTimeline, isolatingClipId]
  );

  const updateClipsProps = useCallback(
    (
      clipIds: string[],
      patch: {
        videoProps?: Partial<VideoClipProps>;
        audioProps?: Partial<AudioClipProps>;
        captionProps?: Partial<CaptionClipProps>;
        effectProps?: Partial<EffectClipProps>;
      },
      commitHistory = true
    ) => {
      if (clipIds.length === 0) return;
      const targetSet = new Set(clipIds);
      const apply = (prev: ProjectDocument): ProjectDocument => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (!targetSet.has(c.id)) return c;
          let nextDurationMs = c.durationMs;
          if (c.audioProps && patch.audioProps?.speed !== undefined) {
            const oldSpeed = Math.max(0.1, c.audioProps.speed || 1);
            const newSpeed = clamp(patch.audioProps.speed, 0.2, 4.0);
            const sourceSpanMs = c.durationMs * oldSpeed;
            nextDurationMs = Math.max(200, Math.round(sourceSpanMs / newSpeed));
          }
          return {
            ...c,
            durationMs: nextDurationMs,
            name:
              patch.captionProps?.text !== undefined
                ? patch.captionProps.text.trim() || "Caption"
                : c.name,
            videoProps:
              c.videoProps && patch.videoProps
                ? { ...c.videoProps, ...patch.videoProps }
                : c.videoProps,
            audioProps:
              c.audioProps && patch.audioProps
                ? { ...c.audioProps, ...patch.audioProps }
                : c.audioProps,
            captionProps:
              c.captionProps && patch.captionProps
                ? { ...c.captionProps, ...patch.captionProps }
                : c.captionProps,
            effectProps:
              c.effectProps && patch.effectProps
                ? { ...c.effectProps, ...patch.effectProps }
                : c.effectProps,
          };
        }),
      });

      if (commitHistory) {
        commitProject(apply);
      } else {
        updateProjectTransient(apply);
      }
    },
    [commitProject, updateProjectTransient]
  );

  const updateClipProps = useCallback(
    (
      clipId: string,
      patch: {
        videoProps?: Partial<VideoClipProps>;
        audioProps?: Partial<AudioClipProps>;
        captionProps?: Partial<CaptionClipProps>;
        effectProps?: Partial<EffectClipProps>;
      },
      commitHistory = true
    ) => {
      updateClipsProps([clipId], patch, commitHistory);
    },
    [updateClipsProps]
  );

  const updateTrack = useCallback(
    (trackId: string, patch: Partial<Pick<TimelineTrack, "muted" | "solo" | "volume">>) => {
      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)),
      }));
    },
    [commitProject]
  );


  const addVoiceProfile = useCallback(
    (
      name: string,
      voiceShortName: string,
      rate: string | null = null,
      gender: string | null = null
    ): VoiceProfile => {
      const trimmedName = name.trim() || voiceShortName;
      const created: VoiceProfile = {
        id: `vp-${crypto.randomUUID().slice(0, 8)}`,
        name: trimmedName,
        voiceShortName,
        rate,
        gender,
        isDefault: false,
      };
      setVoiceProfiles((prev) => {
        const next = [...prev, created];
        saveVoiceProfiles(next);
        return next;
      });
      return created;
    },
    []
  );

  const updateVoiceProfile = useCallback(
    (
      profileId: string,
      patch: { name?: string; voiceShortName?: string; rate?: string | null }
    ) => {
      setVoiceProfiles((prev) => {
        const next = prev.map((p) => {
          if (p.id !== profileId) return p;
          const nextName =
            patch.name !== undefined ? patch.name.trim() || p.name : p.name;
          return {
            ...p,
            name: nextName,
            voiceShortName: patch.voiceShortName ?? p.voiceShortName,
            rate: patch.rate !== undefined ? patch.rate : p.rate,
          };
        });
        saveVoiceProfiles(next);
        return next;
      });
    },
    []
  );

  const removeVoiceProfile = useCallback(
    (profileId: string) => {
      setVoiceProfiles((prev) => {
        const next = prev.filter((p) => p.id !== profileId);
        saveVoiceProfiles(next);
        return next;
      });
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.kind === "captions" && c.captionProps?.voiceProfileId === profileId
            ? {
                ...c,
                captionProps: {
                  ...c.captionProps,
                  voiceProfileId: null,
                },
              }
            : c
        ),
      }));
    },
    [commitProject]
  );


  const resetVoiceProfiles = useCallback(() => {
    setVoiceProfiles(DEFAULT_VOICE_PROFILES);
    saveVoiceProfiles(DEFAULT_VOICE_PROFILES);
  }, []);

  const addPronunciationEntry = useCallback(
    (word: string, phonetic: string, matchCase = false) => {
      const cleanWord = word.trim();
      const cleanPhonetic = phonetic.trim();
      if (!cleanWord || !cleanPhonetic) return;
      setPronunciationDict((prev) => {
        const filtered = prev.filter(
          (e) => e.word.trim().toLowerCase() !== cleanWord.toLowerCase()
        );
        const next: PronunciationEntry[] = [
          { id: crypto.randomUUID(), word: cleanWord, phonetic: cleanPhonetic, matchCase },
          ...filtered,
        ];
        savePronunciationDict(next);
        return next;
      });
    },
    []
  );

  const removePronunciationEntry = useCallback((entryId: string) => {
    setPronunciationDict((prev) => {
      const next = prev.filter((e) => e.id !== entryId);
      savePronunciationDict(next);
      return next;
    });
  }, []);

  const updatePronunciationEntry = useCallback(
    (entryId: string, word: string, phonetic: string, matchCase?: boolean) => {
      const cleanWord = word.trim();
      const cleanPhonetic = phonetic.trim();
      if (!cleanWord || !cleanPhonetic) return;
      setPronunciationDict((prev) => {
        const next = prev.map((e) =>
          e.id === entryId
            ? {
                ...e,
                word: cleanWord,
                phonetic: cleanPhonetic,
                matchCase: matchCase ?? e.matchCase,
              }
            : e
        );
        savePronunciationDict(next);
        return next;
      });
    },
    []
  );

  const importPronunciationEntries = useCallback(
    (entries: Array<{ word: string; phonetic: string; matchCase?: boolean }>): number => {
      const cleaned = entries
        .map((e) => ({
          word: e.word.trim(),
          phonetic: e.phonetic.trim(),
          matchCase: Boolean(e.matchCase),
        }))
        .filter((e) => e.word.length > 0 && e.phonetic.length > 0);
      if (cleaned.length === 0) return 0;

      const dedupedByKey = new Map<string, { word: string; phonetic: string; matchCase: boolean }>();
      for (const item of cleaned) {
        dedupedByKey.set(item.word.toLowerCase(), item);
      }

      setPronunciationDict((prev) => {
        const remaining = prev.filter((e) => !dedupedByKey.has(e.word.trim().toLowerCase()));
        const imported: PronunciationEntry[] = Array.from(dedupedByKey.values()).map((item) => ({
          id: crypto.randomUUID(),
          word: item.word,
          phonetic: item.phonetic,
          matchCase: item.matchCase,
        }));
        const next = [...imported, ...remaining];
        savePronunciationDict(next);
        return next;
      });
      return dedupedByKey.size;
    },
    []
  );

  const applyVoiceProfileToAllCaptions = useCallback(
    (profileId: string) => {
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.kind === "captions" && c.captionProps
            ? {
                ...c,
                captionProps: {
                  ...c.captionProps,
                  voiceProfileId: profileId,
                },
              }
            : c
        ),
      }));
    },
    [commitProject]
  );


  const startLibraryDrag = useCallback(
    (payload: LibraryDragPayload, startX: number, startY: number) => {
      let active = false;

      const onMove = (ev: MouseEvent) => {
        const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
        if (!active && dist > 5) {
          active = true;
        }
        if (active) {
          setLibraryDrag({
            payload,
            clientX: ev.clientX,
            clientY: ev.clientY,
          });
        }
      };

      const onUp = (ev: MouseEvent) => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        if (active) {
          setLibraryDrag(null);
          window.dispatchEvent(
            new CustomEvent("cutline-library-drop", {
              detail: {
                payload,
                clientX: ev.clientX,
                clientY: ev.clientY,
              },
            })
          );
        }
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    []
  );

  const undo = useCallback(() => {
    setPast((p) => {
      if (p.length === 0) return p;
      const previous = p[p.length - 1];
      setFuture((f) => [projectRef.current, ...f]);
      setProject(previous);
      return p.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setPast((p) => [...p, projectRef.current]);
      setProject(next);
      return f.slice(1);
    });
  }, []);

  const value: EditorContextValue = {
    project,
    themeMode,
    setThemeMode,
    uiLanguage,
    setUiLanguage,
    exportDir,
    defaultExportDir,
    setExportDir,
    resetExportDir,
    projectFilePath,
    getCurrentTimeMs,
    subscribeCurrentTime,
    isPlaying,
    selectedClipId,
    selectedClipIds,
    selectedClip,
    activeTool,
    zoomPxPerSec,
    snapEnabled,
    showCaptionsOnPreview,
    previewStageSize,
    isImporting,
    errorBanner,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    hasPlayableMedia,
    hasAnyPlayableMedia,
    timelines,
    activeTimelineId,
    createTimeline,
    switchTimeline,
    closeTimeline,
    renameTimeline,
    getTimelineProjects,
    totalDurationMs,
    voiceProfiles,
    addVoiceProfile,
    updateVoiceProfile,
    removeVoiceProfile,
    resetVoiceProfiles,
    applyVoiceProfileToAllCaptions,
    pronunciationDict,
    addPronunciationEntry,
    updatePronunciationEntry,
    removePronunciationEntry,
    importPronunciationEntries,
    setActiveTool,
    setCurrentTimeMs,
    setIsPlaying,
    togglePlayback,
    selectClip: setSelectedClipId,
    selectClips,
    toggleClipSelection,
    selectAllClips,
    setZoomPxPerSec,
    setSnapEnabled,
    setShowCaptionsOnPreview,
    setPreviewStageSize,
    dismissError,
    reportError,
    setProjectName,
    setAspectRatio,
    newProject,
    openProject,
    saveProject,
    importMediaFiles,
    addAssetToTimeline,
    addCaptionClip,
    addEffectClip,
    addFilterClip,
    hoverPreviewEffect,
    setHoverPreviewEffect,
    canvasTool,
    setCanvasTool,
    canvasZoom,
    setCanvasZoom,
    canvasPan,
    setCanvasPan,
    libraryDrag,
    startLibraryDrag,
    importCaptionFile,
    importCaptionsFromText,
    generateCaptionTts,
    ttsGenerating,
    ttsProgress,
    ttsFailedCount,
    transcriptSegments,
    transcriptLanguage,
    isTranscribing,
    transcriptProgress,
    transcribeTrack,
    updateTranscriptSegment,
    deleteTranscriptSegment,
    addTranscriptToCaptions,
    addAudioTrack,
    moveClip,
    trimClip,
    fitClipToTimeline,
    splitClipAtPlayhead,
    deleteClipLeftAtPlayhead,
    deleteClipRightAtPlayhead,
    toggleClipMarkerAtPlayhead,
    removeClipMarker,
    deleteClip,
    deleteClips,
    deleteAssets,
    hasClipboardClip: clipboardClip !== null,
    copyClip,
    cutClip,
    pasteClip,
    duplicateClip,
    replaceClipMedia,
    addOverlayMedia,
    separateAudioFromClip,
    reverseVideoClip,
    reversingClipId,
    reverseProgress,
    isolateVocalFromClip,
    restoreOriginalAudioClip,
    canRestoreOriginalAudio,
    isolatingClipId,
    isolateProgress,
    updateClipProps,
    updateClipsProps,
    updateTrack,
    undo,
    redo,
  };

  return (
    <EditorContext.Provider value={value}>
      {children}
      {libraryDrag && (
        <div
          style={{
            left: libraryDrag.clientX + 12,
            top: libraryDrag.clientY + 12,
          }}
          className="pointer-events-none fixed z-50 flex items-center gap-2 rounded-md border border-primary/70 bg-card/95 px-2.5 py-1.5 text-xs font-medium text-foreground shadow-lg backdrop-blur-sm"
        >
          <span className="size-2 rounded-full bg-primary" />
          <span className="max-w-44 truncate">
            {libraryDrag.payload.kind === "asset"
              ? libraryDrag.payload.asset.name
              : libraryDrag.payload.label}
          </span>
        </div>
      )}
    </EditorContext.Provider>
  );
}

export function useEditor(): EditorContextValue {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error("useEditor must be used within EditorProvider");
  return ctx;
}
