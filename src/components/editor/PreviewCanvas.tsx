import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  ScissorsIcon,
  SkipBackIcon,
  Trash2Icon,
} from "lucide-react";
import type { AspectRatio } from "@/bindings/AspectRatio";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { hexToRgba } from "@/lib/captionPresets";
import { isTauriRuntime } from "@/lib/commands";
import { clamp, formatTimecode } from "@/lib/timecode";
import { cn } from "@/lib/utils";
import { useEditor } from "@/store/editorStore";

const ASPECT_RATIOS: { value: AspectRatio; label: string; ratio: number }[] = [
  { value: "9:16", label: "9:16", ratio: 9 / 16 },
  { value: "16:9", label: "16:9", ratio: 16 / 9 },
  { value: "1:1", label: "1:1", ratio: 1 },
  { value: "4:3", label: "4:3", ratio: 4 / 3 },
];

export function PreviewCanvas() {
  const {
    project,
    currentTimeMs,
    isPlaying,
    selectedClipId,
    hasPlayableMedia,
    totalDurationMs,
    setAspectRatio,
    setCurrentTimeMs,
    togglePlayback,
    selectClip,
    splitClipAtPlayhead,
    deleteClip,
    updateClipProps,
  } = useEditor();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 220,
    height: 391,
  });

  const targetRatio = useMemo(() => {
    return ASPECT_RATIOS.find((r) => r.value === project.aspectRatio)?.ratio ?? 9 / 16;
  }, [project.aspectRatio]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const computeSize = () => {
      const padX = 32;
      const padY = 24;
      const availW = Math.max(120, el.clientWidth - padX);
      const availH = Math.max(120, el.clientHeight - padY);

      let width = availW;
      let height = width / targetRatio;
      if (height > availH) {
        height = availH;
        width = height * targetRatio;
      }
      setStageSize({ width: Math.floor(width), height: Math.floor(height) });
    };

    computeSize();
    const observer = new ResizeObserver(computeSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [targetRatio]);

  const activeVideoClip = useMemo(() => {
    return (
      project.clips.find(
        (c) =>
          c.kind === "video" &&
          currentTimeMs >= c.startMs &&
          currentTimeMs < c.startMs + c.durationMs
      ) ?? null
    );
  }, [project.clips, currentTimeMs]);

  const activeVideoAsset = useMemo(() => {
    if (!activeVideoClip?.assetId) return null;
    return project.assets.find((a) => a.id === activeVideoClip.assetId) ?? null;
  }, [activeVideoClip, project.assets]);

  const activeCaptionClip = useMemo(() => {
    return (
      project.clips.find(
        (c) =>
          c.kind === "captions" &&
          currentTimeMs >= c.startMs &&
          currentTimeMs < c.startMs + c.durationMs
      ) ?? null
    );
  }, [project.clips, currentTimeMs]);

  const videoTrack = useMemo(
    () => project.tracks.find((t) => t.kind === "video") ?? null,
    [project.tracks]
  );
  const anyTrackSolo = useMemo(() => project.tracks.some((t) => t.solo), [project.tracks]);

  const videoSrc = useMemo(() => {
    if (!activeVideoAsset) return "";
    return isTauriRuntime() ? convertFileSrc(activeVideoAsset.path) : activeVideoAsset.path;
  }, [activeVideoAsset]);

  // Keep <video> synchronized with shared project clock
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !activeVideoClip || !videoSrc || activeVideoAsset?.kind === "image") return;

    const elapsedMs = currentTimeMs - activeVideoClip.startMs;
    const desiredSec = (activeVideoClip.sourceStartMs + elapsedMs) / 1000;

    if (Math.abs(vid.currentTime - desiredSec) > 0.14) {
      vid.currentTime = desiredSec;
    }

    const trackAudible = videoTrack
      ? anyTrackSolo
        ? videoTrack.solo && !videoTrack.muted
        : !videoTrack.muted
      : true;
    vid.muted = !trackAudible;
    vid.volume = clamp((videoTrack?.volume ?? 100) / 100, 0, 1);

    if (isPlaying) {
      if (vid.paused) {
        vid.play().catch(() => {});
      }
    } else if (!vid.paused) {
      vid.pause();
    }
  }, [activeVideoClip, activeVideoAsset?.kind, videoSrc, currentTimeMs, isPlaying, videoTrack, anyTrackSolo]);

  const selectedVisualClip =
    (activeVideoClip && activeVideoClip.id === selectedClipId && activeVideoClip) ||
    (activeCaptionClip && activeCaptionClip.id === selectedClipId && activeCaptionClip) ||
    null;

  const vp = activeVideoClip?.videoProps;
  const cp = activeCaptionClip?.captionProps;

  return (
    <section
      aria-label="Preview"
      className="flex min-w-0 flex-1 flex-col bg-preview-canvas select-none"
    >
      {/* Top strip: Aspect ratio selector */}
      <div className="flex h-10 shrink-0 items-center justify-between px-4">
        <span className="text-xs font-medium text-muted-foreground">Preview</span>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Ratio</span>
          <Select
            value={project.aspectRatio}
            onValueChange={(val) => setAspectRatio(val as AspectRatio)}
          >
            <SelectTrigger aria-label="Aspect ratio" className="h-7 w-22 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {ASPECT_RATIOS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Center canvas */}
      <div
        ref={containerRef}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            selectClip(null);
          }
        }}
      >
        <div className="relative flex flex-col items-center">
          {/* Compact toolbar for selected visual clip */}
          {selectedVisualClip && (
            <div className="absolute -top-9 z-20 flex items-center gap-1 rounded-md border border-border bg-popover px-1.5 py-1 shadow-md">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Split clip at playhead"
                    onClick={() => splitClipAtPlayhead(selectedVisualClip.id)}
                  >
                    <ScissorsIcon className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Split at playhead</TooltipContent>
              </Tooltip>

              {selectedVisualClip.kind === "video" && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Reset video transform"
                      onClick={() =>
                        updateClipProps(selectedVisualClip.id, {
                          videoProps: {
                            positionX: 0,
                            positionY: 0,
                            scale: 100,
                            rotation: 0,
                            opacity: 100,
                          },
                        })
                      }
                    >
                      <RotateCcwIcon className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Reset transform</TooltipContent>
                </Tooltip>
              )}

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Delete selected clip"
                    className="text-destructive hover:text-destructive"
                    onClick={() => deleteClip(selectedVisualClip.id)}
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Delete clip</TooltipContent>
              </Tooltip>
            </div>
          )}

          {/* Aspect-ratio locked frame */}
          <div
            style={{ width: stageSize.width, height: stageSize.height }}
            className={cn(
              "relative flex items-center justify-center overflow-hidden rounded-sm border border-border bg-card transition-shadow",
              selectedVisualClip && "ring-2 ring-ring"
            )}
          >
            {activeVideoClip && videoSrc ? (
              activeVideoAsset?.kind === "image" ? (
                <img
                  src={videoSrc}
                  alt={activeVideoAsset.name}
                  draggable={false}
                  onClick={(e) => {
                    e.stopPropagation();
                    selectClip(activeVideoClip.id);
                  }}
                  style={{
                    opacity: clamp((vp?.opacity ?? 100) / 100, 0, 1),
                    transform: `translate(${vp?.positionX ?? 0}px, ${vp?.positionY ?? 0}px) scale(${
                      (vp?.scale ?? 100) / 100
                    }) rotate(${vp?.rotation ?? 0}deg)`,
                  }}
                  className="size-full object-contain cursor-pointer"
                />
              ) : (
                <video
                  ref={videoRef}
                  src={videoSrc}
                  playsInline
                  preload="auto"
                  onClick={(e) => {
                    e.stopPropagation();
                    selectClip(activeVideoClip.id);
                  }}
                  style={{
                    opacity: clamp((vp?.opacity ?? 100) / 100, 0, 1),
                    transform: `translate(${vp?.positionX ?? 0}px, ${vp?.positionY ?? 0}px) scale(${
                      (vp?.scale ?? 100) / 100
                    }) rotate(${vp?.rotation ?? 0}deg)`,
                  }}
                  className="size-full object-contain cursor-pointer"
                />
              )
            ) : (
              <div className="flex flex-col items-center justify-center gap-1 px-4 text-center">
                <span className="text-xs font-medium text-muted-foreground">No media</span>
              </div>
            )}

            {/* Caption overlay */}
            {activeCaptionClip && cp && (
              <div
                onClick={(e) => {
                  e.stopPropagation();
                  selectClip(activeCaptionClip.id);
                }}
                style={{
                  fontFamily: cp.fontFamily || "Inter",
                  fontSize: `${Math.max(10, Math.round(cp.fontSize * (stageSize.width / 360)))}px`,
                  textAlign: cp.alignment,
                  fontWeight: cp.bold ? 700 : 500,
                  fontStyle: cp.italic ? "italic" : "normal",
                  textDecoration: cp.underline ? "underline" : "none",
                  textTransform: cp.uppercase ? "uppercase" : "none",
                  color: cp.fillColor || "#FFFFFF",
                  backgroundColor: cp.backgroundColor
                    ? hexToRgba(cp.backgroundColor, cp.backgroundOpacity ?? 100)
                    : "transparent",
                  WebkitTextStroke:
                    cp.strokeColor && cp.strokeWidth > 0
                      ? `${cp.strokeWidth}px ${cp.strokeColor}`
                      : undefined,
                  paintOrder: "stroke fill",
                  textShadow: (() => {
                    const parts: string[] = [];
                    if (cp.shadowColor) {
                      const rad = ((cp.shadowAngle ?? -45) * Math.PI) / 180;
                      const dist = cp.shadowDistance ?? 5;
                      const ox = Math.round(Math.cos(rad) * dist * 10) / 10;
                      const oy = Math.round(-Math.sin(rad) * dist * 10) / 10;
                      const blur = Math.round(((cp.shadowBlur ?? 33) * 0.28) * 10) / 10;
                      parts.push(
                        `${ox}px ${oy}px ${blur}px ${hexToRgba(
                          cp.shadowColor,
                          cp.shadowOpacity ?? 90
                        )}`
                      );
                    }
                    if (cp.glow) {
                      parts.push(`0 0 12px ${cp.strokeColor || cp.fillColor || "#FFFFFF"}`);
                    }
                    return parts.length > 0 ? parts.join(", ") : undefined;
                  })(),
                  opacity: clamp((cp.opacity ?? 100) / 100, 0, 1),
                  transform: `translate(${cp.positionX ?? 0}px, ${cp.positionY ?? 0}px) scale(${
                    (cp.scale ?? 100) / 100
                  }) rotate(${cp.rotation ?? 0}deg)`,
                }}
                className={cn(
                  "absolute right-4 bottom-6 left-4 rounded px-2.5 py-1 whitespace-pre-wrap break-words cursor-pointer",
                  selectedClipId === activeCaptionClip.id && "ring-2 ring-ring"
                )}
              >
                {cp.text}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom playback controls & timecode */}
      <div className="flex h-11 shrink-0 items-center justify-center gap-3 border-t border-border bg-card px-4">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Jump to start"
              disabled={!hasPlayableMedia}
              onClick={() => setCurrentTimeMs(0)}
            >
              <SkipBackIcon className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Jump to start</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="default"
              size="icon-sm"
              aria-label={isPlaying ? "Pause" : "Play"}
              disabled={!hasPlayableMedia}
              onClick={togglePlayback}
            >
              {isPlaying ? <PauseIcon className="size-3.5" /> : <PlayIcon className="size-3.5" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {hasPlayableMedia ? "Play / Pause (Space)" : "Add media to Timeline to play"}
          </TooltipContent>
        </Tooltip>

        <div className="tabular-timecode flex items-center gap-1 text-xs font-medium text-foreground">
          <span>{formatTimecode(currentTimeMs)}</span>
          <span className="text-muted-foreground">/</span>
          <span className="text-muted-foreground">{formatTimecode(totalDurationMs)}</span>
        </div>
      </div>
    </section>
  );
}
