import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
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
    getCurrentTimeMs,
    subscribeCurrentTime,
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
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const timecodeRef = useRef<HTMLSpanElement | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 220,
    height: 391,
  });
  const [naturalSizes, setNaturalSizes] = useState<
    Record<string, { width: number; height: number }>
  >({});
  const [videoErrorAssetId, setVideoErrorAssetId] = useState<string | null>(null);
  const [dragReadout, setDragReadout] = useState<string | null>(null);

  const [activeVideoClipIds, setActiveVideoClipIds] = useState<string[]>(() => {
    const t = getCurrentTimeMs();
    const trackOrder = new Map(project.tracks.map((tr, idx) => [tr.id, idx]));
    return project.clips
      .filter((c) => c.kind === "video" && t >= c.startMs && t < c.startMs + c.durationMs)
      .sort((a, b) => (trackOrder.get(b.trackId) ?? 0) - (trackOrder.get(a.trackId) ?? 0))
      .map((c) => c.id);
  });
  const [activeCaptionClipId, setActiveCaptionClipId] = useState<string | null>(() => {
    const t = getCurrentTimeMs();
    const trackOrder = new Map(project.tracks.map((tr, idx) => [tr.id, idx]));
    return (
      project.clips
        .filter((c) => c.kind === "captions" && t >= c.startMs && t < c.startMs + c.durationMs)
        .sort((a, b) => (trackOrder.get(a.trackId) ?? 999) - (trackOrder.get(b.trackId) ?? 999))[0]
        ?.id ?? null
    );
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

  const activeVideoClips = useMemo(() => {
    const byId = new Map(project.clips.map((c) => [c.id, c]));
    return activeVideoClipIds
      .map((id) => byId.get(id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
  }, [project.clips, activeVideoClipIds]);

  const activeVideoClip = useMemo(() => {
    if (activeVideoClips.length === 0) return null;
    const selectedMatch = activeVideoClips.find((c) => c.id === selectedClipId);
    return selectedMatch ?? activeVideoClips[activeVideoClips.length - 1];
  }, [activeVideoClips, selectedClipId]);

  const activeVideoAsset = useMemo(() => {
    if (!activeVideoClip?.assetId) return null;
    return project.assets.find((a) => a.id === activeVideoClip.assetId) ?? null;
  }, [activeVideoClip, project.assets]);

  const activeCaptionClip = useMemo(
    () => project.clips.find((c) => c.id === activeCaptionClipId) ?? null,
    [project.clips, activeCaptionClipId]
  );

  const anyTrackSolo = useMemo(() => project.tracks.some((t) => t.solo), [project.tracks]);

  // Keep active clips, timecode text, and <video> layers synchronized without 60fps React re-renders
  useEffect(() => {
    const syncAtTime = (ms: number) => {
      if (timecodeRef.current) {
        timecodeRef.current.textContent = formatTimecode(ms);
      }

      const lookupMs =
        totalDurationMs > 0 && ms >= totalDurationMs ? Math.max(0, totalDurationMs - 1) : ms;

      const trackOrder = new Map(project.tracks.map((tr, idx) => [tr.id, idx]));
      const nextVideos = project.clips
        .filter(
          (c) => c.kind === "video" && lookupMs >= c.startMs && lookupMs < c.startMs + c.durationMs
        )
        .sort((a, b) => (trackOrder.get(b.trackId) ?? 0) - (trackOrder.get(a.trackId) ?? 0));
      const nextCaption =
        project.clips
          .filter(
            (c) =>
              c.kind === "captions" && lookupMs >= c.startMs && lookupMs < c.startMs + c.durationMs
          )
          .sort(
            (a, b) => (trackOrder.get(a.trackId) ?? 999) - (trackOrder.get(b.trackId) ?? 999)
          )[0] ?? null;

      const nextVideoIds = nextVideos.map((c) => c.id);
      const nextCaptionId = nextCaption?.id ?? null;
      setActiveVideoClipIds((prev) =>
        prev.length === nextVideoIds.length && prev.every((id, i) => id === nextVideoIds[i])
          ? prev
          : nextVideoIds
      );
      setActiveCaptionClipId((prev) => (prev === nextCaptionId ? prev : nextCaptionId));

      for (const nextVideo of nextVideos) {
        const vid = videoRefs.current.get(nextVideo.id);
        if (!vid) continue;
        const elapsedMs = Math.max(0, lookupMs - nextVideo.startMs);
        const desiredSec = (nextVideo.sourceStartMs + elapsedMs) / 1000;
        const driftTolerance = isPlaying ? 0.35 : 0.04;

        if (Math.abs(vid.currentTime - desiredSec) > driftTolerance) {
          vid.currentTime = desiredSec;
        }
      }
    };

    const tracksById = new Map(project.tracks.map((t) => [t.id, t]));
    for (const layerClip of activeVideoClips) {
      const vid = videoRefs.current.get(layerClip.id);
      if (!vid) continue;
      const track = tracksById.get(layerClip.trackId) ?? null;
      const trackAudible = track
        ? anyTrackSolo
          ? track.solo && !track.muted
          : !track.muted
        : true;
      vid.muted = !trackAudible;
      vid.volume = clamp((track?.volume ?? 100) / 100, 0, 1);

      if (isPlaying) {
        if (vid.paused) {
          vid.play().catch(() => {});
        }
      } else if (!vid.paused) {
        vid.pause();
      }
    }

    syncAtTime(getCurrentTimeMs());
    return subscribeCurrentTime(syncAtTime);
  }, [
    project.clips,
    project.tracks,
    totalDurationMs,
    activeVideoClips,
    isPlaying,
    anyTrackSolo,
    getCurrentTimeMs,
    subscribeCurrentTime,
  ]);

  const selectedVisualClip =
    (activeVideoClip && activeVideoClip.id === selectedClipId && activeVideoClip) ||
    (activeCaptionClip && activeCaptionClip.id === selectedClipId && activeCaptionClip) ||
    null;

  const vp = activeVideoClip?.videoProps;
  const cp = activeCaptionClip?.captionProps;

  const getMediaBaseSize = (asset: (typeof project.assets)[number] | null) => {
    const assetW = asset?.width && asset.width > 0 ? asset.width : null;
    const assetH = asset?.height && asset.height > 0 ? asset.height : null;
    const matchedNatural = asset ? naturalSizes[asset.id] : undefined;
    const natW = matchedNatural?.width ?? assetW ?? stageSize.width;
    const natH = matchedNatural?.height ?? assetH ?? stageSize.height;
    const mediaRatio = natW > 0 && natH > 0 ? natW / natH : stageSize.width / stageSize.height;

    let width = stageSize.width;
    let height = width / mediaRatio;
    if (height > stageSize.height) {
      height = stageSize.height;
      width = height * mediaRatio;
    }
    return { width, height };
  };

  const mediaBaseSize = getMediaBaseSize(activeVideoAsset);

  const getMediaCenter = (posX: number, posY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { cx: 0, cy: 0 };
    return {
      cx: rect.left + rect.width / 2 + posX,
      cy: rect.top + rect.height / 2 + posY,
    };
  };

  const startMoveDrag = (
    e: React.MouseEvent,
    targetClip = activeVideoClip
  ) => {
    const targetVp = targetClip?.videoProps;
    if (!targetClip || !targetVp || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    selectClip(targetClip.id);

    const clipId = targetClip.id;
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = targetVp.positionX;
    const origY = targetVp.positionY;
    let latestX = origX;
    let latestY = origY;
    let moved = false;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 2) return;
      moved = true;
      latestX = Math.round(origX + dx);
      latestY = Math.round(origY + dy);
      updateClipProps(clipId, { videoProps: { positionX: latestX, positionY: latestY } }, false);
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (moved) {
        updateClipProps(clipId, { videoProps: { positionX: latestX, positionY: latestY } }, true);
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startScaleDrag = (e: React.MouseEvent) => {
    if (!activeVideoClip || !vp || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const clipId = activeVideoClip.id;
    const { cx, cy } = getMediaCenter(vp.positionX, vp.positionY);
    const startDist = Math.max(12, Math.hypot(e.clientX - cx, e.clientY - cy));
    const origScale = vp.scale;
    let latestScale = origScale;

    const onMove = (ev: MouseEvent) => {
      const curDist = Math.hypot(ev.clientX - cx, ev.clientY - cy);
      latestScale = clamp(Math.round(origScale * (curDist / startDist)), 10, 300);
      setDragReadout(`${latestScale}%`);
      updateClipProps(clipId, { videoProps: { scale: latestScale } }, false);
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setDragReadout(null);
      updateClipProps(clipId, { videoProps: { scale: latestScale } }, true);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startRotateDrag = (e: React.MouseEvent) => {
    if (!activeVideoClip || !vp || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const clipId = activeVideoClip.id;
    const { cx, cy } = getMediaCenter(vp.positionX, vp.positionY);
    const startAngle = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
    const origRotation = vp.rotation;
    let latestRotation = origRotation;

    const onMove = (ev: MouseEvent) => {
      const curAngle = (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI;
      let next = origRotation + (curAngle - startAngle);
      while (next > 180) next -= 360;
      while (next < -180) next += 360;
      if (ev.shiftKey) {
        next = Math.round(next / 15) * 15;
      } else {
        next = Math.round(next);
      }
      latestRotation = clamp(next, -180, 180);
      setDragReadout(`${latestRotation}°`);
      updateClipProps(clipId, { videoProps: { rotation: latestRotation } }, false);
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setDragReadout(null);
      updateClipProps(clipId, { videoProps: { rotation: latestRotation } }, true);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const isVideoClipSelected = Boolean(activeVideoClip && selectedClipId === activeVideoClip.id);
  const scaleFactor = (vp?.scale ?? 100) / 100;
  const gizmoWidth = mediaBaseSize.width * scaleFactor;
  const gizmoHeight = mediaBaseSize.height * scaleFactor;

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
            ref={stageRef}
            style={{ width: stageSize.width, height: stageSize.height }}
            className="relative flex items-center justify-center"
          >
            {/* Clipped media & caption stage */}
            <div
              className={cn(
                "relative flex size-full items-center justify-center overflow-hidden rounded-sm border border-border bg-card transition-shadow",
                activeCaptionClip && selectedClipId === activeCaptionClip.id && "ring-2 ring-ring"
              )}
              onClick={(e) => {
                if (e.target === e.currentTarget) {
                  selectClip(null);
                }
              }}
            >
              {activeVideoClips.length > 0 ? (
                activeVideoClips.map((layerClip) => {
                  const layerAsset = layerClip.assetId
                    ? project.assets.find((a) => a.id === layerClip.assetId) ?? null
                    : null;
                  if (!layerAsset) return null;
                  const layerSrc = isTauriRuntime()
                    ? convertFileSrc(layerAsset.path)
                    : layerAsset.path;
                  const layerVp = layerClip.videoProps;
                  const layerSize = getMediaBaseSize(layerAsset);
                  const isImageOrFallback =
                    layerAsset.kind === "image" || videoErrorAssetId === layerAsset.id;

                  if (isImageOrFallback) {
                    return (
                      <img
                        key={layerClip.id}
                        src={
                          layerAsset.kind === "image"
                            ? layerSrc
                            : layerAsset.thumbnailDataUrl ?? layerSrc
                        }
                        alt={layerAsset.name}
                        draggable={false}
                        onLoad={(e) => {
                          const img = e.currentTarget;
                          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                            setNaturalSizes((prev) => ({
                              ...prev,
                              [layerAsset.id]: {
                                width: img.naturalWidth,
                                height: img.naturalHeight,
                              },
                            }));
                          }
                        }}
                        onMouseDown={(e) => startMoveDrag(e, layerClip)}
                        style={{
                          width: layerSize.width,
                          height: layerSize.height,
                          opacity: clamp((layerVp?.opacity ?? 100) / 100, 0, 1),
                          transform: `translate(${layerVp?.positionX ?? 0}px, ${
                            layerVp?.positionY ?? 0
                          }px) scale(${(layerVp?.scale ?? 100) / 100}) rotate(${
                            layerVp?.rotation ?? 0
                          }deg)`,
                        }}
                        className="absolute shrink-0 object-contain cursor-move"
                      />
                    );
                  }

                  return (
                    <video
                      key={layerClip.id}
                      ref={(el) => {
                        if (el) videoRefs.current.set(layerClip.id, el);
                        else videoRefs.current.delete(layerClip.id);
                      }}
                      src={layerSrc}
                      poster={layerAsset.thumbnailDataUrl ?? undefined}
                      playsInline
                      preload="auto"
                      onLoadedMetadata={(e) => {
                        const vid = e.currentTarget;
                        if (vid.videoWidth > 0 && vid.videoHeight > 0) {
                          setNaturalSizes((prev) => ({
                            ...prev,
                            [layerAsset.id]: {
                              width: vid.videoWidth,
                              height: vid.videoHeight,
                            },
                          }));
                        }
                        const desiredSec =
                          (layerClip.sourceStartMs +
                            Math.max(0, getCurrentTimeMs() - layerClip.startMs)) /
                          1000;
                        if (Math.abs(vid.currentTime - desiredSec) > 0.04) {
                          vid.currentTime = desiredSec;
                        }
                        if (isPlaying && vid.paused) {
                          vid.play().catch(() => {});
                        }
                      }}
                      onError={() => setVideoErrorAssetId(layerAsset.id)}
                      onMouseDown={(e) => startMoveDrag(e, layerClip)}
                      style={{
                        width: layerSize.width,
                        height: layerSize.height,
                        opacity: clamp((layerVp?.opacity ?? 100) / 100, 0, 1),
                        transform: `translate(${layerVp?.positionX ?? 0}px, ${
                          layerVp?.positionY ?? 0
                        }px) scale(${(layerVp?.scale ?? 100) / 100}) rotate(${
                          layerVp?.rotation ?? 0
                        }deg)`,
                      }}
                      className="absolute shrink-0 object-contain cursor-move"
                    />
                  );
                })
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

            {/* Direct transform gizmo (scale corners, move interior, rotate bottom handle) */}
            {activeVideoClip && activeVideoAsset && isVideoClipSelected && vp && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                <div
                  style={{
                    width: gizmoWidth,
                    height: gizmoHeight,
                    transform: `translate(${vp.positionX}px, ${vp.positionY}px) rotate(${vp.rotation}deg)`,
                  }}
                  className="pointer-events-auto relative border-2 border-cyan-400 cursor-move"
                  onMouseDown={startMoveDrag}
                >
                  {/* Top-left scale handle */}
                  <div
                    role="slider"
                    aria-label="Scale top left"
                    aria-valuenow={Math.round(vp.scale)}
                    onMouseDown={startScaleDrag}
                    className="absolute -top-1.5 -left-1.5 size-3 rounded-full border border-slate-400 bg-white shadow-sm cursor-nwse-resize"
                  />
                  {/* Top-right scale handle */}
                  <div
                    role="slider"
                    aria-label="Scale top right"
                    aria-valuenow={Math.round(vp.scale)}
                    onMouseDown={startScaleDrag}
                    className="absolute -top-1.5 -right-1.5 size-3 rounded-full border border-slate-400 bg-white shadow-sm cursor-nesw-resize"
                  />
                  {/* Bottom-left scale handle */}
                  <div
                    role="slider"
                    aria-label="Scale bottom left"
                    aria-valuenow={Math.round(vp.scale)}
                    onMouseDown={startScaleDrag}
                    className="absolute -bottom-1.5 -left-1.5 size-3 rounded-full border border-slate-400 bg-white shadow-sm cursor-nesw-resize"
                  />
                  {/* Bottom-right scale handle */}
                  <div
                    role="slider"
                    aria-label="Scale bottom right"
                    aria-valuenow={Math.round(vp.scale)}
                    onMouseDown={startScaleDrag}
                    className="absolute -right-1.5 -bottom-1.5 size-3 rounded-full border border-slate-400 bg-white shadow-sm cursor-nwse-resize"
                  />

                  {/* Bottom rotate handle */}
                  <button
                    type="button"
                    aria-label="Rotate media"
                    onMouseDown={startRotateDrag}
                    className="absolute -bottom-9 left-1/2 flex size-6 -translate-x-1/2 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-700 shadow-md hover:bg-slate-50 cursor-grab active:cursor-grabbing"
                  >
                    <RefreshCwIcon className="size-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Live transform readout badge during scale/rotate */}
            {dragReadout && (
              <div className="pointer-events-none absolute top-2 left-1/2 z-30 -translate-x-1/2 rounded bg-foreground/85 px-2 py-0.5 text-[11px] font-medium text-background shadow">
                {dragReadout}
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
          <span ref={timecodeRef}>{formatTimecode(getCurrentTimeMs())}</span>
          <span className="text-muted-foreground">/</span>
          <span className="text-muted-foreground">{formatTimecode(totalDurationMs)}</span>
        </div>
      </div>
    </section>
  );
}
