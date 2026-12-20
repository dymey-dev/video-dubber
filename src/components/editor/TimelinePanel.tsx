import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  ArrowLeftToLineIcon,
  ArrowRightToLineIcon,
  AudioLinesIcon,
  BookmarkIcon,
  CaptionsIcon,
  ChevronRightIcon,
  ClipboardPasteIcon,
  CopyIcon,
  CopyPlusIcon,
  CropIcon,
  FilmIcon,
  FlipHorizontal2Icon,
  LayersIcon,
  Loader2Icon,
  MagnetIcon,
  MicIcon,
  MoveHorizontalIcon,
  MusicIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  ScissorsIcon,
  SparklesIcon,
  Trash2Icon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";
import type { TimelineClip } from "@/bindings/TimelineClip";
import type { TimelineTrack } from "@/bindings/TimelineTrack";
import { CropDialog } from "@/components/editor/CropDialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isTauriRuntime } from "@/lib/commands";
import { clamp, formatTimecode, snapTimeMs } from "@/lib/timecode";
import { cn } from "@/lib/utils";
import {
  resolveSameTrackNonOverlap,
  useEditor,
  type ClipLayerDropTarget,
  type LibraryDragPayload,
} from "@/store/editorStore";

interface TimelinePanelProps {
  height: number;
  onResizeStart: (e: React.MouseEvent) => void;
}

const TRACK_HEADER_WIDTH = 200;

const WaveformBars = React.memo(function WaveformBars({
  peaks,
  widthPx,
  sourceStartMs,
  durationMs,
  sourceDurationMs,
  speed,
}: {
  peaks: number[];
  widthPx: number;
  sourceStartMs: number;
  durationMs: number;
  sourceDurationMs: number;
  speed: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || peaks.length === 0) return;
    const drawW = Math.max(8, Math.floor(widthPx - 8));
    const drawH = 26;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(drawW * dpr);
    canvas.height = Math.round(drawH * dpr);

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, drawW, drawH);

    const color = getComputedStyle(canvas).color || "#14b8a6";
    ctx.fillStyle = color;

    const totalSrcMs = Math.max(1, sourceDurationMs);
    const startRatio = clamp(sourceStartMs / totalSrcMs, 0, 0.99);
    const spanRatio = clamp((durationMs * Math.max(0.1, speed)) / totalSrcMs, 0.01, 1 - startRatio);
    const startIdx = startRatio * (peaks.length - 1);
    const endIdx = Math.min(peaks.length - 1, (startRatio + spanRatio) * (peaks.length - 1));
    const idxSpan = Math.max(0.001, endIdx - startIdx);

    const barW = 2;
    const gap = 1;
    const step = barW + gap;
    const barCount = Math.max(1, Math.floor((drawW + gap) / step));
    const midY = drawH / 2;

    for (let i = 0; i < barCount; i++) {
      const t0 = startIdx + (i / barCount) * idxSpan;
      const t1 = startIdx + ((i + 1) / barCount) * idxSpan;
      const lo = Math.floor(t0);
      const hi = Math.min(peaks.length - 1, Math.ceil(t1));

      let peak = 0;
      if (hi <= lo + 1 && idxSpan < barCount) {
        const frac = t0 - lo;
        const a = peaks[lo] ?? 0;
        const b = peaks[Math.min(peaks.length - 1, lo + 1)] ?? a;
        peak = a + (b - a) * frac;
      } else {
        for (let j = lo; j <= hi; j++) {
          const v = peaks[j] ?? 0;
          if (v > peak) peak = v;
        }
      }

      const curved = Math.pow(clamp(peak, 0, 1), 0.72);
      const barH = Math.max(2, Math.round(curved * (drawH - 2)));
      const x = i * step;
      const y = midY - barH / 2;
      const r = Math.min(1, barW / 2);

      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, r);
      ctx.fill();
    }
  }, [peaks, widthPx, sourceStartMs, durationMs, sourceDurationMs, speed]);

  if (peaks.length === 0) return null;
  return (
    <div className="pointer-events-none absolute inset-x-1 bottom-1 top-4 flex items-center overflow-hidden opacity-90">
      <canvas
        ref={canvasRef}
        style={{ width: Math.max(8, Math.floor(widthPx - 8)), height: 26 }}
        className="block text-audio-waveform"
      />
    </div>
  );
});

