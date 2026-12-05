import type { CaptionClipProps } from "@/bindings/CaptionClipProps";

export interface CaptionStylePreset {
  id: string;
  label: string;
  isNone?: boolean;
  fillColor: string;
  strokeColor: string | null;
  strokeWidth: number;
  backgroundColor: string | null;
  shadowColor: string | null;
  glow: boolean;
  bold?: boolean;
}

export const CAPTION_STYLE_PRESETS: CaptionStylePreset[] = [
  {
    id: "none",
    label: "None",
    isNone: true,
    fillColor: "#FFFFFF",
    strokeColor: null,
    strokeWidth: 2,
    backgroundColor: null,
    shadowColor: null,
    glow: false,
  },
  {
    id: "black-pill",
    label: "Dark Pill",
    fillColor: "#FFFFFF",
    strokeColor: null,
    strokeWidth: 0,
    backgroundColor: "#111827",
    shadowColor: null,
    glow: false,
    bold: true,
  },
  {
    id: "white-pill",
    label: "Light Pill",
    fillColor: "#111827",
    strokeColor: null,
    strokeWidth: 0,
    backgroundColor: "#FFFFFF",
    shadowColor: null,
    glow: false,
    bold: true,
  },
  {
    id: "white-black-outline",
    label: "Bold Outline",
    fillColor: "#FFFFFF",
    strokeColor: "#111827",
    strokeWidth: 3,
    backgroundColor: null,
    shadowColor: null,
    glow: false,
    bold: true,
  },
  {
    id: "clean-shadow",
    label: "Soft Shadow",
    fillColor: "#111827",
    strokeColor: null,
    strokeWidth: 0,
    backgroundColor: null,
    shadowColor: "#94A3B8",
    glow: false,
    bold: true,
  },
  {
    id: "purple-pill",
    label: "Violet Pill",
    fillColor: "#FFFFFF",
    strokeColor: null,
    strokeWidth: 0,
    backgroundColor: "#7C3AED",
    shadowColor: null,
    glow: false,
    bold: true,
  },
  {
    id: "yellow-pill",
    label: "Amber Pill",
    fillColor: "#111827",
    strokeColor: null,
    strokeWidth: 0,
    backgroundColor: "#FACC15",
    shadowColor: null,
    glow: false,
    bold: true,
  },
  {
    id: "blue-outline",
    label: "Indigo Outline",
    fillColor: "#93C5FD",
    strokeColor: "#1D4ED8",
    strokeWidth: 2,
    backgroundColor: null,
    shadowColor: null,
    glow: true,
    bold: true,
  },
  {
    id: "double-outline",
    label: "Crisp Stroke",
    fillColor: "#FFFFFF",
    strokeColor: "#0F172A",
    strokeWidth: 2,
    backgroundColor: null,
    shadowColor: "#334155",
    glow: false,
    bold: true,
  },
  {
    id: "mint-dark-pill",
    label: "Mint Dark",
    fillColor: "#34D399",
    strokeColor: null,
    strokeWidth: 0,
    backgroundColor: "#0F172A",
    shadowColor: null,
    glow: false,
    bold: true,
  },
  {
    id: "pink-neon",
    label: "Rose Glow",
    fillColor: "#FFFFFF",
    strokeColor: "#EC4899",
    strokeWidth: 2,
    backgroundColor: null,
    shadowColor: "#F472B6",
    glow: true,
    bold: true,
  },
  {
    id: "emerald-shadow",
    label: "Emerald Pop",
    fillColor: "#111827",
    strokeColor: null,
    strokeWidth: 0,
    backgroundColor: null,
    shadowColor: "#10B981",
    glow: false,
    bold: true,
  },
  {
    id: "sunset-glow",
    label: "Sunset",
    fillColor: "#FBBF24",
    strokeColor: "#DC2626",
    strokeWidth: 1,
    backgroundColor: null,
    shadowColor: "#F59E0B",
    glow: true,
    bold: true,
  },
  {
    id: "gold-outline",
    label: "Gold Outline",
    fillColor: "#FACC15",
    strokeColor: "#111827",
    strokeWidth: 3,
    backgroundColor: null,
    shadowColor: null,
    glow: false,
    bold: true,
  },
  {
    id: "sky-glow",
    label: "Sky Glow",
    fillColor: "#E0F2FE",
    strokeColor: "#0284C7",
    strokeWidth: 2,
    backgroundColor: null,
    shadowColor: "#38BDF8",
    glow: true,
    bold: true,
  },
];

export function hexToRgba(hex: string, opacityPercent: number): string {
  const clean = hex.replace("#", "").trim();
  const alpha = Math.min(1, Math.max(0, opacityPercent / 100));
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return hex;
}

export function createDefaultCaptionProps(text = "Caption"): CaptionClipProps {
  return {
    text,
    fontSize: 28,
    alignment: "center",
    fontFamily: "Inter",
    bold: false,
    italic: false,
    underline: false,
    uppercase: false,
    fillColor: "#FFFFFF",
    strokeColor: null,
    strokeWidth: 2,
    backgroundColor: null,
    shadowColor: null,
    backgroundOpacity: 100,
    shadowOpacity: 90,
    shadowBlur: 33,
    shadowDistance: 5,
    shadowAngle: -45,
    glow: false,
    opacity: 100,
    scale: 100,
    positionX: 0,
    positionY: 0,
    rotation: 0,
    presetId: null,
    voiceProfileId: null,
    isText: false,
    letterSpacing: 0,
    lineSpacing: 0,
    verticalAlignment: "bottom",
  };
}
