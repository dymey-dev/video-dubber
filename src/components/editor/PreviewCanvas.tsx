import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  ClipboardPasteIcon,
  CopyIcon,
  CopyPlusIcon,
  Loader2Icon,
  MoreHorizontalIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  ScissorsIcon,
  SkipBackIcon,
  Trash2Icon,
} from "lucide-react";
import type { AspectRatio } from "@/bindings/AspectRatio";
import type { EffectClipProps } from "@/bindings/EffectClipProps";
import type { VideoClipProps } from "@/bindings/VideoClipProps";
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

type MaskProps = {
  maskType?: string;
  maskFeather?: number;
  maskSize?: number;
  maskWidth?: number;
  maskHeight?: number;
  maskPositionX?: number;
  maskPositionY?: number;
  maskRotation?: number;
  maskInvert?: boolean;
};

function getMaskBoundingBox(
  mp: MaskProps | null | undefined,
  w: number,
  h: number
): { cx: number; cy: number; boxW: number; boxH: number; rot: number } {
  const maskType = mp?.maskType ?? "none";
  const s = clamp((mp?.maskSize ?? 100) / 100, 0.1, 3.0);
  const minSide = Math.min(w, h);

  let boxW = w;
  let boxH = h;
  if (mp?.maskWidth != null && mp?.maskHeight != null) {
    boxW = clamp((mp.maskWidth / 100) * w, 12, w * 2);
    boxH = clamp((mp.maskHeight / 100) * h, 12, h * 2);
  } else if (maskType === "horizontal") {
    boxW = w;
    boxH = h * 0.5 * s;
  } else if (maskType === "mirror") {
    boxW = w;
    boxH = h * 0.36 * s;
  } else if (maskType === "circle") {
    boxW = minSide * 0.84 * s;
    boxH = minSide * 0.84 * s;
  } else if (maskType === "rectangle") {
    boxW = w * 0.76 * s;
    boxH = h * 0.76 * s;
  } else if (maskType === "heart") {
    boxW = minSide * 0.912 * s;
    boxH = minSide * 0.684 * s;
  } else if (maskType === "stars") {
    boxW = minSide * 0.88 * s;
    boxH = minSide * 0.88 * s;
  }

  return {
    cx: w / 2 + (mp?.maskPositionX ?? 0),
    cy: h / 2 + (mp?.maskPositionY ?? 0),
    boxW,
    boxH,
    rot: mp?.maskRotation ?? 0,
  };
}

function buildVideoMaskCss(
  vp: MaskProps | null | undefined,
  w: number,
  h: number
): React.CSSProperties {
  const maskType = vp?.maskType ?? "none";
  if (maskType === "none" || w <= 0 || h <= 0) return {};

  const feather = clamp(vp?.maskFeather ?? 0, 0, 100);
  const s = clamp((vp?.maskSize ?? 100) / 100, 0.1, 3.0);
  const px = vp?.maskPositionX ?? 0;
  const py = vp?.maskPositionY ?? 0;
  const rot = vp?.maskRotation ?? 0;
  const invert = Boolean(vp?.maskInvert);

  const bg = invert ? "white" : "black";
  const fg = invert ? "black" : "white";
  const minSide = Math.min(w, h);
  const cx = w / 2;
  const cy = h / 2;
  const transform = `translate(${px} ${py}) rotate(${rot} ${cx} ${cy})`;
  const hasCustomBox = vp?.maskWidth != null && vp?.maskHeight != null;
  const customW = hasCustomBox ? clamp(((vp?.maskWidth ?? 100) / 100) * w, 8, w * 2) : null;
  const customH = hasCustomBox ? clamp(((vp?.maskHeight ?? 100) / 100) * h, 8, h * 2) : null;

  let shape = "";
  if (maskType === "horizontal") {
    const bw = customW ?? w * 3;
    const bh = customH ?? h * 0.5 * s;
    const bx = customW != null ? cx - bw / 2 : -w;
    const by = customH != null ? cy - bh / 2 : cy - bh;
    shape = `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="${fg}" />`;
  } else if (maskType === "mirror") {
    const bw = customW ?? w * 3;
    const bh = customH ?? h * 0.36 * s;
    const bx = customW != null ? cx - bw / 2 : -w;
    shape = `<rect x="${bx}" y="${cy - bh / 2}" width="${bw}" height="${bh}" fill="${fg}" />`;
  } else if (maskType === "circle") {
    const rx = customW != null ? customW / 2 : minSide * 0.42 * s;
    const ry = customH != null ? customH / 2 : minSide * 0.42 * s;
    shape = `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fg}" />`;
  } else if (maskType === "rectangle") {
    const rw = customW ?? w * 0.76 * s;
    const rh = customH ?? h * 0.76 * s;
    shape = `<rect x="${cx - rw / 2}" y="${cy - rh / 2}" width="${rw}" height="${rh}" rx="4" fill="${fg}" />`;
  } else if (maskType === "heart") {
    const hsX = customW != null ? customW / 24 : minSide * 0.038 * s;
    const hsY = customH != null ? customH / 18 : minSide * 0.038 * s;
    shape = `<path d="M0 10 C0 10 -12 2 -12 -5 A6.5 6.5 0 0 1 0 -8 A6.5 6.5 0 0 1 12 -5 C12 2 0 10 0 10 Z" transform="translate(${cx} ${cy}) scale(${hsX} ${hsY})" fill="${fg}" />`;
  } else if (maskType === "stars") {
    const outerRx = customW != null ? customW / 2 : minSide * 0.44 * s;
    const outerRy = customH != null ? customH / 2 : minSide * 0.44 * s;
    const innerRx = outerRx * (0.19 / 0.44);
    const innerRy = outerRy * (0.19 / 0.44);
    const pts: string[] = [];
    for (let i = 0; i < 10; i++) {
      const rx = i % 2 === 0 ? outerRx : innerRx;
      const ry = i % 2 === 0 ? outerRy : innerRy;
      const angle = (-90 + i * 36) * (Math.PI / 180);
      pts.push(`${(cx + rx * Math.cos(angle)).toFixed(1)},${(cy + ry * Math.sin(angle)).toFixed(1)}`);
    }
    shape = `<polygon points="${pts.join(" ")}" fill="${fg}" />`;
  }

  if (!shape) return {};
  const blurDef =
    feather > 0
      ? `<defs><filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${(
          feather * 0.35
        ).toFixed(1)}"/></filter></defs>`
      : "";
  const filterAttr = feather > 0 ? ' filter="url(#b)"' : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${blurDef}<rect width="${w}" height="${h}" fill="${bg}"/><g transform="${transform}"${filterAttr}>${shape}</g></svg>`;
  const uri = `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
  return {
    maskImage: uri,
    WebkitMaskImage: uri,
    maskSize: "100% 100%",
    WebkitMaskSize: "100% 100%",
    maskRepeat: "no-repeat",
    WebkitMaskRepeat: "no-repeat",
    maskMode: "luminance",
  };
}

