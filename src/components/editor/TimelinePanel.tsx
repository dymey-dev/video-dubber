import React, { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  CaptionsIcon,
  FilmIcon,
  MagnetIcon,
  MusicIcon,
  PlusIcon,
  ScissorsIcon,
  Trash2Icon,
  Volume2Icon,
  VolumeXIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";
import type { TimelineClip } from "@/bindings/TimelineClip";
import type { TimelineTrack } from "@/bindings/TimelineTrack";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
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
} from "@/store/editorStore";

interface TimelinePanelProps {
  height: number;
  onResizeStart: (e: React.MouseEvent) => void;
}

const TRACK_HEADER_WIDTH = 200;

const WaveformBars = React.memo(function WaveformBars({ peaks }: { peaks: number[] }) {
  if (peaks.length === 0) return null;
  return (
    <div className="pointer-events-none absolute inset-x-1 bottom-1 top-4 flex items-center gap-[1px] overflow-hidden opacity-85">
      {peaks.map((peak, idx) => (
        <div
          key={idx}
          style={{ height: `${Math.max(12, Math.round(peak * 100))}%` }}
          className="min-w-[1px] flex-1 rounded-full bg-audio-waveform"
        />
      ))}
    </div>
  );
});

export function TimelinePanel({ height, onResizeStart }: TimelinePanelProps) {
  const {
    project,
    getCurrentTimeMs,
    subscribeCurrentTime,
    selectedClipId,
    selectedClip,
    zoomPxPerSec,
    snapEnabled,
    totalDurationMs,
    setCurrentTimeMs,
    selectClip,
    setZoomPxPerSec,
    setSnapEnabled,
    addAssetToTimeline,
    addAudioTrack,
    moveClip,
    trimClip,
    splitClipAtPlayhead,
    deleteClip,
    updateTrack,
  } = useEditor();

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const tracksContainerRef = useRef<HTMLDivElement | null>(null);
  const trackRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const timecodeRef = useRef<HTMLSpanElement | null>(null);
  const [snapGuideMs, setSnapGuideMs] = useState<number | null>(null);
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

  const getSnapPoints = (excludeClipId?: string): number[] => {
    const points = [0, getCurrentTimeMs()];
    for (const c of project.clips) {
      if (c.id === excludeClipId) continue;
      points.push(c.startMs, c.startMs + c.durationMs);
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
    setCurrentTimeMs(clientXToMs(e.clientX));
    let rafId: number | null = null;
    let latestClientX = e.clientX;

    const onMove = (ev: MouseEvent) => {
      latestClientX = ev.clientX;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        setCurrentTimeMs(clientXToMs(latestClientX));
      });
    };
    const onUp = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      setCurrentTimeMs(clientXToMs(latestClientX));
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const resolveClipLayerTargetFromEntries = (
    clientY: number,
    clip: TimelineClip,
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

  const startClipDrag = (e: React.MouseEvent, clip: TimelineClip) => {
    e.stopPropagation();
    selectClip(clip.id);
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
            <TooltipContent>Split at playhead</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Delete selected clip"
                disabled={!selectedClip}
                className="text-destructive hover:text-destructive"
                onClick={() => selectedClip && deleteClip(selectedClip.id)}
              >
                <Trash2Icon className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Delete clip</TooltipContent>
          </Tooltip>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs">
                <PlusIcon className="size-3" />
                Audio Track
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => addAudioTrack("voiceover")}>
                  Voiceover Track
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => addAudioTrack("music")}>
                  Music Track
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => addAudioTrack("sfx")}>
                  Sound Effects (SFX) Track
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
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
                min={project.clips.length === 0 ? 0 : 15}
                max={240}
                step={5}
                disabled={project.clips.length === 0}
                value={[project.clips.length === 0 ? 0 : zoomPxPerSec]}
                onValueChange={([v]) => {
                  if (project.clips.length > 0) setZoomPxPerSec(v);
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
        <div style={{ width: TRACK_HEADER_WIDTH + trackWidthPx }} className="relative min-h-full">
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
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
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
                className="flex h-12 w-full max-w-3xl items-center justify-center gap-2 rounded-lg border border-border/70 bg-muted/45 text-xs font-medium text-muted-foreground"
              >
                <FilmIcon className="size-4 shrink-0" />
                <span>Drag and drop media here</span>
              </div>
            </div>
          ) : (
            <div ref={tracksContainerRef} className="relative flex flex-col">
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

                    {isAudio && (
                      <div className="flex items-center gap-1.5">
                        <Volume2Icon className="size-3 shrink-0 text-muted-foreground" />
                        <Slider
                          aria-label={`${track.name} volume`}
                          min={0}
                          max={200}
                          step={1}
                          value={[track.volume]}
                          onValueChange={([v]) => updateTrack(track.id, { volume: v })}
                        />
                      </div>
                    )}
                  </div>

                  {/* Track Lane */}
                  <div
                    style={{ width: trackWidthPx }}
                    onClick={(e) => {
                      if (e.target === e.currentTarget) {
                        selectClip(null);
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
                      const isSelected = clip.id === selectedClipId;
                      const clipAsset = clip.assetId
                        ? project.assets.find((a) => a.id === clip.assetId)
                        : undefined;
                      const isImageClip = clipAsset?.kind === "image";
                      const imageThumbSrc = isImageClip
                        ? clip.thumbnails[0] ??
                          clipAsset.thumbnailDataUrl ??
                          (isTauriRuntime() ? convertFileSrc(clipAsset.path) : clipAsset.path)
                        : null;
                      const clipThumbs =
                        isImageClip && imageThumbSrc
                          ? Array.from(
                              { length: Math.max(1, Math.ceil(widthPx / 56)) },
                              () => imageThumbSrc
                            )
                          : clip.thumbnails;

                      return (
                        <div
                          key={clip.id}
                          style={{
                            left: leftPx,
                            width: widthPx,
                            transform: isDraggingThis
                              ? `translate3d(${dragState.deltaX}px, ${dragState.deltaY}px, 0)`
                              : undefined,
                          }}
                          onMouseDown={(e) => startClipDrag(e, clip)}
                          className={cn(
                            "group absolute top-1.5 bottom-1.5 flex items-center overflow-hidden rounded-sm border text-xs transition-shadow cursor-grab active:cursor-grabbing",
                            dragState && !isDraggingThis && "transition-[left] duration-75",
                            clip.kind === "captions" &&
                              "border-amber-400/70 bg-caption-clip text-caption-text",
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
                            <WaveformBars peaks={clip.waveformPeaks} />
                          )}

                          {/* Clip label */}
                          <span
                            className={cn(
                              "relative z-10 truncate px-2 text-[11px] font-medium",
                              clip.kind === "video" &&
                                "rounded-sm bg-card/85 px-1.5 py-0.5 ml-1 text-foreground"
                            )}
                          >
                            {clip.kind === "captions"
                              ? clip.captionProps?.text || clip.name
                              : clip.name}
                          </span>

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
    </section>
  );
}
