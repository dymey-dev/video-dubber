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
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import type { AppError } from "@/bindings/AppError";
import type { AspectRatio } from "@/bindings/AspectRatio";
import type { AudioClipProps } from "@/bindings/AudioClipProps";
import type { AudioTrackRole } from "@/bindings/AudioTrackRole";
import type { CaptionClipProps } from "@/bindings/CaptionClipProps";
import type { MediaAsset } from "@/bindings/MediaAsset";
import type { ProjectDocument } from "@/bindings/ProjectDocument";
import type { TimelineClip } from "@/bindings/TimelineClip";
import type { TimelineTrack } from "@/bindings/TimelineTrack";
import type { TrackKind } from "@/bindings/TrackKind";
import type { VideoClipProps } from "@/bindings/VideoClipProps";
import {
  commands,
  createBlankProjectFallback,
  isTauriRuntime,
  normalizeAppError,
} from "@/lib/commands";
import { createDefaultCaptionProps } from "@/lib/captionPresets";
import { clamp } from "@/lib/timecode";

export type ToolTab = "media" | "audio" | "text" | "captions" | "effects";

export type ClipLayerDropTarget =
  | { mode: "existing"; trackId: string }
  | { mode: "new-above" | "new-below"; anchorTrackId: string };

const TRACK_KIND_ORDER: Record<TrackKind, number> = {
  captions: 0,
  video: 1,
  audio: 2,
};

function normalizeTrackOrder(tracks: TimelineTrack[]): TimelineTrack[] {
  return [...tracks].sort((a, b) => TRACK_KIND_ORDER[a.kind] - TRACK_KIND_ORDER[b.kind]);
}