function buildVideoCropCss(vp: VideoClipProps | null | undefined): string | undefined {
  if (!vp) return undefined;
  const cx = clamp(vp.cropX ?? 0, 0, 99);
  const cy = clamp(vp.cropY ?? 0, 0, 99);
  const cw = clamp(vp.cropW ?? 100, 1, 100 - cx);
  const ch = clamp(vp.cropH ?? 100, 1, 100 - cy);
  if (cx <= 0.05 && cy <= 0.05 && cw >= 99.9 && ch >= 99.9) return undefined;
  const right = Math.max(0, 100 - cx - cw);
  const bottom = Math.max(0, 100 - cy - ch);
  return `inset(${cy}% ${right}% ${bottom}% ${cx}%)`;
}

function buildVideoFilterCss(
  vp: VideoClipProps | null | undefined,
  stageShortSide = 720
): string | undefined {
  if (!vp) return undefined;
  const b = vp.brightness ?? 0;
  const c = vp.contrast ?? 0;
  const s = vp.saturation ?? 0;
  const t = vp.temperature ?? 0;
  const blur = vp.blur ?? 0;
  if (b === 0 && c === 0 && s === 0 && t === 0 && blur <= 0) return undefined;

  const parts: string[] = [];
  if (b !== 0) parts.push(`brightness(${(1 + b / 100).toFixed(2)})`);
  if (c !== 0) parts.push(`contrast(${(1 + c / 100).toFixed(2)})`);
  if (s !== 0) parts.push(`saturate(${(1 + s / 100).toFixed(2)})`);
  if (t > 0) parts.push(`sepia(${(t / 200).toFixed(2)})`);
  if (t < 0) parts.push(`hue-rotate(${(t * 0.25).toFixed(1)}deg)`);
  if (blur > 0) {
    const blurPx = (clamp(blur, 0, 100) / 100) * 22 * (stageShortSide / 720);
    if (blurPx > 0.05) {
      parts.push(`blur(${blurPx.toFixed(1)}px)`);
    }
  }
  return parts.join(" ");
}

