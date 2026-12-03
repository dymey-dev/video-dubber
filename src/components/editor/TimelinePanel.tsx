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
import { formatTimecode, snapTimeMs } from "@/lib/timecode";
import { cn } from "@/lib/utils";
import { useEditor } from "@/store/editorStore";

interface TimelinePanelProps {
  height: number;
  onResizeStart: (e: React.MouseEvent) => void;
}

const TRACK_HEADER_WIDTH = 200;

function WaveformBars({ peaks }: { peaks: number[] }) {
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
}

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
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const timecodeRef = useRef<HTMLSpanElement | null>(null);
  const [snapGuideMs, setSnapGuideMs] = useState<number | null>(null);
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
        playheadRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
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

  const snapThresholdMs = Math.round((10 / zoomPxPerSec) * 1000);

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

    const onMove = (ev: MouseEvent) => {
      setCurrentTimeMs(clientXToMs(ev.clientX));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startClipDrag = (e: React.MouseEvent, clip: TimelineClip) => {
    e.stopPropagation();
    selectClip(clip.id);
    const startX = e.clientX;
    const origStartMs = clip.startMs;
    const snapPoints = getSnapPoints(clip.id);

    const onMove = (ev: MouseEvent) => {
      const deltaMs = ((ev.clientX - startX) / zoomPxPerSec) * 1000;
      let candidateStart = Math.max(0, Math.round(origStartMs + deltaMs));

      if (snapEnabled) {
        const startSnap = snapTimeMs(candidateStart, snapPoints, snapThresholdMs);
        const endSnap = snapTimeMs(candidateStart + clip.durationMs, snapPoints, snapThresholdMs);
        if (startSnap.snappedTo !== null) {
          candidateStart = startSnap.snappedMs;
          setSnapGuideMs(startSnap.snappedTo);
        } else if (endSnap.snappedTo !== null) {
          candidateStart = Math.max(0, endSnap.snappedMs - clip.durationMs);
          setSnapGuideMs(endSnap.snappedTo);
        } else {
          setSnapGuideMs(null);
        }
      }

      moveClip(clip.id, candidateStart);
    };

    const onUp = () => {
      setSnapGuideMs(null);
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

    const onMove = (ev: MouseEvent) => {
      const deltaMs = ((ev.clientX - startX) / zoomPxPerSec) * 1000;
      let candidate = Math.max(0, Math.round(origBoundary + deltaMs));
      if (snapEnabled) {
        const snapped = snapTimeMs(candidate, snapPoints, snapThresholdMs);
        if (snapped.snappedTo !== null) {
          candidate = snapped.snappedMs;
          setSnapGuideMs(snapped.snappedTo);
        } else {
          setSnapGuideMs(null);
        }
      }
      trimClip(clip.id, edge, candidate);
    };

    const onUp = () => {
      setSnapGuideMs(null);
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
                min={15}
                max={240}
                step={5}
                value={[zoomPxPerSec]}
                onValueChange={([v]) => setZoomPxPerSec(v)}
              />
            </div>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Zoom in"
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
      <div ref={scrollRef} className="relative flex-1 overflow-auto bg-background/60">
        <div style={{ width: TRACK_HEADER_WIDTH + trackWidthPx }} className="relative min-h-full">
          {/* Ruler row */}
          <div className="sticky top-0 z-20 flex h-7 border-b border-border bg-card">
            <div
              style={{ width: TRACK_HEADER_WIDTH }}
              className="sticky left-0 z-30 flex shrink-0 items-center border-r border-border bg-card px-3"
            >
              <span ref={timecodeRef} className="tabular-timecode text-xs font-medium text-muted-foreground">
                {formatTimecode(getCurrentTimeMs())}
              </span>
            </div>
            <div
              onMouseDown={handleRulerMouseDown}
              style={{ width: trackWidthPx }}
              className="relative h-full cursor-pointer bg-muted/40"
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

          {/* Tracks */}
          <div className="relative flex flex-col">
            {project.tracks.map((track) => {
              const trackClips = project.clips.filter((c) => c.trackId === track.id);
              const isAudio = track.kind === "audio";

              return (
                <div
                  key={track.id}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => handleTrackDrop(e, track)}
                  className="flex min-h-14 border-b border-border bg-background/30"
                >
                  {/* Sticky Track Header */}
                  <div
                    style={{ width: TRACK_HEADER_WIDTH }}
                    className="sticky left-0 z-20 flex shrink-0 flex-col justify-center gap-1 border-r border-border bg-card px-2.5 py-1.5"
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

                      {isAudio && (
                        <div className="flex items-center gap-0.5">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                aria-label={`Mute ${track.name}`}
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
                                  "M"
                                )}
                              </button>
                            </TooltipTrigger>
                            <TooltipContent>Mute track</TooltipContent>
                          </Tooltip>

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
                    {trackClips.map((clip) => {
                      const leftPx = (clip.startMs / 1000) * zoomPxPerSec;
                      const widthPx = Math.max(24, (clip.durationMs / 1000) * zoomPxPerSec);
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
                          style={{ left: leftPx, width: widthPx }}
                          onMouseDown={(e) => startClipDrag(e, clip)}
                          className={cn(
                            "group absolute top-1.5 bottom-1.5 flex items-center overflow-hidden rounded-sm border text-xs transition-shadow cursor-grab active:cursor-grabbing",
                            clip.kind === "captions" &&
                              "border-amber-400/70 bg-caption-clip text-caption-text",
                            clip.kind === "video" &&
                              "border-blue-300 bg-video-clip text-foreground",
                            clip.kind === "audio" &&
                              "border-teal-300 bg-audio-clip text-foreground",
                            isSelected && "ring-2 ring-ring z-10"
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

          {/* Snap guide line */}
          {snapGuideMs !== null && (
            <div
              style={{ left: TRACK_HEADER_WIDTH + (snapGuideMs / 1000) * zoomPxPerSec }}
              className="pointer-events-none absolute top-0 bottom-0 z-30 w-px bg-amber-500"
            />
          )}

          {/* Playhead line & handle */}
          <div
            ref={playheadRef}
            style={{
              left: TRACK_HEADER_WIDTH,
              transform: `translate3d(${(getCurrentTimeMs() / 1000) * zoomPxPerSec}px, 0, 0)`,
            }}
            className="pointer-events-none absolute top-0 bottom-0 z-30 w-[1.5px] bg-primary will-change-transform"
          >
            <div className="absolute top-0 -left-[5px] size-2.5 rotate-45 rounded-[1px] bg-primary" />
          </div>
        </div>
      </div>
    </section>
  );
}