function pruneEmptyExtraTracks(
  tracks: TimelineTrack[],
  clips: TimelineClip[]
): TimelineTrack[] {
  const usedTrackIds = new Set(clips.map((c) => c.trackId));
  const countsByKind: Record<TrackKind, number> = { captions: 0, video: 0, audio: 0 };
  for (const t of tracks) {
    countsByKind[t.kind] += 1;
  }

  const remaining: TimelineTrack[] = [];
  const droppedByKind: Record<TrackKind, number> = { captions: 0, video: 0, audio: 0 };

  for (const t of tracks) {
    const isEmpty = !usedTrackIds.has(t.id);
    const availableOfKind = countsByKind[t.kind] - droppedByKind[t.kind];
    if (isEmpty && availableOfKind > 1) {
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

interface EditorContextValue {
  project: ProjectDocument;
  projectFilePath: string | null;
  getCurrentTimeMs: () => number;
  subscribeCurrentTime: (listener: (ms: number) => void) => () => void;
  isPlaying: boolean;
  selectedClipId: string | null;
  selectedClip: TimelineClip | null;
  activeTool: ToolTab;
  zoomPxPerSec: number;
  snapEnabled: boolean;
  isImporting: boolean;
  errorBanner: AppError | null;
  canUndo: boolean;
  canRedo: boolean;
  hasPlayableMedia: boolean;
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
  setActiveTool: (tool: ToolTab) => void;
  setCurrentTimeMs: (ms: number) => void;
  setIsPlaying: (playing: boolean) => void;
  togglePlayback: () => void;
  selectClip: (clipId: string | null) => void;
  setZoomPxPerSec: (px: number) => void;
  setSnapEnabled: (enabled: boolean) => void;
  dismissError: () => void;
  reportError: (err: unknown) => void;
  setProjectName: (name: string) => void;
  setAspectRatio: (ratio: AspectRatio) => void;
  newProject: () => Promise<void>;
  openProject: () => Promise<void>;
  saveProject: (saveAs?: boolean) => Promise<void>;
  importMediaFiles: (paths?: string[]) => Promise<void>;
  addAssetToTimeline: (asset: MediaAsset, targetTrackId?: string, startMs?: number) => void;
  addCaptionClip: (text?: string, startMs?: number, durationMs?: number) => void;
  importCaptionFile: () => Promise<void>;
  generateCaptionTts: (
    clipIds: string[],
    voiceShortName: string,
    syncSpeechAndText: boolean,
    fitToSlot?: boolean,
    onProgress?: (completed: number, total: number) => void
  ) => Promise<void>;
  ttsGenerating: boolean;
  ttsProgress: { completed: number; total: number } | null;
  addAudioTrack: (role: AudioTrackRole) => void;
  moveClip: (
    clipId: string,
    newStartMs: number,
    newTrackId?: string,
    layerTarget?: ClipLayerDropTarget,
    resolveOverlap?: boolean
  ) => void;
  trimClip: (clipId: string, edge: "left" | "right", newBoundaryMs: number) => void;
  splitClipAtPlayhead: (clipId: string) => void;
  deleteClip: (clipId: string) => void;
  updateClipProps: (
    clipId: string,
    patch: {
      videoProps?: Partial<VideoClipProps>;
      audioProps?: Partial<AudioClipProps>;
      captionProps?: Partial<CaptionClipProps>;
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

const EditorContext = createContext<EditorContextValue | null>(null);

const MAX_HISTORY = 50;

export function EditorProvider({ children }: { children: React.ReactNode }) {
  const [project, setProject] = useState<ProjectDocument>(() => createBlankProjectFallback());
  const [past, setPast] = useState<ProjectDocument[]>([]);
  const [future, setFuture] = useState<ProjectDocument[]>([]);
  const [projectFilePath, setProjectFilePath] = useState<string | null>(null);

  const [isPlaying, setIsPlayingState] = useState<boolean>(false);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<ToolTab>("media");
  const [zoomPxPerSec, setZoomPxPerSecState] = useState<number>(60);
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const [ttsGenerating, setTtsGenerating] = useState<boolean>(false);
  const [ttsProgress, setTtsProgress] = useState<{ completed: number; total: number } | null>(null);
  const [errorBanner, setErrorBanner] = useState<AppError | null>(null);
  const [voiceProfiles, setVoiceProfiles] = useState<VoiceProfile[]>(() => loadVoiceProfiles());

  const ttsGeneratingRef = useRef(false);

  const voiceProfilesRef = useRef(voiceProfiles);
  voiceProfilesRef.current = voiceProfiles;

  const projectRef = useRef(project);
  projectRef.current = project;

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
      const blank = await commands.newProject({ name: null });
      setProject(blank);
      setPast([]);
      setFuture([]);
      setSelectedClipId(null);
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
      setProject(loaded);
      setPast([]);
      setFuture([]);
      setSelectedClipId(null);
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
        const res = await commands.importMedia({ paths });
        commitProject((prev) => ({
          ...prev,
          assets: [...prev.assets, ...res.assets],
        }));
        setErrorBanner(null);
      } catch (err) {
        setErrorBanner(normalizeAppError(err));
      } finally {
        setIsImporting(false);
      }
    },
    [commitProject]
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
            ? { positionX: 0, positionY: 0, scale: 100, rotation: 0, opacity: 100 }
            : null,
        audioProps:
          targetKind === "audio"
            ? { volume: 100, fadeInMs: 0, fadeOutMs: 0, speed: 1, preservePitch: false }
            : null,
        captionProps: null,
        thumbnails:
          asset.thumbnailDataUrl
            ? [asset.thumbnailDataUrl]
            : asset.kind === "image"
              ? [isTauriRuntime() ? convertFileSrc(asset.path) : asset.path]
              : [],
        waveformPeaks: asset.waveformPeaks,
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

      // Generate real multi-frame thumbnail strip in the background for video clips
      if (asset.kind === "video" && isTauriRuntime()) {
        const frameCount = clamp(Math.ceil(asset.durationMs / 2500), 3, 16);
        commands
          .generateTimelineThumbnails({
            path: asset.path,
            count: frameCount,
            width: 140,
          })
          .then((res) => {
            if (res.thumbnails.length === 0) return;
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
    (text = "New caption", startMs?: number, durationMs = 3000) => {
      const track = projectRef.current.tracks.find((t) => t.kind === "captions");
      if (!track) return;

      const clipStart = startMs !== undefined ? Math.max(0, Math.round(startMs)) : currentTimeRef.current;
      const newClipId = crypto.randomUUID();
      const clip: TimelineClip = {
        id: newClipId,
        trackId: track.id,
        assetId: null,
        kind: "captions",
        name: text.trim() || "Caption",
        startMs: clipStart,
        durationMs: Math.max(300, Math.round(durationMs)),
        sourceStartMs: 0,
        sourceDurationMs: Math.max(300, Math.round(durationMs)),
        videoProps: null,
        audioProps: null,
        captionProps: createDefaultCaptionProps(text.trim() || "Caption"),
        thumbnails: [],
        waveformPeaks: [],
      };

      commitProject((prev) => ({
        ...prev,
        clips: [...prev.clips, clip],
      }));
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
          thumbnails: [],
          waveformPeaks: [],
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

        const allCaptionsSorted = projectRef.current.clips
          .filter((c) => c.kind === "captions")
          .sort((a, b) => a.startMs - b.startMs);

        const targets = allCaptionsSorted.filter((c) => clipIds.includes(c.id));
        if (targets.length === 0) return;

        setTtsGenerating(true);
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
          const spokenText = rawText
            .replace(/\[(male|female)\]/gi, "")
            .replace(/[\u200B-\u200D\uFEFF]/g, " ")
            .replace(/\s+/g, " ")
            .trim();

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
          updateProjectTransient((prev) => {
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
              audioProps: { volume: 100, fadeInMs: 0, fadeOutMs: 0, speed: 1, preservePitch: false },
              captionProps: null,
              thumbnails: [],
              waveformPeaks: res.asset.waveformPeaks,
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
          setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), snapshotBeforeBatch]);
          setFuture([]);
        }

        if (successCount === 0) {
          if (firstError) {
            setErrorBanner(firstError);
          }
          return;
        }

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
    [updateProjectTransient]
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
            return {
              ...c,
              startMs: clampedStart,
              durationMs: clipEnd - clampedStart,
              sourceStartMs: Math.max(0, c.sourceStartMs + delta),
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
            return {
              ...c,
              durationMs: clampedEnd - c.startMs,
            };
          }
        }),
      }));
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
      };
      const secondHalf: TimelineClip = {
        ...target,
        id: secondId,
        startMs: playhead,
        durationMs: secondDuration,
        sourceStartMs: target.sourceStartMs + firstDuration,
      };

      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.flatMap((c) => (c.id === clipId ? [firstHalf, secondHalf] : [c])),
      }));
      setSelectedClipId(secondId);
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
      setSelectedClipId((curr) => (curr === clipId ? null : curr));
    },
    [commitProject]
  );

  const updateClipProps = useCallback(
    (
      clipId: string,
      patch: {
        videoProps?: Partial<VideoClipProps>;
        audioProps?: Partial<AudioClipProps>;
        captionProps?: Partial<CaptionClipProps>;
      },
      commitHistory = true
    ) => {
      const apply = (prev: ProjectDocument): ProjectDocument => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (c.id !== clipId) return c;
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
    projectFilePath,
    getCurrentTimeMs,
    subscribeCurrentTime,
    isPlaying,
    selectedClipId,
    selectedClip,
    activeTool,
    zoomPxPerSec,
    snapEnabled,
    isImporting,
    errorBanner,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    hasPlayableMedia,
    totalDurationMs,
    voiceProfiles,
    addVoiceProfile,
    updateVoiceProfile,
    removeVoiceProfile,
    resetVoiceProfiles,
    applyVoiceProfileToAllCaptions,
    setActiveTool,
    setCurrentTimeMs,
    setIsPlaying,
    togglePlayback,
    selectClip: setSelectedClipId,
    setZoomPxPerSec,
    setSnapEnabled,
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
    importCaptionFile,
    generateCaptionTts,
    ttsGenerating,
    ttsProgress,
    addAudioTrack,
    moveClip,
    trimClip,
    splitClipAtPlayhead,
    deleteClip,
    updateClipProps,
    updateTrack,
    undo,
    redo,
  };

  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

export function useEditor(): EditorContextValue {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error("useEditor must be used within EditorProvider");
  return ctx;
}