export function PreviewCanvas() {
  const {
    project,
    getCurrentTimeMs,
    subscribeCurrentTime,
    isPlaying,
    selectedClipId,
    hasPlayableMedia,
    totalDurationMs,
    reverseProgress,
    showCaptionsOnPreview,
    setPreviewStageSize,
    setAspectRatio,
    setCurrentTimeMs,
    togglePlayback,
    selectClip,
    copyClip,
    cutClip,
    pasteClip,
    duplicateClip,
    hasClipboardClip,
    deleteClip,
    updateClipProps,
  } = useEditor();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const pendingVideoSeekRef = useRef<Map<string, number>>(new Map());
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
  const [centerGuides, setCenterGuides] = useState<{ x: boolean; y: boolean }>({
    x: false,
    y: false,
  });
  const [editingCaptionId, setEditingCaptionId] = useState<string | null>(null);
  const [captionMenuOpenId, setCaptionMenuOpenId] = useState<string | null>(null);
  const [captionBoxWidths, setCaptionBoxWidths] = useState<Record<string, number>>({});

  const [activeVideoClipIds, setActiveVideoClipIds] = useState<string[]>(() => {
    const t = getCurrentTimeMs();
    const trackOrder = new Map(project.tracks.map((tr, idx) => [tr.id, idx]));
    return project.clips
      .filter((c) => c.kind === "video" && t >= c.startMs && t < c.startMs + c.durationMs)
      .sort((a, b) => (trackOrder.get(b.trackId) ?? 0) - (trackOrder.get(a.trackId) ?? 0))
      .map((c) => c.id);
  });
  const [activeCaptionClipIds, setActiveCaptionClipIds] = useState<string[]>(() => {
    const t = getCurrentTimeMs();
    const trackOrder = new Map(project.tracks.map((tr, idx) => [tr.id, idx]));
    return project.clips
      .filter((c) => c.kind === "captions" && t >= c.startMs && t < c.startMs + c.durationMs)
      .sort((a, b) => (trackOrder.get(b.trackId) ?? 0) - (trackOrder.get(a.trackId) ?? 0))
      .map((c) => c.id);
  });
  const [activeEffectClipIds, setActiveEffectClipIds] = useState<string[]>(() => {
    const t = getCurrentTimeMs();
    return project.clips
      .filter((c) => c.kind === "effects" && t >= c.startMs && t < c.startMs + c.durationMs)
      .map((c) => c.id);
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
      const nextSize = { width: Math.floor(width), height: Math.floor(height) };
      setStageSize(nextSize);
      setPreviewStageSize(nextSize);
    };

    computeSize();
    const observer = new ResizeObserver(computeSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [targetRatio, setPreviewStageSize]);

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

  const activeCaptionClips = useMemo(() => {
    const byId = new Map(project.clips.map((c) => [c.id, c]));
    return activeCaptionClipIds
      .map((id) => byId.get(id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
  }, [project.clips, activeCaptionClipIds]);

  const activeEffectClips = useMemo(() => {
    const byId = new Map(project.clips.map((c) => [c.id, c]));
    return activeEffectClipIds
      .map((id) => byId.get(id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
  }, [project.clips, activeEffectClipIds]);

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
      const nextCaptions = project.clips
        .filter(
          (c) =>
            c.kind === "captions" && lookupMs >= c.startMs && lookupMs < c.startMs + c.durationMs
        )
        .sort((a, b) => (trackOrder.get(b.trackId) ?? 0) - (trackOrder.get(a.trackId) ?? 0));

      const nextVideoIds = nextVideos.map((c) => c.id);
      const nextCaptionIds = nextCaptions.map((c) => c.id);
      const nextEffectIds = project.clips
        .filter(
          (c) => c.kind === "effects" && lookupMs >= c.startMs && lookupMs < c.startMs + c.durationMs
        )
        .map((c) => c.id);
      setActiveVideoClipIds((prev) =>
        prev.length === nextVideoIds.length && prev.every((id, i) => id === nextVideoIds[i])
          ? prev
          : nextVideoIds
      );
      setActiveCaptionClipIds((prev) =>
        prev.length === nextCaptionIds.length && prev.every((id, i) => id === nextCaptionIds[i])
          ? prev
          : nextCaptionIds
      );
      setActiveEffectClipIds((prev) =>
        prev.length === nextEffectIds.length && prev.every((id, i) => id === nextEffectIds[i])
          ? prev
          : nextEffectIds
      );

      for (const nextVideo of nextVideos) {
        const vid = videoRefs.current.get(nextVideo.id);
        if (!vid) continue;
        const elapsedMs = Math.max(0, lookupMs - nextVideo.startMs);
        const desiredSec = (nextVideo.sourceStartMs + elapsedMs) / 1000;
        const driftTolerance = isPlaying ? 0.35 : 0.04;

        if (Math.abs(vid.currentTime - desiredSec) > driftTolerance) {
          if (vid.seeking) {
            pendingVideoSeekRef.current.set(nextVideo.id, desiredSec);
          } else {
            pendingVideoSeekRef.current.delete(nextVideo.id);
            vid.currentTime = desiredSec;
          }
        }
      }
    };

    const tracksById = new Map(project.tracks.map((t) => [t.id, t]));
    const assetsById = new Map(project.assets.map((a) => [a.id, a]));
    for (const layerClip of activeVideoClips) {
      const vid = videoRefs.current.get(layerClip.id);
      if (!vid) continue;
      const track = tracksById.get(layerClip.trackId) ?? null;
      const layerAsset = layerClip.assetId ? assetsById.get(layerClip.assetId) : undefined;
      const trackAudible = track
        ? anyTrackSolo
          ? track.solo && !track.muted
          : !track.muted
        : true;
      vid.muted = !trackAudible || !layerAsset?.hasAudio;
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
    project.assets,
    totalDurationMs,
    activeVideoClips,
    isPlaying,
    anyTrackSolo,
    getCurrentTimeMs,
    subscribeCurrentTime,
  ]);

  const vp = activeVideoClip?.videoProps;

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
      const snapX = Math.abs(latestX) <= 6;
      const snapY = Math.abs(latestY) <= 6;
      if (snapX) latestX = 0;
      if (snapY) latestY = 0;
      setCenterGuides({ x: snapX, y: snapY });
      updateClipProps(clipId, { videoProps: { positionX: latestX, positionY: latestY } }, false);
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setCenterGuides({ x: false, y: false });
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
          {/* Aspect-ratio locked frame */}
          <div
            ref={stageRef}
            style={{ width: stageSize.width, height: stageSize.height }}
            className="relative flex items-center justify-center"
          >
            {/* Clipped media & caption stage */}
            <div
              className="relative flex size-full items-center justify-center overflow-hidden rounded-sm border border-border bg-black transition-shadow"
              onClick={(e) => {
                if (e.target === e.currentTarget) {
                  setEditingCaptionId(null);
                  setCaptionMenuOpenId(null);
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
                  const videoPlayPath = layerAsset.previewPath ?? layerAsset.path;
                  const videoPlaySrc = isTauriRuntime()
                    ? convertFileSrc(videoPlayPath)
                    : videoPlayPath;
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
                          mixBlendMode: (layerVp?.blendMode || "normal") as React.CSSProperties["mixBlendMode"],
                          filter: buildVideoFilterCss(layerVp, Math.min(stageSize.width, stageSize.height)),
                          clipPath: buildVideoCropCss(layerVp),
                          transform: `translate(${layerVp?.positionX ?? 0}px, ${
                            layerVp?.positionY ?? 0
                          }px) scale(${
                            ((layerVp?.scale ?? 100) / 100) * (layerVp?.flipHorizontal ? -1 : 1)
                          }, ${(layerVp?.scale ?? 100) / 100}) rotate(${
                            layerVp?.rotation ?? 0
                          }deg)`,
                          ...buildVideoMaskCss(layerVp, layerSize.width, layerSize.height),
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
                      src={videoPlaySrc}
                      poster={layerAsset.thumbnailDataUrl ?? undefined}
                      playsInline
                      preload="metadata"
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
                      onSeeked={(e) => {
                        const pending = pendingVideoSeekRef.current.get(layerClip.id);
                        if (pending !== undefined) {
                          pendingVideoSeekRef.current.delete(layerClip.id);
                          const vid = e.currentTarget;
                          if (Math.abs(vid.currentTime - pending) > 0.04) {
                            vid.currentTime = pending;
                          }
                        }
                      }}
                      onError={() => setVideoErrorAssetId(layerAsset.id)}
                      onMouseDown={(e) => startMoveDrag(e, layerClip)}
                      style={{
                        width: layerSize.width,
                        height: layerSize.height,
                        opacity: clamp((layerVp?.opacity ?? 100) / 100, 0, 1),
                        mixBlendMode: (layerVp?.blendMode || "normal") as React.CSSProperties["mixBlendMode"],
                        filter: buildVideoFilterCss(layerVp, Math.min(stageSize.width, stageSize.height)),
                        clipPath: buildVideoCropCss(layerVp),
                        transform: `translate(${layerVp?.positionX ?? 0}px, ${
                          layerVp?.positionY ?? 0
                        }px) scale(${
                          ((layerVp?.scale ?? 100) / 100) * (layerVp?.flipHorizontal ? -1 : 1)
                        }, ${(layerVp?.scale ?? 100) / 100}) rotate(${
                          layerVp?.rotation ?? 0
                        }deg)`,
                        ...buildVideoMaskCss(layerVp, layerSize.width, layerSize.height),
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

              {/* Standalone effect overlays (Blur, Pixelate, Grayscale, Sepia, Invert, Vignette, Sharpen) */}
              {activeEffectClips.map((effClip) => {
                const ep = effClip.effectProps;
                if (!ep || ep.blur <= 0) return null;
                const intensity = clamp(ep.blur, 0, 100);
                const stageShort = Math.min(stageSize.width, stageSize.height);
                const overlayStyle: React.CSSProperties = {};
                if (ep.effectType === "blur") {
                  const blurPx = (intensity / 100) * 22 * (stageShort / 720);
                  if (blurPx <= 0.05) return null;
                  const f = `blur(${blurPx.toFixed(1)}px)`;
                  overlayStyle.backdropFilter = f;
                  overlayStyle.WebkitBackdropFilter = f;
                } else if (ep.effectType === "pixelate") {
                  const blurPx = (intensity / 100) * 14 * (stageShort / 720);
                  const f = `blur(${Math.max(1.5, blurPx).toFixed(1)}px) contrast(1.12)`;
                  overlayStyle.backdropFilter = f;
                  overlayStyle.WebkitBackdropFilter = f;
                  overlayStyle.backgroundImage =
                    "linear-gradient(to right, rgba(255,255,255,0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.06) 1px, transparent 1px)";
                  const cell = Math.max(4, Math.round((intensity / 100) * 18));
                  overlayStyle.backgroundSize = `${cell}px ${cell}px`;
                } else if (ep.effectType === "grayscale") {
                  const f = `grayscale(${(intensity / 100).toFixed(2)})`;
                  overlayStyle.backdropFilter = f;
                  overlayStyle.WebkitBackdropFilter = f;
                } else if (ep.effectType === "sepia") {
                  const f = `sepia(${(intensity / 100).toFixed(2)})`;
                  overlayStyle.backdropFilter = f;
                  overlayStyle.WebkitBackdropFilter = f;
                } else if (ep.effectType === "invert") {
                  const f = `invert(${(intensity / 100).toFixed(2)})`;
                  overlayStyle.backdropFilter = f;
                  overlayStyle.WebkitBackdropFilter = f;
                } else if (ep.effectType === "vignette") {
                  const alpha = (intensity / 100) * 0.85;
                  overlayStyle.background = `radial-gradient(circle, rgba(0,0,0,0) 35%, rgba(0,0,0,${alpha.toFixed(
                    2
                  )}) 100%)`;
                } else if (ep.effectType === "sharpen") {
                  const c = 1 + (intensity / 100) * 0.25;
                  const f = `contrast(${c.toFixed(2)}) saturate(1.06)`;
                  overlayStyle.backdropFilter = f;
                  overlayStyle.WebkitBackdropFilter = f;
                } else {
                  return null;
                }
                const maskCss = buildVideoMaskCss(ep, stageSize.width, stageSize.height);
                const isEffSelected = selectedClipId === effClip.id;
                const box =
                  isEffSelected && stageSize.width > 0 && stageSize.height > 0
                    ? getMaskBoundingBox(ep, stageSize.width, stageSize.height)
                    : null;

                const startBoxDrag = (
                  e: React.PointerEvent,
                  mode: "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w"
                ) => {
                  e.stopPropagation();
                  e.preventDefault();
                  const startClientX = e.clientX;
                  const startClientY = e.clientY;
                  const initBox = getMaskBoundingBox(ep, stageSize.width, stageSize.height);
                  const rad = (initBox.rot * Math.PI) / 180;
                  const cosR = Math.cos(rad);
                  const sinR = Math.sin(rad);
                  const initPosX = ep.maskPositionX ?? 0;
                  const initPosY = ep.maskPositionY ?? 0;
                  const nextMaskType =
                    mode !== "move" && (!ep.maskType || ep.maskType === "none")
                      ? "rectangle"
                      : ep.maskType;

                  const computePatch = (clientX: number, clientY: number): Partial<EffectClipProps> => {
                    const rawDx = clientX - startClientX;
                    const rawDy = clientY - startClientY;
                    if (mode === "move") {
                      return {
                        maskPositionX: Math.round(initPosX + rawDx),
                        maskPositionY: Math.round(initPosY + rawDy),
                      };
                    }

                    // Project pointer delta into the rotated mask's local axes
                    const localDx = rawDx * cosR + rawDy * sinR;
                    const localDy = -rawDx * sinR + rawDy * cosR;
                    const hasLeft = mode.includes("w");
                    const hasRight = mode.includes("e");
                    const hasTop = mode.includes("n");
                    const hasBottom = mode.includes("s");

                    let dLeft = hasLeft ? localDx : 0;
                    let dRight = hasRight ? localDx : 0;
                    let dTop = hasTop ? localDy : 0;
                    let dBottom = hasBottom ? localDy : 0;

                    const minPx = 20;
                    if (initBox.boxW + dRight - dLeft < minPx) {
                      if (hasLeft) dLeft = initBox.boxW + dRight - minPx;
                      else dRight = minPx - initBox.boxW + dLeft;
                    }
                    if (initBox.boxH + dBottom - dTop < minPx) {
                      if (hasTop) dTop = initBox.boxH + dBottom - minPx;
                      else dBottom = minPx - initBox.boxH + dTop;
                    }

                    const newW = clamp(initBox.boxW + dRight - dLeft, minPx, stageSize.width * 2);
                    const newH = clamp(initBox.boxH + dBottom - dTop, minPx, stageSize.height * 2);
                    const localCenterShiftX = (dLeft + dRight) / 2;
                    const localCenterShiftY = (dTop + dBottom) / 2;
                    const worldShiftX = localCenterShiftX * cosR - localCenterShiftY * sinR;
                    const worldShiftY = localCenterShiftX * sinR + localCenterShiftY * cosR;

                    return {
                      ...(nextMaskType ? { maskType: nextMaskType } : {}),
                      maskWidth: Number(((newW / stageSize.width) * 100).toFixed(1)),
                      maskHeight: Number(((newH / stageSize.height) * 100).toFixed(1)),
                      maskPositionX: Math.round(initPosX + worldShiftX),
                      maskPositionY: Math.round(initPosY + worldShiftY),
                    };
                  };

                  const onMove = (ev: PointerEvent) => {
                    updateClipProps(
                      effClip.id,
                      { effectProps: computePatch(ev.clientX, ev.clientY) },
                      false
                    );
                  };
                  const onUp = (ev: PointerEvent) => {
                    window.removeEventListener("pointermove", onMove);
                    window.removeEventListener("pointerup", onUp);
                    updateClipProps(
                      effClip.id,
                      { effectProps: computePatch(ev.clientX, ev.clientY) },
                      true
                    );
                  };
                  window.addEventListener("pointermove", onMove);
                  window.addEventListener("pointerup", onUp);
                };

                const HANDLES: {
                  id: "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
                  posClass: string;
                  cursor: string;
                }[] = [
                  { id: "nw", posClass: "-left-1.5 -top-1.5", cursor: "nwse-resize" },
                  { id: "n", posClass: "left-1/2 -top-1.5 -translate-x-1/2", cursor: "ns-resize" },
                  { id: "ne", posClass: "-right-1.5 -top-1.5", cursor: "nesw-resize" },
                  { id: "e", posClass: "-right-1.5 top-1/2 -translate-y-1/2", cursor: "ew-resize" },
                  { id: "se", posClass: "-right-1.5 -bottom-1.5", cursor: "nwse-resize" },
                  { id: "s", posClass: "left-1/2 -bottom-1.5 -translate-x-1/2", cursor: "ns-resize" },
                  { id: "sw", posClass: "-left-1.5 -bottom-1.5", cursor: "nesw-resize" },
                  { id: "w", posClass: "-left-1.5 top-1/2 -translate-y-1/2", cursor: "ew-resize" },
                ];

                return (
                  <div key={effClip.id} className="pointer-events-none absolute inset-0">
                    <div
                      style={{
                        ...overlayStyle,
                        ...maskCss,
                      }}
                      className="pointer-events-none absolute inset-0"
                    />
                    {box && (
                      <div
                        onPointerDown={(e) => startBoxDrag(e, "move")}
                        style={{
                          left: box.cx - box.boxW / 2,
                          top: box.cy - box.boxH / 2,
                          width: box.boxW,
                          height: box.boxH,
                          transform: box.rot ? `rotate(${box.rot}deg)` : undefined,
                        }}
                        className="pointer-events-auto absolute border border-primary/90 bg-transparent cursor-move"
                      >
                        {HANDLES.map((h) => (
                          <div
                            key={h.id}
                            onPointerDown={(e) => startBoxDrag(e, h.id)}
                            style={{ cursor: h.cursor }}
                            className={`absolute size-2.5 rounded-xs border border-primary bg-background shadow-xs ${h.posClass}`}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Caption / Text overlays */}
              {activeCaptionClips.map((capClip) => {
                const capProps = capClip.captionProps;
                if (!capProps) return null;
                if (!showCaptionsOnPreview && !capProps.isText) return null;
                const isCapSelected = selectedClipId === capClip.id;
                const isCapEditing = editingCaptionId === capClip.id;
                const isMenuOpen = captionMenuOpenId === capClip.id;
                const computedFontPx = Math.max(
                  8,
                  Math.round(
                    capProps.fontSize * (stageSize.width / 360) * ((capProps.scale ?? 100) / 100)
                  )
                );
                const shadowText = (() => {
                  const parts: string[] = [];
                  if (capProps.shadowColor) {
                    const rad = ((capProps.shadowAngle ?? -45) * Math.PI) / 180;
                    const dist = capProps.shadowDistance ?? 5;
                    const ox = Math.round(Math.cos(rad) * dist * 10) / 10;
                    const oy = Math.round(-Math.sin(rad) * dist * 10) / 10;
                    const blur = Math.round((capProps.shadowBlur ?? 33) * 0.28 * 10) / 10;
                    parts.push(
                      `${ox}px ${oy}px ${blur}px ${hexToRgba(
                        capProps.shadowColor,
                        capProps.shadowOpacity ?? 90
                      )}`
                    );
                  }
                  if (capProps.glow) {
                    parts.push(`0 0 12px ${capProps.strokeColor || capProps.fillColor || "#FFFFFF"}`);
                  }
                  return parts.length > 0 ? parts.join(", ") : undefined;
                })();

                const startCaptionMove = (e: React.MouseEvent<HTMLDivElement>) => {
                  if (isCapEditing || e.button !== 0) return;
                  if ((e.target as HTMLElement).closest("[data-caption-action]")) return;
                  e.stopPropagation();
                  e.preventDefault();
                  setCaptionMenuOpenId(null);
                  selectClip(capClip.id);

                  const startX = e.clientX;
                  const startY = e.clientY;
                  const origX = capProps.positionX ?? 0;
                  const origY = capProps.positionY ?? 0;
                  const stageRect = stageRef.current?.getBoundingClientRect();
                  const elRect = e.currentTarget.getBoundingClientRect();
                  const origCenterOffsetY = stageRect
                    ? elRect.top + elRect.height / 2 - (stageRect.top + stageRect.height / 2)
                    : 0;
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
                    const snapX = Math.abs(latestX) <= 6;
                    const snapY = Boolean(stageRect) && Math.abs(origCenterOffsetY + dy) <= 6;
                    if (snapX) latestX = 0;
                    if (snapY) latestY = Math.round(origY - origCenterOffsetY);
                    setCenterGuides({ x: snapX, y: snapY });
                    updateClipProps(
                      capClip.id,
                      { captionProps: { positionX: latestX, positionY: latestY } },
                      false
                    );
                  };

                  const onUp = () => {
                    window.removeEventListener("mousemove", onMove);
                    window.removeEventListener("mouseup", onUp);
                    setCenterGuides({ x: false, y: false });
                    if (moved) {
                      updateClipProps(
                        capClip.id,
                        { captionProps: { positionX: latestX, positionY: latestY } },
                        true
                      );
                    }
                  };

                  window.addEventListener("mousemove", onMove);
                  window.addEventListener("mouseup", onUp);
                };

                const startCaptionScale = (e: React.MouseEvent<HTMLDivElement>) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  e.preventDefault();
                  const box = e.currentTarget.parentElement?.getBoundingClientRect();
                  if (!box) return;
                  const cx = box.left + box.width / 2;
                  const cy = box.top + box.height / 2;
                  const startDist = Math.max(12, Math.hypot(e.clientX - cx, e.clientY - cy));
                  const origScale = capProps.scale ?? 100;
                  let latestScale = origScale;

                  const onMove = (ev: MouseEvent) => {
                    const curDist = Math.hypot(ev.clientX - cx, ev.clientY - cy);
                    latestScale = clamp(Math.round(origScale * (curDist / startDist)), 10, 400);
                    setDragReadout(`${latestScale}%`);
                    updateClipProps(capClip.id, { captionProps: { scale: latestScale } }, false);
                  };

                  const onUp = () => {
                    window.removeEventListener("mousemove", onMove);
                    window.removeEventListener("mouseup", onUp);
                    setDragReadout(null);
                    updateClipProps(capClip.id, { captionProps: { scale: latestScale } }, true);
                  };

                  window.addEventListener("mousemove", onMove);
                  window.addEventListener("mouseup", onUp);
                };

                const startCaptionRotate = (e: React.MouseEvent<HTMLButtonElement>) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  e.preventDefault();
                  const box = e.currentTarget.parentElement?.getBoundingClientRect();
                  if (!box) return;
                  const cx = box.left + box.width / 2;
                  const cy = box.top + box.height / 2;
                  const startAngle = Math.atan2(e.clientY - cy, e.clientX - cx);
                  const origRot = capProps.rotation ?? 0;
                  let latestRot = origRot;

                  const onMove = (ev: MouseEvent) => {
                    const curAngle = Math.atan2(ev.clientY - cy, ev.clientX - cx);
                    const deltaDeg = ((curAngle - startAngle) * 180) / Math.PI;
                    latestRot = Math.round(origRot + deltaDeg);
                    if (latestRot > 180) latestRot -= 360;
                    if (latestRot < -180) latestRot += 360;
                    setDragReadout(`${latestRot}°`);
                    updateClipProps(capClip.id, { captionProps: { rotation: latestRot } }, false);
                  };

                  const onUp = () => {
                    window.removeEventListener("mousemove", onMove);
                    window.removeEventListener("mouseup", onUp);
                    setDragReadout(null);
                    updateClipProps(capClip.id, { captionProps: { rotation: latestRot } }, true);
                  };

                  window.addEventListener("mousemove", onMove);
                  window.addEventListener("mouseup", onUp);
                };

                const startCaptionWidthDrag = (
                  e: React.MouseEvent<HTMLDivElement>,
                  side: "left" | "right"
                ) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  e.preventDefault();
                  const box = e.currentTarget.parentElement?.getBoundingClientRect();
                  if (!box) return;
                  const origW = box.width;
                  const startX = e.clientX;
                  const maxW = Math.max(80, stageSize.width - 16);

                  const onMove = (ev: MouseEvent) => {
                    const dx = ev.clientX - startX;
                    const deltaW = side === "right" ? dx * 2 : -dx * 2;
                    const nextW = clamp(Math.round(origW + deltaW), 48, maxW);
                    setCaptionBoxWidths((prev) => ({ ...prev, [capClip.id]: nextW }));
                  };

                  const onUp = () => {
                    window.removeEventListener("mousemove", onMove);
                    window.removeEventListener("mouseup", onUp);
                  };

                  window.addEventListener("mousemove", onMove);
                  window.addEventListener("mouseup", onUp);
                };

                const customBoxWidth = captionBoxWidths[capClip.id];

                return (
                  <div
                    key={capClip.id}
                    onMouseDown={startCaptionMove}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      selectClip(capClip.id);
                      setCaptionMenuOpenId(null);
                      setEditingCaptionId(capClip.id);
                    }}
                    style={{
                      fontFamily: capProps.fontFamily || "Inter",
                      fontSize: `${computedFontPx}px`,
                      textAlign: capProps.alignment,
                      fontWeight: capProps.bold ? 700 : 500,
                      fontStyle: capProps.italic ? "italic" : "normal",
                      textDecoration: capProps.underline ? "underline" : "none",
                      textTransform: capProps.uppercase ? "uppercase" : "none",
                      color: capProps.fillColor || "#FFFFFF",
                      backgroundColor: capProps.backgroundColor
                        ? hexToRgba(capProps.backgroundColor, capProps.backgroundOpacity ?? 100)
                        : "transparent",
                      WebkitTextStroke:
                        capProps.strokeColor && capProps.strokeWidth > 0
                          ? `${capProps.strokeWidth}px ${capProps.strokeColor}`
                          : undefined,
                      paintOrder: "stroke fill",
                      textShadow: shadowText,
                      letterSpacing: capProps.letterSpacing
                        ? `${capProps.letterSpacing}px`
                        : undefined,
                      lineHeight: capProps.lineSpacing
                        ? `${Math.max(0.8, 1.3 + capProps.lineSpacing * 0.04)}`
                        : undefined,
                      opacity: clamp((capProps.opacity ?? 100) / 100, 0, 1),
                      width: customBoxWidth ? `${customBoxWidth}px` : undefined,
                      transform: `translate(${capProps.positionX ?? 0}px, ${capProps.positionY ?? 0}px) rotate(${capProps.rotation ?? 0}deg)`,
                    }}
                    className={cn(
                      "absolute right-0 left-0 mx-auto z-20 rounded px-2.5 py-1 whitespace-pre-wrap break-words select-none",
                      capProps.verticalAlignment === "top"
                        ? "top-6"
                        : capProps.verticalAlignment === "middle"
                          ? "top-0 bottom-0 my-auto h-fit"
                          : "bottom-6",
                      !customBoxWidth && "w-fit max-w-[calc(100%-32px)]",
                      isCapEditing ? "cursor-text" : "cursor-move",
                      isCapSelected && "border border-primary"
                    )}
                  >
                    {isCapEditing ? (
                      <textarea
                        autoFocus
                        rows={Math.max(1, (capProps.text || "").split("\n").length)}
                        value={capProps.text}
                        onChange={(e) =>
                          updateClipProps(
                            capClip.id,
                            { captionProps: { text: e.target.value } },
                            true
                          )
                        }
                        onBlur={() => setEditingCaptionId(null)}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === "Escape") {
                            setEditingCaptionId(null);
                          }
                        }}
                        style={{ textAlign: capProps.alignment }}
                        className="w-full resize-none bg-transparent outline-none"
                      />
                    ) : (
                      capProps.text
                    )}

                    {/* Text bounding box handles & floating action pill */}
                    {isCapSelected && !isCapEditing && (
                      <>
                        <div
                          data-caption-action="true"
                          onMouseDown={startCaptionScale}
                          className="absolute -top-1.5 -left-1.5 size-2.5 rounded-full border border-primary bg-card shadow-xs cursor-nwse-resize"
                        />
                        <div
                          data-caption-action="true"
                          onMouseDown={startCaptionScale}
                          className="absolute -top-1.5 -right-1.5 size-2.5 rounded-full border border-primary bg-card shadow-xs cursor-nesw-resize"
                        />
                        <div
                          data-caption-action="true"
                          onMouseDown={startCaptionScale}
                          className="absolute -bottom-1.5 -left-1.5 size-2.5 rounded-full border border-primary bg-card shadow-xs cursor-nesw-resize"
                        />
                        <div
                          data-caption-action="true"
                          onMouseDown={startCaptionScale}
                          className="absolute -right-1.5 -bottom-1.5 size-2.5 rounded-full border border-primary bg-card shadow-xs cursor-nwse-resize"
                        />
                        <div
                          data-caption-action="true"
                          onMouseDown={(e) => startCaptionWidthDrag(e, "left")}
                          className="absolute top-1/2 -left-1 h-3 w-1.5 -translate-y-1/2 rounded-full border border-primary bg-card cursor-ew-resize"
                        />
                        <div
                          data-caption-action="true"
                          onMouseDown={(e) => startCaptionWidthDrag(e, "right")}
                          className="absolute top-1/2 -right-1 h-3 w-1.5 -translate-y-1/2 rounded-full border border-primary bg-card cursor-ew-resize"
                        />

                        <button
                          type="button"
                          data-caption-action="true"
                          aria-label="Rotate text"
                          onMouseDown={startCaptionRotate}
                          className="absolute -bottom-8 left-1/2 flex size-5 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-md hover:bg-muted cursor-grab active:cursor-grabbing"
                        >
                          <RefreshCwIcon className="size-3" />
                        </button>

                        {/* Top floating mini-toolbar */}
                        <div
                          data-caption-action="true"
                          className="absolute -top-9 left-1/2 z-30 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border border-border bg-card/95 p-0.5 text-foreground shadow-md"
                        >
                          <button
                            type="button"
                            aria-label="Duplicate text"
                            onClick={(e) => {
                              e.stopPropagation();
                              duplicateClip(capClip.id);
                              setCaptionMenuOpenId(null);
                            }}
                            className="flex size-6 items-center justify-center rounded-md hover:bg-muted cursor-pointer"
                          >
                            <CopyPlusIcon className="size-3.5" />
                          </button>
                          <div className="h-3.5 w-px bg-border" />
                          <button
                            type="button"
                            aria-label="More text actions"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCaptionMenuOpenId((curr) =>
                                curr === capClip.id ? null : capClip.id
                              );
                            }}
                            className="flex size-6 items-center justify-center rounded-md hover:bg-muted cursor-pointer"
                          >
                            <MoreHorizontalIcon className="size-3.5" />
                          </button>

                          {isMenuOpen && (
                            <div
                              role="menu"
                              onClick={(e) => e.stopPropagation()}
                              className="absolute top-8 left-1/2 z-40 w-48 -translate-x-1/2 rounded-xl border border-border bg-card p-1 text-xs font-medium text-foreground shadow-xl"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  copyClip(capClip.id);
                                  setCaptionMenuOpenId(null);
                                }}
                                className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 hover:bg-muted cursor-pointer"
                              >
                                <span className="flex items-center gap-2">
                                  <CopyIcon className="size-3.5" />
                                  <span>Copy</span>
                                </span>
                                <span className="text-[10px] text-muted-foreground">Ctrl C</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  cutClip(capClip.id);
                                  setCaptionMenuOpenId(null);
                                }}
                                className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 hover:bg-muted cursor-pointer"
                              >
                                <span className="flex items-center gap-2">
                                  <ScissorsIcon className="size-3.5" />
                                  <span>Cut</span>
                                </span>
                                <span className="text-[10px] text-muted-foreground">Ctrl X</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                disabled={!hasClipboardClip}
                                onClick={() => {
                                  pasteClip(capClip.startMs + capClip.durationMs);
                                  setCaptionMenuOpenId(null);
                                }}
                                className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 hover:bg-muted disabled:opacity-40 cursor-pointer disabled:cursor-default"
                              >
                                <span className="flex items-center gap-2">
                                  <ClipboardPasteIcon className="size-3.5" />
                                  <span>Paste</span>
                                </span>
                                <span className="text-[10px] text-muted-foreground">Ctrl V</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  duplicateClip(capClip.id);
                                  setCaptionMenuOpenId(null);
                                }}
                                className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 hover:bg-muted cursor-pointer"
                              >
                                <span className="flex items-center gap-2">
                                  <CopyPlusIcon className="size-3.5" />
                                  <span>Duplicate</span>
                                </span>
                                <span className="text-[10px] text-muted-foreground">Ctrl D</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  deleteClip(capClip.id);
                                  setCaptionMenuOpenId(null);
                                }}
                                className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-destructive hover:bg-destructive/10 cursor-pointer"
                              >
                                <span className="flex items-center gap-2">
                                  <Trash2Icon className="size-3.5" />
                                  <span>Delete</span>
                                </span>
                                <span className="text-[10px] text-muted-foreground">Backspace</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}

              {/* Center snap guide lines */}
              {centerGuides.x && (
                <div className="pointer-events-none absolute top-0 bottom-0 left-1/2 z-25 -translate-x-1/2 border-l border-dashed border-primary" />
              )}
              {centerGuides.y && (
                <div className="pointer-events-none absolute top-1/2 right-0 left-0 z-25 -translate-y-1/2 border-t border-primary" />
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
                  className="pointer-events-auto relative border-2 border-ring cursor-move"
                  onMouseDown={startMoveDrag}
                >
                  {/* Top-left scale handle */}
                  <div
                    role="slider"
                    aria-label="Scale top left"
                    aria-valuenow={Math.round(vp.scale)}
                    onMouseDown={startScaleDrag}
                    className="absolute -top-1.5 -left-1.5 size-3 rounded-full border border-ring bg-card shadow-sm cursor-nwse-resize"
                  />
                  {/* Top-right scale handle */}
                  <div
                    role="slider"
                    aria-label="Scale top right"
                    aria-valuenow={Math.round(vp.scale)}
                    onMouseDown={startScaleDrag}
                    className="absolute -top-1.5 -right-1.5 size-3 rounded-full border border-ring bg-card shadow-sm cursor-nesw-resize"
                  />
                  {/* Bottom-left scale handle */}
                  <div
                    role="slider"
                    aria-label="Scale bottom left"
                    aria-valuenow={Math.round(vp.scale)}
                    onMouseDown={startScaleDrag}
                    className="absolute -bottom-1.5 -left-1.5 size-3 rounded-full border border-ring bg-card shadow-sm cursor-nesw-resize"
                  />
                  {/* Bottom-right scale handle */}
                  <div
                    role="slider"
                    aria-label="Scale bottom right"
                    aria-valuenow={Math.round(vp.scale)}
                    onMouseDown={startScaleDrag}
                    className="absolute -right-1.5 -bottom-1.5 size-3 rounded-full border border-ring bg-card shadow-sm cursor-nwse-resize"
                  />

                  {/* Bottom rotate handle */}
                  <button
                    type="button"
                    aria-label="Rotate media"
                    onMouseDown={startRotateDrag}
                    className="absolute -bottom-9 left-1/2 flex size-6 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-md hover:bg-muted cursor-grab active:cursor-grabbing"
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

            {/* Reverse progress badge on preview */}
            {reverseProgress &&
              activeVideoClips.some((c) => c.id === reverseProgress.clipId) && (
                <div className="pointer-events-none absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-card/90 px-3 py-1 text-[11px] font-medium text-foreground shadow-md">
                  <Loader2Icon className="size-3 animate-spin text-primary" />
                  <span className="tabular-timecode">
                    Reversing {Math.round(reverseProgress.percent)}%
                  </span>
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