export function TimelinePanel({ height, onResizeStart }: TimelinePanelProps) {
  const {
    project,
    getCurrentTimeMs,
    subscribeCurrentTime,
    selectedClipId,
    selectedClipIds,
    selectedClip,
    zoomPxPerSec,
    snapEnabled,
    showCaptionsOnPreview,
    totalDurationMs,
    setCurrentTimeMs,
    selectClip,
    selectClips,
    toggleClipSelection,
    setZoomPxPerSec,
    setSnapEnabled,
    setShowCaptionsOnPreview,
    addAssetToTimeline,
    addEffectClip,
    addFilterClip,
    libraryDrag,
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
    hasClipboardClip,
    copyClip,
    cutClip,
    pasteClip,
    duplicateClip,
    replaceClipMedia,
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
    updateTrack,
    voiceProfiles,
    generateCaptionTts,
    ttsGenerating,
    ttsProgress,
    ttsFailedCount,
    timelines,
    activeTimelineId,
    createTimeline,
    switchTimeline,
    closeTimeline,
    renameTimeline,
  } = useEditor();

  const [editingTimelineId, setEditingTimelineId] = useState<string | null>(null);
  const [editingTimelineName, setEditingTimelineName] = useState("");

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const tracksContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!selectedClipId || !scrollRef.current) return;
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(selectedClipId)
        : selectedClipId.replace(/"/g, '\\"');
    const clipEl = scrollRef.current.querySelector<HTMLElement>(
      `[data-drop-clip-id="${escaped}"]`
    );
    clipEl?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selectedClipId]);
  const trackRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const timecodeRef = useRef<HTMLSpanElement | null>(null);
  const [snapGuideMs, setSnapGuideMs] = useState<number | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    clipId: string;
    x: number;
    y: number;
  } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const [dragState, setDragState] = useState<{
    clipId: string;
    origStartMs: number;
    candidateStartMs: number;
    resolvedStartMs: number;
    durationMs: number;
    deltaX: number;
    deltaY: number;
    target: ClipLayerDropTarget | null;
    previewPositions: Map<string, number>;
  } | null>(null);
  const [trimState, setTrimState] = useState<{
    clipId: string;
    startMs: number;
    durationMs: number;
  } | null>(null);
  const [canSplitSelected, setCanSplitSelected] = useState<boolean>(() => {
    const t = getCurrentTimeMs();
    return (
      selectedClip !== null &&
      t > selectedClip.startMs + 100 &&
      t < selectedClip.startMs + selectedClip.durationMs - 100
    );
  });
  const [canMarkSelected, setCanMarkSelected] = useState<boolean>(() => {
    const t = getCurrentTimeMs();
    return (
      selectedClip !== null &&
      (selectedClip.kind === "video" || selectedClip.kind === "audio") &&
      t >= selectedClip.startMs &&
      t <= selectedClip.startMs + selectedClip.durationMs
    );
  });
  const [isPlayheadOnMarker, setIsPlayheadOnMarker] = useState<boolean>(() => {
    const t = getCurrentTimeMs();
    return (
      selectedClip !== null &&
      (selectedClip.kind === "video" || selectedClip.kind === "audio") &&
      t >= selectedClip.startMs &&
      t <= selectedClip.startMs + selectedClip.durationMs &&
      (selectedClip.markers ?? []).some((m) => Math.abs(m - (t - selectedClip.startMs)) <= 50)
    );
  });

  const timelineDurationMs = Math.max(60_000, totalDurationMs + 15_000);
  const trackWidthPx = Math.ceil((timelineDurationMs / 1000) * zoomPxPerSec);

  useEffect(() => {
    const syncTimeUi = (ms: number) => {
      if (playheadRef.current) {
        const x = (ms / 1000) * zoomPxPerSec;
        const scrollLeft = scrollRef.current?.scrollLeft ?? 0;
        playheadRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
        playheadRef.current.style.opacity = x < scrollLeft ? "0" : "1";
      }
      if (timecodeRef.current) {
        timecodeRef.current.textContent = formatTimecode(ms);
      }
      const nextCanSplit =
        selectedClip !== null &&
        ms > selectedClip.startMs + 100 &&
        ms < selectedClip.startMs + selectedClip.durationMs - 100;
      setCanSplitSelected((prev) => (prev === nextCanSplit ? prev : nextCanSplit));
      const nextCanMark =
        selectedClip !== null &&
        (selectedClip.kind === "video" || selectedClip.kind === "audio") &&
        ms >= selectedClip.startMs &&
        ms <= selectedClip.startMs + selectedClip.durationMs;
      setCanMarkSelected((prev) => (prev === nextCanMark ? prev : nextCanMark));
      const nextOnMarker =
        nextCanMark &&
        selectedClip !== null &&
        (selectedClip.markers ?? []).some((m) => Math.abs(m - (ms - selectedClip.startMs)) <= 50);
      setIsPlayheadOnMarker((prev) => (prev === nextOnMarker ? prev : nextOnMarker));
    };

    syncTimeUi(getCurrentTimeMs());
    return subscribeCurrentTime(syncTimeUi);
  }, [getCurrentTimeMs, subscribeCurrentTime, zoomPxPerSec, selectedClip]);

  const tickIntervalSec = useMemo(() => {
    if (zoomPxPerSec >= 120) return 1;
    if (zoomPxPerSec >= 60) return 2;
    if (zoomPxPerSec >= 30) return 5;
    return 10;
  }, [zoomPxPerSec]);

  const ticks = useMemo(() => {
    const result: number[] = [];
    const maxSec = Math.ceil(timelineDurationMs / 1000);
    for (let s = 0; s <= maxSec; s += tickIntervalSec) {
      result.push(s);
    }
    return result;
  }, [timelineDurationMs, tickIntervalSec]);

  const getSnapPoints = (excludeClipId?: string, includePlayhead = true): number[] => {
    const points = includePlayhead ? [0, getCurrentTimeMs()] : [0];
    for (const c of project.clips) {
      if (c.id === excludeClipId) continue;
      points.push(c.startMs, c.startMs + c.durationMs);
      for (const m of c.markers ?? []) {
        points.push(c.startMs + m);
      }
    }
    return points;
  };

  const snapThresholdMs = clamp(Math.round((10 / zoomPxPerSec) * 1000), 60, 450);

  const clientXToMs = (clientX: number): number => {
    const el = scrollRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const xInTrack = clientX - rect.left + el.scrollLeft - TRACK_HEADER_WIDTH;
    return Math.max(0, Math.round((xInTrack / zoomPxPerSec) * 1000));
  };

  const handleRulerMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const playheadSnapPoints = getSnapPoints(undefined, false);
    const applyPlayheadFromClientX = (clientX: number) => {
      const rawMs = clientXToMs(clientX);
      if (snapEnabled) {
        const snapped = snapTimeMs(rawMs, playheadSnapPoints, snapThresholdMs);
        setCurrentTimeMs(snapped.snappedMs);
        setSnapGuideMs(snapped.snappedTo);
      } else {
        setCurrentTimeMs(rawMs);
        setSnapGuideMs(null);
      }
    };

    applyPlayheadFromClientX(e.clientX);
    let rafId: number | null = null;
    let latestClientX = e.clientX;

    const onMove = (ev: MouseEvent) => {
      latestClientX = ev.clientX;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        applyPlayheadFromClientX(latestClientX);
      });
    };
    const onUp = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      applyPlayheadFromClientX(latestClientX);
      setSnapGuideMs(null);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const resolveClipLayerTargetFromEntries = (
    clientY: number,
    _clip: TimelineClip,
    entries: { track: TimelineTrack; rect: DOMRect }[],
    canSpawnNewLayer: boolean
  ): ClipLayerDropTarget | null => {
    if (entries.length === 0) return null;

    const EDGE_ZONE = 10;
    const first = entries[0];
    const last = entries[entries.length - 1];

    if (clientY < first.rect.top + EDGE_ZONE) {
      if (canSpawnNewLayer) {
        return { mode: "new-above", anchorTrackId: first.track.id };
      }
      return { mode: "existing", trackId: first.track.id };
    }

    if (clientY > last.rect.bottom - EDGE_ZONE) {
      if (canSpawnNewLayer) {
        return { mode: "new-below", anchorTrackId: last.track.id };
      }
      return { mode: "existing", trackId: last.track.id };
    }

    for (const { track, rect } of entries) {
      if (clientY >= rect.top && clientY <= rect.bottom) {
        if (canSpawnNewLayer && clientY < rect.top + 8) {
          return { mode: "new-above", anchorTrackId: track.id };
        }
        if (canSpawnNewLayer && clientY > rect.bottom - 8) {
          return { mode: "new-below", anchorTrackId: track.id };
        }
        return { mode: "existing", trackId: track.id };
      }
    }

    return null;
  };

  const startMarqueeSelect = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const baseIds = e.ctrlKey || e.metaKey ? [...selectedClipIds] : [];
    let moved = false;

    const onMove = (ev: MouseEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 4) {
        moved = true;
      }
      if (!moved) return;

      const left = Math.min(startX, ev.clientX);
      const top = Math.min(startY, ev.clientY);
      const right = Math.max(startX, ev.clientX);
      const bottom = Math.max(startY, ev.clientY);
      setMarqueeRect({ left, top, width: right - left, height: bottom - top });

      const container = tracksContainerRef.current;
      if (!container) return;
      const clipEls = container.querySelectorAll<HTMLElement>("[data-drop-clip-id]");
      const hitIds: string[] = [];
      clipEls.forEach((el) => {
        const id = el.dataset.dropClipId;
        if (!id) return;
        const r = el.getBoundingClientRect();
        if (r.right >= left && r.left <= right && r.bottom >= top && r.top <= bottom) {
          hitIds.push(id);
        }
      });
      selectClips([...baseIds, ...hitIds]);
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setMarqueeRect(null);
      if (!moved && !e.ctrlKey && !e.metaKey) {
        selectClip(null);
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startClipDrag = (e: React.MouseEvent, clip: TimelineClip) => {
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey) {
      if (e.button === 0) {
        toggleClipSelection(clip.id);
      }
      return;
    }
    if (!selectedClipIds.includes(clip.id)) {
      selectClip(clip.id);
    }
    if (e.button !== 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const clipRect = e.currentTarget.getBoundingClientRect();
    const tracksTop = tracksContainerRef.current?.getBoundingClientRect().top ?? -Infinity;
    const minDeltaY = Math.min(0, tracksTop - clipRect.top);
    const origStartMs = clip.startMs;
    const origClipsSnapshot = project.clips;
    const snapPoints = getSnapPoints(clip.id);

    // Pre-cache track bounding rects once on mousedown to avoid reflows during drag
    const sameKindTracks = project.tracks.filter((t) => t.kind === clip.kind);
    const hasOtherClipsOnTrack = project.clips.some(
      (c) => c.trackId === clip.trackId && c.id !== clip.id
    );
    const canSpawnNewLayer = hasOtherClipsOnTrack || sameKindTracks.length > 1;
    const cachedEntries = sameKindTracks
      .map((t) => {
        const el = trackRowRefs.current.get(t.id);
        return el ? { track: t, rect: el.getBoundingClientRect() } : null;
      })
      .filter((entry): entry is { track: TimelineTrack; rect: DOMRect } => entry !== null);

    let latestStartMs = origStartMs;
    let latestTarget: ClipLayerDropTarget | null = { mode: "existing", trackId: clip.trackId };
    let moved = false;
    let rafId: number | null = null;
    let lastClientX = startX;
    let lastClientY = startY;

    const processDragFrame = () => {
      rafId = null;
      const rawDx = lastClientX - startX;
      const minDeltaX = -((origStartMs / 1000) * zoomPxPerSec);
      const dx = Math.max(minDeltaX, rawDx);
      const rawDy = lastClientY - startY;
      const dy = Math.max(minDeltaY, rawDy);

      const deltaMs = (dx / zoomPxPerSec) * 1000;
      let candidateStart = Math.max(0, Math.round(origStartMs + deltaMs));
      let nextSnapGuide: number | null = null;

      if (snapEnabled) {
        const startSnap = snapTimeMs(candidateStart, snapPoints, snapThresholdMs);
        const endSnap = snapTimeMs(candidateStart + clip.durationMs, snapPoints, snapThresholdMs);
        if (startSnap.snappedTo !== null) {
          candidateStart = startSnap.snappedMs;
          nextSnapGuide = startSnap.snappedTo;
        } else if (endSnap.snappedTo !== null) {
          candidateStart = Math.max(0, endSnap.snappedMs - clip.durationMs);
          nextSnapGuide = endSnap.snappedTo;
        }
      }

      latestStartMs = candidateStart;
      latestTarget = resolveClipLayerTargetFromEntries(
        lastClientY,
        clip,
        cachedEntries,
        canSpawnNewLayer
      );

      let resolvedStartMs = candidateStart;
      const previewPositions = new Map<string, number>();

      if (latestTarget?.mode === "existing") {
        const targetTrackId = latestTarget.trackId;
        const simulated = origClipsSnapshot.map((c) =>
          c.id === clip.id ? { ...c, trackId: targetTrackId, startMs: candidateStart } : c
        );
        const resolved = resolveSameTrackNonOverlap(simulated, clip.id, project.tracks);
        for (const c of resolved) {
          if (c.id === clip.id) {
            resolvedStartMs = c.startMs;
          } else if (c.trackId === targetTrackId) {
            previewPositions.set(c.id, c.startMs);
          }
        }
      }

      setSnapGuideMs(nextSnapGuide);
      setDragState({
        clipId: clip.id,
        origStartMs,
        candidateStartMs: candidateStart,
        resolvedStartMs,
        durationMs: clip.durationMs,
        deltaX: dx,
        deltaY: dy,
        target: latestTarget,
        previewPositions,
      });
    };

    const onMove = (ev: MouseEvent) => {
      lastClientX = ev.clientX;
      lastClientY = ev.clientY;
      if (!moved && Math.hypot(lastClientX - startX, lastClientY - startY) < 3) return;
      moved = true;
      if (rafId === null) {
        rafId = requestAnimationFrame(processDragFrame);
      }
    };

    const onUp = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        if (moved) processDragFrame();
      }
      if (moved) {
        moveClip(
          clip.id,
          latestStartMs,
          undefined,
          latestTarget &&
            (latestTarget.mode !== "existing" || latestTarget.trackId !== clip.trackId)
            ? latestTarget
            : undefined,
          true
        );
      }
      setSnapGuideMs(null);
      setDragState(null);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startTrimDrag = (
    e: React.MouseEvent,
    clip: TimelineClip,
    edge: "left" | "right"
  ) => {
    e.stopPropagation();
    selectClip(clip.id);
    const startX = e.clientX;
    const origBoundary = edge === "left" ? clip.startMs : clip.startMs + clip.durationMs;
    const snapPoints = getSnapPoints(clip.id);
    const minDuration = 200;
    const isExtendable =
      clip.kind === "captions" ||
      clip.kind === "effects" ||
      project.assets.find((a) => a.id === clip.assetId)?.kind === "image";

    const prevNeighborEnd =
      clip.kind === "video"
        ? project.clips
            .filter(
              (other) =>
                other.trackId === clip.trackId &&
                other.id !== clip.id &&
                other.startMs + other.durationMs <= clip.startMs
            )
            .reduce((max, other) => Math.max(max, other.startMs + other.durationMs), 0)
        : 0;

    const nextNeighborStart =
      clip.kind === "video"
        ? project.clips
            .filter(
              (other) =>
                other.trackId === clip.trackId &&
                other.id !== clip.id &&
                other.startMs >= clip.startMs + clip.durationMs
            )
            .reduce((min, other) => Math.min(min, other.startMs), Number.MAX_SAFE_INTEGER)
        : Number.MAX_SAFE_INTEGER;

    let latestCandidate = origBoundary;
    let moved = false;
    let rafId: number | null = null;
    let lastClientX = startX;

    const processTrimFrame = () => {
      rafId = null;
      const deltaMs = ((lastClientX - startX) / zoomPxPerSec) * 1000;
      let candidate = Math.max(0, Math.round(origBoundary + deltaMs));
      let nextSnapGuide: number | null = null;

      if (snapEnabled) {
        const snapped = snapTimeMs(candidate, snapPoints, snapThresholdMs);
        if (snapped.snappedTo !== null) {
          candidate = snapped.snappedMs;
          nextSnapGuide = snapped.snappedTo;
        }
      }

      latestCandidate = candidate;
      setSnapGuideMs(nextSnapGuide);

      if (edge === "left") {
        const clipEnd = clip.startMs + clip.durationMs;
        const maxStart = clipEnd - minDuration;
        const minStart = Math.max(
          prevNeighborEnd,
          isExtendable ? 0 : Math.max(0, clip.startMs - clip.sourceStartMs)
        );
        const clampedStart = clamp(candidate, minStart, maxStart);
        setTrimState({
          clipId: clip.id,
          startMs: clampedStart,
          durationMs: clipEnd - clampedStart,
        });
      } else {
        const minEnd = clip.startMs + minDuration;
        const maxEnd = Math.min(
          nextNeighborStart,
          isExtendable
            ? Number.MAX_SAFE_INTEGER
            : clip.startMs + (clip.sourceDurationMs - clip.sourceStartMs)
        );
        const clampedEnd = clamp(candidate, minEnd, maxEnd);
        setTrimState({
          clipId: clip.id,
          startMs: clip.startMs,
          durationMs: clampedEnd - clip.startMs,
        });
      }
    };

    const onMove = (ev: MouseEvent) => {
      lastClientX = ev.clientX;
      if (!moved && Math.abs(lastClientX - startX) < 2) return;
      moved = true;
      if (rafId === null) {
        rafId = requestAnimationFrame(processTrimFrame);
      }
    };

    const onUp = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        if (moved) processTrimFrame();
      }
      if (moved) {
        trimClip(clip.id, edge, latestCandidate);
      }
      setSnapGuideMs(null);
      setTrimState(null);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleTrackDrop = (e: React.DragEvent, track: TimelineTrack) => {
    e.preventDefault();
    const effectType = e.dataTransfer.getData("application/x-cutline-effect");
    if (effectType === "blur") {
      const dropMs = clientXToMs(e.clientX);
      addEffectClip("blur", 50, dropMs);
      return;
    }
    const assetId = e.dataTransfer.getData("application/x-cutline-asset");
    if (!assetId) return;
    const asset = project.assets.find((a) => a.id === assetId);
    if (!asset) return;
    if (
      ((asset.kind === "video" || asset.kind === "image") && track.kind !== "video") ||
      (asset.kind === "audio" && track.kind !== "audio")
    ) {
      return;
    }
    const dropMs = clientXToMs(e.clientX);
    addAssetToTimeline(asset, track.id, dropMs);
  };

  const handleLibraryDropRef = useRef<
    (detail: { payload: LibraryDragPayload; clientX: number; clientY: number }) => void
  >(() => {});

  handleLibraryDropRef.current = ({ payload, clientX, clientY }) => {
    const els = document.elementsFromPoint(clientX, clientY);

    if (payload.kind === "filter") {
      // Dropped directly onto a video/image clip -> apply preset to that clip
      const videoClipEl = els.find(
        (el): el is HTMLElement =>
          el instanceof HTMLElement &&
          Boolean(el.dataset.dropClipId) &&
          el.dataset.dropClipKind === "video"
      );
      if (videoClipEl?.dataset.dropClipId) {
        updateClipProps(videoClipEl.dataset.dropClipId, {
          videoProps: {
            brightness: payload.preset.brightness,
            contrast: payload.preset.contrast,
            saturation: payload.preset.saturation,
            temperature: payload.preset.temperature,
            blur: payload.preset.blur ?? 0,
          },
        });
        selectClip(videoClipEl.dataset.dropClipId);
        return;
      }

      // Dropped onto Effects track / empty track space / timeline dropzone -> add as a filter clip
      const trackEl = els.find(
        (el): el is HTMLElement => el instanceof HTMLElement && Boolean(el.dataset.dropTrackId)
      );
      const dropzoneEl = els.find(
        (el): el is HTMLElement =>
          el instanceof HTMLElement && el.dataset.timelineDropzone === "true"
      );
      const anyClipEl = els.find(
        (el): el is HTMLElement => el instanceof HTMLElement && Boolean(el.dataset.dropClipId)
      );
      if (trackEl || dropzoneEl || anyClipEl) {
        const dropMs = project.clips.length === 0 ? 0 : clientXToMs(clientX);
        addFilterClip(payload.preset, dropMs);
      }
      return;
    }

    if (payload.kind === "effect") {
      const clipEl = els.find(
        (el): el is HTMLElement =>
          el instanceof HTMLElement &&
          Boolean(el.dataset.dropClipId) &&
          el.dataset.dropClipKind === "video"
      );
      if (clipEl?.dataset.dropClipId && payload.effectType === "blur") {
        updateClipProps(clipEl.dataset.dropClipId, { videoProps: { blur: 50 } });
        selectClip(clipEl.dataset.dropClipId);
        return;
      }

      const trackEl = els.find(
        (el): el is HTMLElement => el instanceof HTMLElement && Boolean(el.dataset.dropTrackId)
      );
      if (trackEl) {
        const dropMs = clientXToMs(clientX);
        addEffectClip(payload.effectType, 50, dropMs);
        return;
      }

      const dropzoneEl = els.find(
        (el): el is HTMLElement =>
          el instanceof HTMLElement && el.dataset.timelineDropzone === "true"
      );
      if (dropzoneEl) {
        const dropMs = project.clips.length === 0 ? 0 : clientXToMs(clientX);
        addEffectClip(payload.effectType, 50, dropMs);
      }
      return;
    }

    const asset = payload.asset;
    const trackEl = els.find(
      (el): el is HTMLElement => el instanceof HTMLElement && Boolean(el.dataset.dropTrackId)
    );
    if (trackEl?.dataset.dropTrackId) {
      const trackKind = trackEl.dataset.dropTrackKind;
      const isCompatible =
        ((asset.kind === "video" || asset.kind === "image") && trackKind === "video") ||
        (asset.kind === "audio" && trackKind === "audio");
      const dropMs = clientXToMs(clientX);
      addAssetToTimeline(asset, isCompatible ? trackEl.dataset.dropTrackId : undefined, dropMs);
      return;
    }

    const dropzoneEl = els.find(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && el.dataset.timelineDropzone === "true"
    );
    if (dropzoneEl) {
      const dropMs = project.clips.length === 0 ? 0 : clientXToMs(clientX);
      addAssetToTimeline(asset, undefined, dropMs);
    }
  };

  useEffect(() => {
    const onLibraryDrop = (ev: Event) => {
      const customEv = ev as CustomEvent<{
        payload: LibraryDragPayload;
        clientX: number;
        clientY: number;
      }>;
      if (customEv.detail) {
        handleLibraryDropRef.current(customEv.detail);
      }
    };
    window.addEventListener("cutline-library-drop", onLibraryDrop);
    return () => window.removeEventListener("cutline-library-drop", onLibraryDrop);
  }, []);

  useEffect(() => {
    if (!contextMenu) return;
    const closeMenu = (ev: MouseEvent) => {
      if (contextMenuRef.current && contextMenuRef.current.contains(ev.target as Node)) {
        return;
      }
      setContextMenu(null);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("mousedown", closeMenu);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", closeMenu);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  useLayoutEffect(() => {
    if (!contextMenu || !contextMenuRef.current) return;
    const rect = contextMenuRef.current.getBoundingClientRect();
    const maxX = Math.max(8, window.innerWidth - rect.width - 8);
    const maxY = Math.max(8, window.innerHeight - rect.height - 8);
    const nextX = Math.max(8, Math.min(contextMenu.x, maxX));
    const nextY = Math.max(8, Math.min(contextMenu.y, maxY));
    if (nextX !== contextMenu.x || nextY !== contextMenu.y) {
      setContextMenu((prev) => (prev ? { ...prev, x: nextX, y: nextY } : prev));
    }
  }, [contextMenu]);

  const openClipContextMenu = (e: React.MouseEvent, clip: TimelineClip) => {
    if (
      clip.kind !== "video" &&
      clip.kind !== "audio" &&
      clip.kind !== "effects" &&
      clip.kind !== "captions"
    ) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    selectClip(clip.id);
    const clipAsset = clip.assetId ? project.assets.find((a) => a.id === clip.assetId) : undefined;
    const menuWidth = 248;
    const menuHeight =
      clip.kind === "audio"
        ? 280
        : clip.kind === "effects" || clip.kind === "captions"
          ? 240
          : clipAsset?.kind === "image"
            ? 285
            : 330;
    const x = Math.min(e.clientX, Math.max(8, window.innerWidth - menuWidth - 8));
    const y = Math.min(e.clientY, Math.max(8, window.innerHeight - menuHeight - 8));
    setContextMenu({ clipId: clip.id, x, y });
  };

  const selectedClipAsset = useMemo(() => {
    if (!selectedClip?.assetId) return null;
    return project.assets.find((a) => a.id === selectedClip.assetId) ?? null;
  }, [selectedClip, project.assets]);

  const isSelectedVideo =
    selectedClip?.kind === "video" && selectedClipAsset?.kind !== "image";
  const isSelectedImage =
    selectedClip?.kind === "video" && selectedClipAsset?.kind === "image";

  const missingAudioCaptionIds = useMemo(() => {
    const voiceoverTrack = project.tracks.find(
      (t) => t.kind === "audio" && t.audioRole === "voiceover"
    );
    const voiceoverClips = voiceoverTrack
      ? project.clips.filter((c) => c.trackId === voiceoverTrack.id && c.kind === "audio")
      : [];
    if (voiceoverClips.length === 0 && ttsFailedCount === 0) return [];
    return project.clips
      .filter((c) => {
        if (c.kind !== "captions" || c.captionProps?.isText) return false;
        const text = (c.captionProps?.text || c.name).trim();
        if (!text || !/[\p{L}\p{N}]/u.test(text)) return false;
        return !voiceoverClips.some((a) => Math.abs(a.startMs - c.startMs) <= 40);
      })
      .sort((a, b) => a.startMs - b.startMs)
      .map((c) => c.id);
  }, [project.tracks, project.clips, ttsFailedCount]);

  return (
    <section
      style={{ height }}
      aria-label="Timeline"
      className="relative flex shrink-0 flex-col border-t border-border bg-card select-none"
    >
      {/* Top resize handle */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize timeline"
        onMouseDown={onResizeStart}
        className="absolute -top-1 right-0 left-0 z-30 h-2 cursor-ns-resize hover:bg-ring/30"
      />

      {/* Timeline Tabs */}
      <div className="flex h-8 shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-muted/35 px-2">
        {timelines.map((tl) => {
          const isActive = tl.id === activeTimelineId;
          const isEditing = editingTimelineId === tl.id;
          return (
            <div
              key={tl.id}
              onClick={() => switchTimeline(tl.id)}
              onDoubleClick={() => {
                setEditingTimelineId(tl.id);
                setEditingTimelineName(tl.name);
              }}
              className={cn(
                "group flex h-6.5 max-w-44 shrink-0 items-center gap-1.5 rounded-t-md border px-2.5 text-[11px] font-medium transition-colors cursor-pointer",
                isActive
                  ? "border-border border-b-card bg-card text-foreground shadow-2xs"
                  : "border-transparent bg-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground"
              )}
            >
              <LayersIcon className="size-3 shrink-0 opacity-70" />
              {isEditing ? (
                <input
                  autoFocus
                  value={editingTimelineName}
                  onChange={(e) => setEditingTimelineName(e.target.value)}
                  onBlur={() => {
                    renameTimeline(tl.id, editingTimelineName);
                    setEditingTimelineId(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      renameTimeline(tl.id, editingTimelineName);
                      setEditingTimelineId(null);
                    } else if (e.key === "Escape") {
                      setEditingTimelineId(null);
                    }
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-24 bg-transparent text-[11px] outline-none"
                />
              ) : (
                <span className="truncate">{tl.name}</span>
              )}
              {timelines.length > 1 && (
                <button
                  type="button"
                  aria-label={`Close ${tl.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTimeline(tl.id);
                  }}
                  className="ml-0.5 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100 cursor-pointer"
                >
                  <XIcon className="size-3" />
                </button>
              )}
            </div>
          );
        })}

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="New timeline"
              onClick={createTimeline}
              className="size-6 shrink-0"
            >
              <PlusIcon className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>New timeline</TooltipContent>
        </Tooltip>
      </div>

      {/* Timeline toolbar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
        <div className="flex items-center gap-1.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Split clip at playhead"
                disabled={!canSplitSelected}
                onClick={() => selectedClip && splitClipAtPlayhead(selectedClip.id)}
              >
                <ScissorsIcon className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Split at playhead (Ctrl+B)</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Delete left of playhead"
                disabled={!canSplitSelected}
                onClick={() => selectedClip && deleteClipLeftAtPlayhead(selectedClip.id)}
              >
                <ArrowLeftToLineIcon className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Delete left (Q)</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Delete right of playhead"
                disabled={!canSplitSelected}
                onClick={() => selectedClip && deleteClipRightAtPlayhead(selectedClip.id)}
              >
                <ArrowRightToLineIcon className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Delete right (W)</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Delete selected clip"
                disabled={selectedClipIds.length === 0 && !selectedClip}
                className="text-destructive hover:text-destructive"
                onClick={() =>
                  selectedClipIds.length > 1
                    ? deleteClips(selectedClipIds)
                    : selectedClip && deleteClip(selectedClip.id)
                }
              >
                <Trash2Icon className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Delete clip</TooltipContent>
          </Tooltip>

          {selectedClip && (selectedClip.kind === "video" || selectedClip.kind === "audio") && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant={isPlayheadOnMarker ? "secondary" : "ghost"}
                  size="icon-sm"
                  aria-label={isPlayheadOnMarker ? "Remove marker" : "Add marker"}
                  disabled={!canMarkSelected}
                  onClick={() => toggleClipMarkerAtPlayhead(selectedClip.id)}
                >
                  <BookmarkIcon
                    className={cn(
                      "size-3.5",
                      isPlayheadOnMarker && "fill-amber-400 text-amber-400"
                    )}
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {isPlayheadOnMarker ? "Remove marker (M)" : "Add marker (M)"}
              </TooltipContent>
            </Tooltip>
          )}

          {(isSelectedVideo || isSelectedImage) && selectedClip && (
            <>
              <div className="mx-1 h-4 w-px bg-border" />

              {isSelectedVideo && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant={selectedClip.videoProps?.reversed ? "secondary" : "ghost"}
                      size="icon-sm"
                      aria-label="Reverse video"
                      disabled={reversingClipId === selectedClip.id}
                      onClick={() => void reverseVideoClip(selectedClip.id)}
                    >
                      {reversingClipId === selectedClip.id ? (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      ) : (
                        <RotateCcwIcon className="size-3.5" />
                      )}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Reverse</TooltipContent>
                </Tooltip>
              )}

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Crop clip"
                    onClick={() => setCropOpen(true)}
                  >
                    <CropIcon className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Crop</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant={selectedClip.videoProps?.flipHorizontal ? "secondary" : "ghost"}
                    size="icon-sm"
                    aria-label="Flip horizontal"
                    onClick={() =>
                      updateClipProps(selectedClip.id, {
                        videoProps: {
                          flipHorizontal: !selectedClip.videoProps?.flipHorizontal,
                        },
                      })
                    }
                  >
                    <FlipHorizontal2Icon className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Flip horizontal</TooltipContent>
              </Tooltip>

              {isSelectedImage && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Fit to timeline"
                      onClick={() => fitClipToTimeline(selectedClip.id)}
                    >
                      <MoveHorizontalIcon className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Fit to timeline</TooltipContent>
                </Tooltip>
              )}
            </>
          )}

          {selectedClip?.kind === "effects" && (
            <>
              <div className="mx-1 h-4 w-px bg-border" />

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Fit to timeline"
                    onClick={() => fitClipToTimeline(selectedClip.id)}
                  >
                    <MoveHorizontalIcon className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Fit to timeline</TooltipContent>
              </Tooltip>
            </>
          )}

          {selectedClip?.kind === "captions" && !selectedClip.captionProps?.isText && (
            <>
              <div className="mx-1 h-4 w-px bg-border" />

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant={showCaptionsOnPreview ? "secondary" : "ghost"}
                    size="icon-sm"
                    aria-label={
                      showCaptionsOnPreview
                        ? "Hide captions on preview"
                        : "Show captions on preview"
                    }
                    aria-pressed={showCaptionsOnPreview}
                    onClick={() => setShowCaptionsOnPreview(!showCaptionsOnPreview)}
                  >
                    <CaptionsIcon
                      className={cn("size-3.5", !showCaptionsOnPreview && "opacity-45")}
                    />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {showCaptionsOnPreview
                    ? "Hide captions on preview"
                    : "Show captions on preview"}
                </TooltipContent>
              </Tooltip>

              <div className="mx-1 h-4 w-px bg-border" />

              <DropdownMenu>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Generate speech"
                        disabled={ttsGenerating}
                      >
                        {ttsGenerating ? (
                          <Loader2Icon className="size-3.5 animate-spin" />
                        ) : (
                          <AudioLinesIcon className="size-3.5" />
                        )}
                      </Button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent>
                    {ttsGenerating
                      ? ttsProgress && ttsProgress.total > 1
                        ? `Generating speech (${ttsProgress.completed}/${ttsProgress.total})`
                        : "Generating speech..."
                      : "Generate speech"}
                  </TooltipContent>
                </Tooltip>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem
                    onClick={() => {
                      const activeProfile =
                        voiceProfiles.find(
                          (p) => p.id === selectedClip.captionProps?.voiceProfileId
                        ) ?? voiceProfiles[0];
                      const voice = activeProfile?.voiceShortName ?? "km-KH-PisethNeural";
                      void generateCaptionTts([selectedClip.id], voice, false, true);
                    }}
                  >
                    <AudioLinesIcon />
                    Generate current
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      const activeProfile =
                        voiceProfiles.find(
                          (p) => p.id === selectedClip.captionProps?.voiceProfileId
                        ) ?? voiceProfiles[0];
                      const voice = activeProfile?.voiceShortName ?? "km-KH-PisethNeural";
                      const targetIds = project.clips
                        .filter((c) => c.kind === "captions" && !c.captionProps?.isText)
                        .sort((a, b) => a.startMs - b.startMs)
                        .map((c) => c.id);
                      if (targetIds.length === 0) return;
                      void generateCaptionTts(targetIds, voice, false, true);
                    }}
                  >
                    <LayersIcon />
                    Generate all
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={missingAudioCaptionIds.length === 0}
                    onClick={() => {
                      if (missingAudioCaptionIds.length === 0) return;
                      const activeProfile =
                        voiceProfiles.find(
                          (p) => p.id === selectedClip.captionProps?.voiceProfileId
                        ) ?? voiceProfiles[0];
                      const voice = activeProfile?.voiceShortName ?? "km-KH-PisethNeural";
                      void generateCaptionTts(missingAudioCaptionIds, voice, false, true);
                    }}
                  >
                    <RefreshCwIcon />
                    Regenerate missing
                    {missingAudioCaptionIds.length > 0 ? ` (${missingAudioCaptionIds.length})` : ""}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              {missingAudioCaptionIds.length > 0 && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Regenerate ${missingAudioCaptionIds.length} missing caption audio(s)`}
                      className="text-amber-600 hover:bg-amber-500/10 hover:text-amber-600 dark:text-amber-400"
                      disabled={ttsGenerating}
                      onClick={() => {
                        const activeProfile =
                          voiceProfiles.find(
                            (p) => p.id === selectedClip.captionProps?.voiceProfileId
                          ) ?? voiceProfiles[0];
                        const voice = activeProfile?.voiceShortName ?? "km-KH-PisethNeural";
                        void generateCaptionTts(missingAudioCaptionIds, voice, false, true);
                      }}
                    >
                      <RefreshCwIcon className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    Regenerate {missingAudioCaptionIds.length} missing audio(s)
                  </TooltipContent>
                </Tooltip>
              )}
            </>
          )}

          {selectedClip?.kind === "audio" && (
            <>
              <div className="mx-1 h-4 w-px bg-border" />

              <DropdownMenu>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Isolate vocal"
                        disabled={Boolean(isolatingClipId)}
                      >
                        {isolatingClipId === selectedClip.id ? (
                          <Loader2Icon className="size-3.5 animate-spin" />
                        ) : (
                          <MicIcon className="size-3.5" />
                        )}
                      </Button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent>
                    {isolatingClipId === selectedClip.id
                      ? `Isolating ${Math.round(isolateProgress?.percent ?? 0)}%`
                      : "Isolate vocal"}
                  </TooltipContent>
                </Tooltip>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem
                    onClick={() => void isolateVocalFromClip(selectedClip.id, "keep")}
                  >
                    <MicIcon />
                    Keep vocal
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => void isolateVocalFromClip(selectedClip.id, "remove")}
                  >
                    <MusicIcon />
                    Remove vocal
                  </DropdownMenuItem>
                  {canRestoreOriginalAudio(selectedClip.id) && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onClick={() => restoreOriginalAudioClip(selectedClip.id)}
                      >
                        <RotateCcwIcon />
                        Restore original audio
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>

        {/* Right: Snap & Zoom */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            <MagnetIcon
              className={cn("size-3.5", snapEnabled ? "text-primary" : "text-muted-foreground")}
            />
            <span className="text-xs text-muted-foreground">Snap</span>
            <Switch
              aria-label="Toggle edge snapping"
              checked={snapEnabled}
              onCheckedChange={setSnapEnabled}
            />
          </div>

          <div className="flex items-center gap-1.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Zoom out"
                  disabled={project.clips.length === 0 || zoomPxPerSec <= 15}
                  onClick={() => setZoomPxPerSec(zoomPxPerSec - 15)}
                >
                  <ZoomOutIcon className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Zoom out</TooltipContent>
            </Tooltip>

            <div className="w-24">
              <Slider
                aria-label="Timeline zoom"
                min={0}
                max={225}
                step={5}
                disabled={project.clips.length === 0}
                value={[project.clips.length === 0 ? 0 : Math.max(0, zoomPxPerSec - 15)]}
                onValueChange={([v]) => {
                  if (project.clips.length > 0) setZoomPxPerSec(v + 15);
                }}
              />
            </div>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Zoom in"
                  disabled={project.clips.length === 0 || zoomPxPerSec >= 240}
                  onClick={() => setZoomPxPerSec(zoomPxPerSec + 15)}
                >
                  <ZoomInIcon className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Zoom in</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>

      {/* Scrollable Tracks & Ruler */}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          if (!playheadRef.current) return;
          const x = (getCurrentTimeMs() / 1000) * zoomPxPerSec;
          playheadRef.current.style.opacity = x < e.currentTarget.scrollLeft ? "0" : "1";
        }}
        className="relative flex-1 overflow-auto bg-background/60"
      >
        <div
          style={{ width: TRACK_HEADER_WIDTH + trackWidthPx }}
          onMouseDown={(e) => {
            if (e.target !== e.currentTarget || e.button !== 0) return;
            const scrollLeftEdge = scrollRef.current?.getBoundingClientRect().left ?? 0;
            if (e.clientX > scrollLeftEdge + TRACK_HEADER_WIDTH) {
              startMarqueeSelect(e);
            }
          }}
          className="relative min-h-full"
        >
          {/* Ruler row */}
          <div className="flex h-7">
            <div
              style={{ width: TRACK_HEADER_WIDTH }}
              className="sticky top-0 left-0 z-40 flex h-7 shrink-0 items-center border-r border-b border-border bg-card px-3"
            >
              <span ref={timecodeRef} className="tabular-timecode text-xs font-medium text-muted-foreground">
                {formatTimecode(getCurrentTimeMs())}
              </span>
            </div>
            <div
              onMouseDown={handleRulerMouseDown}
              style={{ width: trackWidthPx }}
              className="sticky top-0 z-10 h-7 cursor-pointer border-b border-border bg-card"
            >
              {ticks.map((sec) => (
                <div
                  key={sec}
                  style={{ left: sec * zoomPxPerSec }}
                  className="absolute top-0 bottom-0 flex flex-col justify-between border-l border-border/80 pl-1"
                >
                  <span className="tabular-timecode text-[10px] text-muted-foreground">
                    {formatTimecode(sec * 1000)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Tracks or Empty Dropzone */}
          {project.clips.length === 0 ? (
            <div
              data-timeline-dropzone="true"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const effectType = e.dataTransfer.getData("application/x-cutline-effect");
                if (effectType === "blur") {
                  addEffectClip("blur", 50, 0);
                  return;
                }
                const assetId = e.dataTransfer.getData("application/x-cutline-asset");
                if (!assetId) return;
                const asset = project.assets.find((a) => a.id === assetId);
                if (!asset) return;
                addAssetToTimeline(asset, undefined, 0);
              }}
              className="flex min-h-32 items-center justify-center px-6 py-8"
            >
              <div
                style={{ marginLeft: TRACK_HEADER_WIDTH }}
                className={cn(
                  "flex h-12 w-full max-w-3xl items-center justify-center gap-2 rounded-lg border border-border/70 bg-muted/45 text-xs font-medium text-muted-foreground transition-colors",
                  libraryDrag && "border-primary/70 bg-primary/10 text-foreground"
                )}
              >
                <FilmIcon className="size-4 shrink-0" />
                <span>Drag and drop media here</span>
              </div>
            </div>
          ) : (
            <div
              ref={tracksContainerRef}
              data-timeline-dropzone="true"
              className="relative flex flex-col"
            >
              {project.tracks
                .filter((track) => project.clips.some((c) => c.trackId === track.id))
                .map((track) => {
              const trackClips = project.clips.filter((c) => c.trackId === track.id);
              const isAudio = track.kind === "audio";
              const canMute = track.kind === "audio" || track.kind === "video";
              const isDropExisting =
                dragState?.target?.mode === "existing" && dragState.target.trackId === track.id;
              const isInsertAbove =
                dragState?.target?.mode === "new-above" &&
                dragState.target.anchorTrackId === track.id;
              const isInsertBelow =
                dragState?.target?.mode === "new-below" &&
                dragState.target.anchorTrackId === track.id;
              const ghostLeftPx = dragState
                ? (dragState.resolvedStartMs / 1000) * zoomPxPerSec
                : 0;
              const ghostWidthPx = dragState
                ? Math.max(24, (dragState.durationMs / 1000) * zoomPxPerSec)
                : 0;

              return (
                <div
                  key={track.id}
                  data-drop-track-id={track.id}
                  data-drop-track-kind={track.kind}
                  ref={(el) => {
                    if (el) trackRowRefs.current.set(track.id, el);
                    else trackRowRefs.current.delete(track.id);
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => handleTrackDrop(e, track)}
                  className={cn(
                    "relative flex min-h-14 border-b border-border bg-background/30 transition-colors",
                    isDropExisting && "bg-sky-500/5"
                  )}
                >
                  {isInsertAbove && (
                    <div className="pointer-events-none absolute top-0 right-0 left-0 z-30 h-0.5 bg-sky-400">
                      <span className="absolute -top-2.5 left-2 rounded bg-sky-500 px-1.5 py-0.5 text-[9px] font-semibold text-white shadow">
                        New layer
                      </span>
                      <div
                        style={{ left: TRACK_HEADER_WIDTH + ghostLeftPx, width: ghostWidthPx }}
                        className="absolute -top-2 h-4 rounded-sm border-2 border-dashed border-sky-400 bg-sky-400/25"
                      />
                    </div>
                  )}
                  {isInsertBelow && (
                    <div className="pointer-events-none absolute right-0 bottom-0 left-0 z-30 h-0.5 bg-sky-400">
                      <span className="absolute -bottom-2.5 left-2 rounded bg-sky-500 px-1.5 py-0.5 text-[9px] font-semibold text-white shadow">
                        New layer
                      </span>
                      <div
                        style={{ left: TRACK_HEADER_WIDTH + ghostLeftPx, width: ghostWidthPx }}
                        className="absolute -bottom-2 h-4 rounded-sm border-2 border-dashed border-sky-400 bg-sky-400/25"
                      />
                    </div>
                  )}
                  {/* Sticky Track Header */}
                  <div
                    style={{ width: TRACK_HEADER_WIDTH }}
                    className="sticky left-0 z-30 flex shrink-0 flex-col justify-center gap-1 border-r border-border bg-card px-2.5 py-1.5"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {track.kind === "captions" && (
                          <CaptionsIcon className="size-3.5 shrink-0 text-caption-text" />
                        )}
                        {track.kind === "effects" && (
                          <SparklesIcon className="size-3.5 shrink-0 text-primary" />
                        )}
                        {track.kind === "video" && (
                          <FilmIcon className="size-3.5 shrink-0 text-primary" />
                        )}
                        {track.kind === "audio" && (
                          <MusicIcon className="size-3.5 shrink-0 text-audio-waveform" />
                        )}
                        <span className="truncate text-xs font-medium text-foreground">
                          {track.name}
                        </span>
                      </div>

                      {canMute && (
                        <div className="flex items-center gap-0.5">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                aria-label={track.muted ? `Unmute ${track.name}` : `Mute ${track.name}`}
                                aria-pressed={track.muted}
                                onClick={() => updateTrack(track.id, { muted: !track.muted })}
                                className={cn(
                                  "flex size-5 items-center justify-center rounded text-[10px] font-semibold transition-colors cursor-pointer",
                                  track.muted
                                    ? "bg-destructive text-destructive-foreground"
                                    : "bg-muted text-muted-foreground hover:text-foreground"
                                )}
                              >
                                {track.muted ? (
                                  <VolumeXIcon className="size-3" />
                                ) : (
                                  <Volume2Icon className="size-3" />
                                )}
                              </button>
                            </TooltipTrigger>
                            <TooltipContent>
                              {track.muted ? "Unmute track" : "Mute track"}
                            </TooltipContent>
                          </Tooltip>

                          {isAudio && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  type="button"
                                  aria-label={`Solo ${track.name}`}
                                  aria-pressed={track.solo}
                                  onClick={() => updateTrack(track.id, { solo: !track.solo })}
                                  className={cn(
                                    "flex size-5 items-center justify-center rounded text-[10px] font-semibold transition-colors cursor-pointer",
                                    track.solo
                                      ? "bg-primary text-primary-foreground"
                                      : "bg-muted text-muted-foreground hover:text-foreground"
                                  )}
                                >
                                  S
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>Solo track</TooltipContent>
                            </Tooltip>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Track Lane */}
                  <div
                    style={{ width: trackWidthPx }}
                    onMouseDown={(e) => {
                      if (e.target === e.currentTarget) {
                        startMarqueeSelect(e);
                      }
                    }}
                    className="relative flex-1 py-1.5"
                  >
                    {isDropExisting && dragState && (
                      <div
                        style={{ left: ghostLeftPx, width: ghostWidthPx }}
                        className="pointer-events-none absolute top-1.5 bottom-1.5 z-20 rounded-sm border-2 border-dashed border-sky-400 bg-sky-400/20"
                      />
                    )}
                    {trackClips.map((clip) => {
                      const isDraggingThis = dragState?.clipId === clip.id;
                      const isTrimmingThis = trimState?.clipId === clip.id;
                      const displayStartMs = isTrimmingThis
                        ? trimState.startMs
                        : !isDraggingThis
                          ? dragState?.previewPositions.get(clip.id) ?? clip.startMs
                          : clip.startMs;
                      const displayDurationMs = isTrimmingThis
                        ? trimState.durationMs
                        : clip.durationMs;
                      const leftPx = (displayStartMs / 1000) * zoomPxPerSec;
                      const widthPx = Math.max(24, (displayDurationMs / 1000) * zoomPxPerSec);
                      const isSelected =
                        selectedClipIds.includes(clip.id) || clip.id === selectedClipId;
                      const clipAsset = clip.assetId
                        ? project.assets.find((a) => a.id === clip.assetId)
                        : undefined;
                      const isImageClip = clipAsset?.kind === "image";
                      const imageThumbSrc = isImageClip
                        ? clip.thumbnails[0] ??
                          clipAsset.thumbnailDataUrl ??
                          (isTauriRuntime() ? convertFileSrc(clipAsset.path) : clipAsset.path)
                        : null;
                      const videoPosterSrc =
                        !isImageClip && clip.thumbnails.length <= 1
                          ? clip.thumbnails[0] ?? clipAsset?.thumbnailDataUrl ?? null
                          : null;
                      const clipThumbs =
                        isImageClip && imageThumbSrc
                          ? Array.from(
                              { length: Math.max(1, Math.ceil(widthPx / 56)) },
                              () => imageThumbSrc
                            )
                          : videoPosterSrc
                            ? Array.from(
                                { length: Math.max(1, Math.ceil(widthPx / 56)) },
                                () => videoPosterSrc
                              )
                            : clip.thumbnails;

                      return (
                        <div
                          key={clip.id}
                          data-drop-clip-id={clip.id}
                          data-drop-clip-kind={clip.kind}
                          style={{
                            left: leftPx,
                            width: widthPx,
                            transform: isDraggingThis
                              ? `translate3d(${dragState.deltaX}px, ${dragState.deltaY}px, 0)`
                              : undefined,
                          }}
                          onMouseDown={(e) => startClipDrag(e, clip)}
                          onContextMenu={(e) => openClipContextMenu(e, clip)}
                          onDragOver={(e) => {
                            if (
                              clip.kind === "video" &&
                              e.dataTransfer.types.includes("application/x-cutline-effect")
                            ) {
                              e.preventDefault();
                            }
                          }}
                          onDrop={(e) => {
                            const effectType = e.dataTransfer.getData("application/x-cutline-effect");
                            if (effectType === "blur" && clip.kind === "video") {
                              e.preventDefault();
                              e.stopPropagation();
                              updateClipProps(clip.id, { videoProps: { blur: 50 } });
                              selectClip(clip.id);
                            }
                          }}
                          className={cn(
                            "group absolute top-1.5 bottom-1.5 flex items-center overflow-hidden rounded-sm border text-xs transition-shadow cursor-grab active:cursor-grabbing",
                            dragState && !isDraggingThis && "transition-[left] duration-75",
                            clip.kind === "captions" &&
                              "border-amber-400/70 bg-caption-clip text-caption-text",
                            clip.kind === "effects" &&
                              "border-primary/60 bg-primary/15 text-foreground",
                            clip.kind === "video" &&
                              "border-blue-300 bg-video-clip text-foreground",
                            clip.kind === "audio" &&
                              "border-teal-300 bg-audio-clip text-foreground",
                            isSelected && "ring-2 ring-ring z-10",
                            isDraggingThis && "z-40 opacity-95 shadow-xl ring-2 ring-sky-400"
                          )}
                        >
                          {/* Video / Image thumbnail strip */}
                          {clip.kind === "video" && clipThumbs.length > 0 && (
                            <div className="pointer-events-none absolute inset-0 flex overflow-hidden opacity-90">
                              {clipThumbs.map((src, i) => (
                                <img
                                  key={i}
                                  src={src}
                                  alt=""
                                  className="h-full min-w-0 flex-1 object-cover border-r border-border/30 last:border-r-0"
                                  draggable={false}
                                />
                              ))}
                            </div>
                          )}

                          {/* Audio waveform */}
                          {clip.kind === "audio" && (
                            <WaveformBars
                              peaks={clip.waveformPeaks}
                              widthPx={widthPx}
                              sourceStartMs={clip.sourceStartMs}
                              durationMs={displayDurationMs}
                              sourceDurationMs={clip.sourceDurationMs}
                              speed={clip.audioProps?.speed ?? 1}
                            />
                          )}

                          {/* Clip markers (Video, Image, Audio) */}
                          {(clip.kind === "video" || clip.kind === "audio") &&
                            (clip.markers ?? []).map((offsetMs) => {
                              const markerLeftPx = (offsetMs / 1000) * zoomPxPerSec;
                              if (markerLeftPx < 0 || markerLeftPx > widthPx) return null;
                              return (
                                <button
                                  key={offsetMs}
                                  type="button"
                                  title={`Marker ${formatTimecode(clip.startMs + offsetMs)} (Click to jump, Right-click to remove)`}
                                  style={{ left: markerLeftPx }}
                                  onMouseDown={(e) => e.stopPropagation()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setCurrentTimeMs(clip.startMs + offsetMs);
                                  }}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    removeClipMarker(clip.id, offsetMs);
                                  }}
                                  className="group/marker absolute top-0 bottom-0 z-20 -translate-x-1/2 px-1 cursor-pointer"
                                >
                                  <span className="block h-full w-px bg-amber-400/80 mx-auto" />
                                  <span className="absolute top-0.5 left-1/2 -translate-x-1/2 size-2 rotate-45 rounded-[1px] border border-amber-950/70 bg-amber-400 shadow-xs transition-transform group-hover/marker:scale-125" />
                                </button>
                              );
                            })}

                          {/* Clip label */}
                          <span
                            className={cn(
                              "relative z-10 flex items-center gap-1 truncate px-2 text-[11px] font-medium",
                              clip.kind === "video" &&
                                "rounded-sm bg-card/85 px-1.5 py-0.5 ml-1 text-foreground"
                            )}
                          >
                            {clip.kind === "effects" && (
                              <SparklesIcon className="size-3 shrink-0 text-primary" />
                            )}
                            {clip.kind === "captions"
                              ? clip.captionProps?.text || clip.name
                              : clip.kind === "effects"
                                ? `${clip.name} (${Math.round(clip.effectProps?.blur ?? 50)}%)`
                                : clip.name}
                          </span>
                          {clip.kind === "video" && (clip.videoProps?.blur ?? 0) > 0 && (
                            <span className="relative z-10 ml-1 shrink-0 rounded-sm bg-primary/90 px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground">
                              Blur {Math.round(clip.videoProps?.blur ?? 0)}%
                            </span>
                          )}

                          {/* Reverse progress overlay on clip */}
                          {reverseProgress?.clipId === clip.id && (
                            <div className="pointer-events-none absolute inset-0 z-15 flex flex-col justify-between bg-background/75 backdrop-blur-[1px]">
                              <div className="flex flex-1 items-center justify-center gap-1.5 px-2 text-[11px] font-semibold text-foreground">
                                <Loader2Icon className="size-3 shrink-0 animate-spin text-primary" />
                                <span className="truncate tabular-timecode">
                                  Reversing {Math.round(reverseProgress.percent)}%
                                </span>
                              </div>
                              <div className="h-1 w-full bg-muted">
                                <div
                                  style={{ width: `${Math.round(reverseProgress.percent)}%` }}
                                  className="h-full bg-primary transition-[width] duration-150"
                                />
                              </div>
                            </div>
                          )}

                          {/* Left trim handle */}
                          <div
                            onMouseDown={(e) => startTrimDrag(e, clip, "left")}
                            className="absolute top-0 bottom-0 left-0 z-20 w-1.5 cursor-ew-resize bg-transparent hover:bg-ring/60"
                          />

                          {/* Right trim handle */}
                          <div
                            onMouseDown={(e) => startTrimDrag(e, clip, "right")}
                            className="absolute top-0 right-0 bottom-0 z-20 w-1.5 cursor-ew-resize bg-transparent hover:bg-ring/60"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            </div>
          )}

          {/* Snap guide line */}
          {snapGuideMs !== null && (
            <div
              style={{ left: TRACK_HEADER_WIDTH + (snapGuideMs / 1000) * zoomPxPerSec }}
              className="pointer-events-none absolute top-0 bottom-0 z-[25] w-px bg-amber-500"
            />
          )}

          {/* Playhead line & handle */}
          {project.clips.length > 0 && (
            <div
              ref={playheadRef}
              style={{
                left: TRACK_HEADER_WIDTH,
                transform: `translate3d(${(getCurrentTimeMs() / 1000) * zoomPxPerSec}px, 0, 0)`,
              }}
              className="pointer-events-none absolute top-0 bottom-0 z-[25] w-[1.5px] bg-foreground will-change-transform"
            >
              <div className="absolute top-0 -left-[3px] h-3 w-[7.5px] rounded-[2px] border-[1.5px] border-foreground bg-card shadow-xs" />
            </div>
          )}
        </div>
      </div>

      {/* Custom Clip Context Menu (Video, Image, Audio, Effects, Captions) */}
      {contextMenu &&
        createPortal(
          (() => {
          const ctxClip = project.clips.find((c) => c.id === contextMenu.clipId);
          if (
            !ctxClip ||
            (ctxClip.kind !== "video" &&
              ctxClip.kind !== "audio" &&
              ctxClip.kind !== "effects" &&
              ctxClip.kind !== "captions")
          ) {
            return null;
          }
          const ctxAsset = ctxClip.assetId
            ? project.assets.find((a) => a.id === ctxClip.assetId)
            : undefined;
          const nowMs = getCurrentTimeMs();
          const canSplitCtx =
            nowMs > ctxClip.startMs + 100 && nowMs < ctxClip.startMs + ctxClip.durationMs - 100;
          const canSeparateAudio = Boolean(ctxAsset && ctxAsset.kind === "video" && ctxAsset.hasAudio);

          const KeyCap = ({ children }: { children: React.ReactNode }) => (
            <span className="rounded border border-border/80 bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              {children}
            </span>
          );

          return (
            <div
              ref={contextMenuRef}
              role="menu"
              style={{ left: contextMenu.x, top: contextMenu.y }}
              className="fixed z-50 w-62 rounded-xl border border-border bg-card p-1.5 text-foreground shadow-xl"
            >
              <button
                type="button"
                role="menuitem"
                disabled={!canSplitCtx}
                onClick={() => {
                  splitClipAtPlayhead(ctxClip.id);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-40 cursor-pointer disabled:cursor-default"
              >
                <span className="flex items-center gap-2.5">
                  <ScissorsIcon className="size-3.5" />
                  <span>Split</span>
                </span>
                <span className="flex items-center gap-1">
                  <KeyCap>Ctrl</KeyCap>
                  <KeyCap>B</KeyCap>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={!canSplitCtx}
                onClick={() => {
                  deleteClipLeftAtPlayhead(ctxClip.id);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-40 cursor-pointer disabled:cursor-default"
              >
                <span className="flex items-center gap-2.5">
                  <ArrowLeftToLineIcon className="size-3.5" />
                  <span>Delete left</span>
                </span>
                <KeyCap>Q</KeyCap>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={!canSplitCtx}
                onClick={() => {
                  deleteClipRightAtPlayhead(ctxClip.id);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-40 cursor-pointer disabled:cursor-default"
              >
                <span className="flex items-center gap-2.5">
                  <ArrowRightToLineIcon className="size-3.5" />
                  <span>Delete right</span>
                </span>
                <KeyCap>W</KeyCap>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  copyClip(ctxClip.id);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <CopyIcon className="size-3.5" />
                  <span>Copy</span>
                </span>
                <span className="flex items-center gap-1">
                  <KeyCap>Ctrl</KeyCap>
                  <KeyCap>C</KeyCap>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  cutClip(ctxClip.id);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <ScissorsIcon className="size-3.5" />
                  <span>Cut</span>
                </span>
                <span className="flex items-center gap-1">
                  <KeyCap>Ctrl</KeyCap>
                  <KeyCap>X</KeyCap>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={!hasClipboardClip}
                onClick={() => {
                  pasteClip(ctxClip.startMs + ctxClip.durationMs);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-40 cursor-pointer disabled:cursor-default"
              >
                <span className="flex items-center gap-2.5">
                  <ClipboardPasteIcon className="size-3.5" />
                  <span>Paste</span>
                </span>
                <span className="flex items-center gap-1">
                  <KeyCap>Ctrl</KeyCap>
                  <KeyCap>V</KeyCap>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  duplicateClip(ctxClip.id);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <CopyPlusIcon className="size-3.5" />
                  <span>Duplicate</span>
                </span>
                <span className="flex items-center gap-1">
                  <KeyCap>Ctrl</KeyCap>
                  <KeyCap>D</KeyCap>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  deleteClip(ctxClip.id);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10 cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <Trash2Icon className="size-3.5" />
                  <span>Delete</span>
                </span>
                <KeyCap>Backspace</KeyCap>
              </button>

              {ctxClip.kind === "video" && (
                <>
                  <div className="my-1 h-px bg-border" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setContextMenu(null);
                      void replaceClipMedia(ctxClip.id);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <RefreshCwIcon className="size-3.5" />
                      <span>Replace</span>
                    </span>
                  </button>
                </>
              )}

              {ctxClip.kind === "audio" && (
                <>
                  <div className="my-1 h-px bg-border" />

                  <div className="group/isolate relative">
                    <button
                      type="button"
                      role="menuitem"
                      disabled={Boolean(isolatingClipId)}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-40 cursor-pointer disabled:cursor-default"
                    >
                      <span className="flex items-center gap-2.5">
                        <MicIcon className="size-3.5" />
                        <span>
                          {isolatingClipId === ctxClip.id
                            ? `Isolating ${Math.round(isolateProgress?.percent ?? 0)}%`
                            : "Isolate vocal"}
                        </span>
                      </span>
                      <ChevronRightIcon className="size-3.5 text-muted-foreground" />
                    </button>
                    <div
                      className={`invisible absolute bottom-0 z-50 w-44 rounded-xl border border-border bg-card p-1.5 text-foreground opacity-0 shadow-xl transition-all group-hover/isolate:visible group-hover/isolate:opacity-100 ${
                        typeof window !== "undefined" &&
                        contextMenu.x + 248 + 184 > window.innerWidth - 8
                          ? "right-full mr-1"
                          : "left-full ml-1"
                      }`}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        disabled={Boolean(isolatingClipId)}
                        onClick={() => {
                          setContextMenu(null);
                          void isolateVocalFromClip(ctxClip.id, "keep");
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors hover:bg-muted cursor-pointer"
                      >
                        <MicIcon className="size-3.5" />
                        <span>Keep vocal</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={Boolean(isolatingClipId)}
                        onClick={() => {
                          setContextMenu(null);
                          void isolateVocalFromClip(ctxClip.id, "remove");
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors hover:bg-muted cursor-pointer"
                      >
                        <MusicIcon className="size-3.5" />
                        <span>Remove vocal</span>
                      </button>
                      {canRestoreOriginalAudio(ctxClip.id) && (
                        <>
                          <div className="my-1 h-px bg-border" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setContextMenu(null);
                              restoreOriginalAudioClip(ctxClip.id);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors hover:bg-muted cursor-pointer"
                          >
                            <RotateCcwIcon className="size-3.5" />
                            <span>Restore original</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </>
              )}

              {ctxClip.kind === "video" && ctxAsset?.kind !== "image" && (
                <>
                  <div className="my-1 h-px bg-border" />

                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canSeparateAudio}
                    onClick={() => {
                      setContextMenu(null);
                      void separateAudioFromClip(ctxClip.id);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-40 cursor-pointer disabled:cursor-default"
                  >
                    <span className="flex items-center gap-2.5">
                      <AudioLinesIcon className="size-3.5" />
                      <span>Separate audio</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <KeyCap>Ctrl</KeyCap>
                      <KeyCap>Shift</KeyCap>
                      <KeyCap>S</KeyCap>
                    </span>
                  </button>
                </>
              )}
            </div>
          );
        })(),
          document.body,
        )}
      <CropDialog
        open={cropOpen}
        onOpenChange={setCropOpen}
        clip={selectedClip}
        asset={selectedClipAsset}
      />
      {marqueeRect && (
        <div
          style={{
            left: marqueeRect.left,
            top: marqueeRect.top,
            width: marqueeRect.width,
            height: marqueeRect.height,
          }}
          className="pointer-events-none fixed z-50 rounded-sm border border-primary bg-primary/15"
        />
      )}
    </section>
  );
}
