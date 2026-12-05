import React, { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { CheckIcon, PauseIcon, PlayIcon, RotateCcwIcon } from "lucide-react";
import type { MediaAsset } from "@/bindings/MediaAsset";
import type { TimelineClip } from "@/bindings/TimelineClip";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { isTauriRuntime } from "@/lib/commands";
import { clamp, formatTimecode } from "@/lib/timecode";
import { useEditor } from "@/store/editorStore";

interface CropDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clip: TimelineClip | null;
  asset: MediaAsset | null;
}

const CROP_RATIOS: { value: string; label: string; sub?: string; ratio: number | null }[] = [
  { value: "custom", label: "Custom", ratio: null },
  { value: "original", label: "Original aspect ratio", ratio: null },
  { value: "9:16", label: "9:16", sub: "TikTok, Reels", ratio: 9 / 16 },
  { value: "1:1", label: "1:1", sub: "Square", ratio: 1 },
  { value: "3:4", label: "3:4", ratio: 3 / 4 },
  { value: "16:9", label: "16:9", sub: "YouTube", ratio: 16 / 9 },
  { value: "4:3", label: "4:3", ratio: 4 / 3 },
  { value: "2:1", label: "2:1", ratio: 2 },
];

export function CropDialog({ open, onOpenChange, clip, asset }: CropDialogProps) {
  const { updateClipProps } = useEditor();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const frameBoxRef = useRef<HTMLDivElement | null>(null);

  const [aspectPreset, setAspectPreset] = useState("custom");
  const [cropX, setCropX] = useState(0);
  const [cropY, setCropY] = useState(0);
  const [cropW, setCropW] = useState(100);
  const [cropH, setCropH] = useState(100);
  const [rotation, setRotation] = useState(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const [previewMs, setPreviewMs] = useState(0);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({
    w: asset?.width && asset.width > 0 ? asset.width : 16,
    h: asset?.height && asset.height > 0 ? asset.height : 9,
  });

  useEffect(() => {
    if (!open || !clip) return;
    const vp = clip.videoProps;
    setAspectPreset("custom");
    setCropX(vp?.cropX ?? 0);
    setCropY(vp?.cropY ?? 0);
    setCropW(vp?.cropW ?? 100);
    setCropH(vp?.cropH ?? 100);
    setRotation(vp?.rotation ?? 0);
    setIsPlaying(false);
    setPreviewMs(0);
    if (asset?.width && asset?.height) {
      setNaturalSize({ w: asset.width, h: asset.height });
    }
  }, [open, clip, asset]);

  const mediaSrc = useMemo(() => {
    if (!asset) return "";
    return isTauriRuntime() ? convertFileSrc(asset.path) : asset.path;
  }, [asset]);

  const mediaRatio = naturalSize.w > 0 && naturalSize.h > 0 ? naturalSize.w / naturalSize.h : 16 / 9;
  const stageMaxW = 460;
  const stageMaxH = 340;
  const stageSize = useMemo(() => {
    let w = stageMaxW;
    let h = w / mediaRatio;
    if (h > stageMaxH) {
      h = stageMaxH;
      w = h * mediaRatio;
    }
    return { w: Math.round(w), h: Math.round(h) };
  }, [mediaRatio]);

  const applyAspectPreset = (preset: string) => {
    setAspectPreset(preset);
    if (preset === "custom") return;
    const targetRatio =
      preset === "original"
        ? mediaRatio
        : CROP_RATIOS.find((r) => r.value === preset)?.ratio ?? mediaRatio;

    // Fit targetRatio inside current media box (stageSize.w x stageSize.h)
    let wPct = 100;
    let hPct = ((stageSize.w / targetRatio) / stageSize.h) * 100;
    if (hPct > 100) {
      hPct = 100;
      wPct = ((stageSize.h * targetRatio) / stageSize.w) * 100;
    }
    wPct = clamp(wPct, 10, 100);
    hPct = clamp(hPct, 10, 100);
    setCropW(wPct);
    setCropH(hPct);
    setCropX((100 - wPct) / 2);
    setCropY((100 - hPct) / 2);
  };

  const startCropDrag = (
    e: React.MouseEvent,
    mode: "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "w" | "e"
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const box = frameBoxRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) return;

    const startMouseX = e.clientX;
    const startMouseY = e.clientY;
    const origX = cropX;
    const origY = cropY;
    const origW = cropW;
    const origH = cropH;

    const lockedRatio =
      aspectPreset === "custom"
        ? null
        : aspectPreset === "original"
          ? mediaRatio
          : CROP_RATIOS.find((r) => r.value === aspectPreset)?.ratio ?? null;

    const onMove = (ev: MouseEvent) => {
      const dxPct = ((ev.clientX - startMouseX) / box.width) * 100;
      const dyPct = ((ev.clientY - startMouseY) / box.height) * 100;

      if (mode === "move") {
        setCropX(clamp(origX + dxPct, 0, 100 - origW));
        setCropY(clamp(origY + dyPct, 0, 100 - origH));
        return;
      }

      let nextX = origX;
      let nextY = origY;
      let nextW = origW;
      let nextH = origH;

      if (mode.includes("e")) {
        nextW = clamp(origW + dxPct, 10, 100 - origX);
      }
      if (mode.includes("s")) {
        nextH = clamp(origH + dyPct, 10, 100 - origY);
      }
      if (mode.includes("w")) {
        const right = origX + origW;
        nextX = clamp(origX + dxPct, 0, right - 10);
        nextW = right - nextX;
      }
      if (mode.includes("n")) {
        const bottom = origY + origH;
        nextY = clamp(origY + dyPct, 0, bottom - 10);
        nextH = bottom - nextY;
      }

      if (lockedRatio) {
        // Keep cropW/cropH matching lockedRatio in pixel space
        const desiredH = ((nextW * box.width) / 100 / lockedRatio / box.height) * 100;
        if (nextY + desiredH <= 100 && desiredH >= 10) {
          nextH = desiredH;
        } else {
          nextH = clamp(nextH, 10, 100 - nextY);
          nextW = clamp(((nextH * box.height) / 100 * lockedRatio / box.width) * 100, 10, 100 - nextX);
        }
      }

      setCropX(nextX);
      setCropY(nextY);
      setCropW(nextW);
      setCropH(nextH);
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const togglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      vid.play().catch(() => {});
      setIsPlaying(true);
    } else {
      vid.pause();
      setIsPlaying(false);
    }
  };

  const handleReset = () => {
    setAspectPreset("custom");
    setCropX(0);
    setCropY(0);
    setCropW(100);
    setCropH(100);
    setRotation(0);
  };

  const handleApply = () => {
    if (!clip) return;
    updateClipProps(clip.id, {
      videoProps: {
        cropX: Math.round(cropX * 10) / 10,
        cropY: Math.round(cropY * 10) / 10,
        cropW: Math.round(cropW * 10) / 10,
        cropH: Math.round(cropH * 10) / 10,
        rotation,
      },
    });
    onOpenChange(false);
  };

  if (!clip || !asset) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-5 py-3.5">
          <DialogTitle className="text-sm font-semibold">Crop</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col md:flex-row">
          {/* Left Controls */}
          <div className="flex w-full shrink-0 flex-col gap-5 border-b border-border p-5 md:w-64 md:border-r md:border-b-0">
            <div className="flex flex-col gap-2">
              <Label className="text-xs font-semibold">Aspect ratio</Label>
              <Select value={aspectPreset} onValueChange={applyAspectPreset}>
                <SelectTrigger className="h-9 w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {CROP_RATIOS.map((r) => (
                      <SelectItem key={r.value} value={r.value}>
                        <div className="flex flex-col">
                          <span>{r.label}</span>
                          {r.sub && (
                            <span className="text-[10px] text-muted-foreground">{r.sub}</span>
                          )}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-2.5 border-t border-border pt-4">
              <span className="text-xs font-semibold text-foreground">Advanced settings</span>
              <div className="flex flex-col gap-2">
                <Label className="text-[11px] text-muted-foreground">Rotate</Label>
                <div className="flex items-center gap-2">
                  <Slider
                    aria-label="Crop rotation"
                    min={-180}
                    max={180}
                    step={1}
                    value={[rotation]}
                    onValueChange={([v]) => setRotation(v)}
                    className="flex-1"
                  />
                  <div className="flex items-center gap-1 rounded-md border border-border bg-muted/50 px-1.5 py-0.5">
                    <Input
                      type="number"
                      min={-180}
                      max={180}
                      value={Math.round(rotation)}
                      onChange={(e) =>
                        setRotation(clamp(Number(e.target.value) || 0, -180, 180))
                      }
                      className="h-6 w-12 border-0 bg-transparent p-0 text-xs tabular-timecode focus-visible:ring-0"
                    />
                    <span className="text-xs text-muted-foreground">°</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right Crop Preview Stage */}
          <div className="flex min-w-0 flex-1 flex-col bg-muted/40 p-5">
            <div className="flex flex-1 items-center justify-center overflow-hidden rounded-lg bg-preview-canvas p-4">
              <div
                ref={frameBoxRef}
                style={{ width: stageSize.w, height: stageSize.h }}
                className="relative overflow-hidden bg-black/80 select-none"
              >
                {asset.kind === "image" ? (
                  <img
                    src={mediaSrc}
                    alt={asset.name}
                    draggable={false}
                    onLoad={(e) => {
                      const img = e.currentTarget;
                      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                        setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
                      }
                    }}
                    style={{ transform: `rotate(${rotation}deg)` }}
                    className="size-full object-contain"
                  />
                ) : (
                  <video
                    ref={videoRef}
                    src={mediaSrc}
                    playsInline
                    preload="auto"
                    onLoadedMetadata={(e) => {
                      const vid = e.currentTarget;
                      if (vid.videoWidth > 0 && vid.videoHeight > 0) {
                        setNaturalSize({ w: vid.videoWidth, h: vid.videoHeight });
                      }
                      vid.currentTime = clip.sourceStartMs / 1000;
                    }}
                    onTimeUpdate={(e) => {
                      const ms = Math.max(0, e.currentTarget.currentTime * 1000 - clip.sourceStartMs);
                      setPreviewMs(clamp(ms, 0, clip.durationMs));
                    }}
                    onEnded={() => setIsPlaying(false)}
                    style={{ transform: `rotate(${rotation}deg)` }}
                    className="size-full object-contain"
                  />
                )}

                {/* Interactive crop box */}
                <div
                  style={{
                    left: `${cropX}%`,
                    top: `${cropY}%`,
                    width: `${cropW}%`,
                    height: `${cropH}%`,
                    boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.55)",
                  }}
                  onMouseDown={(e) => startCropDrag(e, "move")}
                  className="absolute border-2 border-ring cursor-move"
                >
                  {/* 4 corners */}
                  <div
                    onMouseDown={(e) => startCropDrag(e, "nw")}
                    className="absolute -top-1.5 -left-1.5 size-3 rounded-full border border-ring bg-card shadow-sm cursor-nwse-resize"
                  />
                  <div
                    onMouseDown={(e) => startCropDrag(e, "ne")}
                    className="absolute -top-1.5 -right-1.5 size-3 rounded-full border border-ring bg-card shadow-sm cursor-nesw-resize"
                  />
                  <div
                    onMouseDown={(e) => startCropDrag(e, "sw")}
                    className="absolute -bottom-1.5 -left-1.5 size-3 rounded-full border border-ring bg-card shadow-sm cursor-nesw-resize"
                  />
                  <div
                    onMouseDown={(e) => startCropDrag(e, "se")}
                    className="absolute -right-1.5 -bottom-1.5 size-3 rounded-full border border-ring bg-card shadow-sm cursor-nwse-resize"
                  />
                  {/* 4 edge handles */}
                  <div
                    onMouseDown={(e) => startCropDrag(e, "n")}
                    className="absolute -top-1 left-1/2 h-1.5 w-4 -translate-x-1/2 rounded-full bg-card border border-ring cursor-ns-resize"
                  />
                  <div
                    onMouseDown={(e) => startCropDrag(e, "s")}
                    className="absolute -bottom-1 left-1/2 h-1.5 w-4 -translate-x-1/2 rounded-full bg-card border border-ring cursor-ns-resize"
                  />
                  <div
                    onMouseDown={(e) => startCropDrag(e, "w")}
                    className="absolute top-1/2 -left-1 h-4 w-1.5 -translate-y-1/2 rounded-full bg-card border border-ring cursor-ew-resize"
                  />
                  <div
                    onMouseDown={(e) => startCropDrag(e, "e")}
                    className="absolute top-1/2 -right-1 h-4 w-1.5 -translate-y-1/2 rounded-full bg-card border border-ring cursor-ew-resize"
                  />
                </div>
              </div>
            </div>

            {/* Video playback scrub bar */}
            {asset.kind === "video" && (
              <div className="mt-3 flex items-center gap-3 px-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={isPlaying ? "Pause crop preview" : "Play crop preview"}
                  onClick={togglePlay}
                >
                  {isPlaying ? <PauseIcon className="size-3.5" /> : <PlayIcon className="size-3.5" />}
                </Button>
                <Slider
                  aria-label="Crop preview time"
                  min={0}
                  max={Math.max(100, clip.durationMs)}
                  step={50}
                  value={[previewMs]}
                  onValueChange={([ms]) => {
                    setPreviewMs(ms);
                    if (videoRef.current) {
                      videoRef.current.currentTime = (clip.sourceStartMs + ms) / 1000;
                    }
                  }}
                  className="flex-1"
                />
                <span className="tabular-timecode text-[11px] text-muted-foreground">
                  {formatTimecode(previewMs)} | {formatTimecode(clip.durationMs)}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
          <Button type="button" variant="secondary" size="sm" onClick={handleReset}>
            <RotateCcwIcon className="mr-1.5 size-3.5" />
            Reset
          </Button>
          <Button type="button" variant="default" size="sm" onClick={handleApply}>
            <CheckIcon className="mr-1.5 size-3.5" />
            Apply
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
