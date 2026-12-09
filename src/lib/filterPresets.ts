export type FilterCategory =
  | "All"
  | "Cinematic"
  | "Warm"
  | "Cool"
  | "Vintage"
  | "B&W"
  | "Vivid";

export interface FilterPreset {
  id: string;
  name: string;
  category: Exclude<FilterCategory, "All">;
  brightness: number;
  contrast: number;
  saturation: number;
  temperature: number;
  blur?: number;
}

export const FILTER_CATEGORIES: FilterCategory[] = [
  "All",
  "Cinematic",
  "Warm",
  "Cool",
  "Vintage",
  "B&W",
  "Vivid",
];

export const FILTER_PRESETS: FilterPreset[] = [
  // Cinematic
  {
    id: "cinematic-teal-orange",
    name: "Teal & Orange",
    category: "Cinematic",
    brightness: -4,
    contrast: 22,
    saturation: 18,
    temperature: -18,
  },
  {
    id: "cinematic-blockbuster",
    name: "Blockbuster",
    category: "Cinematic",
    brightness: -6,
    contrast: 28,
    saturation: 12,
    temperature: -12,
  },
  {
    id: "cinematic-moody-dark",
    name: "Moody Dark",
    category: "Cinematic",
    brightness: -16,
    contrast: 26,
    saturation: -22,
    temperature: -10,
  },
  {
    id: "cinematic-cyber-night",
    name: "Cyber Night",
    category: "Cinematic",
    brightness: -10,
    contrast: 30,
    saturation: 32,
    temperature: -38,
  },
  {
    id: "cinematic-drama",
    name: "Drama",
    category: "Cinematic",
    brightness: -8,
    contrast: 34,
    saturation: -12,
    temperature: 6,
  },
  {
    id: "cinematic-thriller",
    name: "Thriller",
    category: "Cinematic",
    brightness: -14,
    contrast: 24,
    saturation: -35,
    temperature: -25,
  },

  // Warm
  {
    id: "warm-golden-hour",
    name: "Golden Hour",
    category: "Warm",
    brightness: 8,
    contrast: 10,
    saturation: 20,
    temperature: 42,
  },
  {
    id: "warm-sunset",
    name: "Warm Sunset",
    category: "Warm",
    brightness: 4,
    contrast: 16,
    saturation: 28,
    temperature: 54,
  },
  {
    id: "warm-honey",
    name: "Honey",
    category: "Warm",
    brightness: 10,
    contrast: 6,
    saturation: 14,
    temperature: 34,
  },
  {
    id: "warm-autumn",
    name: "Autumn",
    category: "Warm",
    brightness: -2,
    contrast: 14,
    saturation: 22,
    temperature: 46,
  },
  {
    id: "warm-amber-glow",
    name: "Amber Glow",
    category: "Warm",
    brightness: 6,
    contrast: 12,
    saturation: 10,
    temperature: 62,
  },

  // Cool
  {
    id: "cool-arctic",
    name: "Arctic",
    category: "Cool",
    brightness: 6,
    contrast: 12,
    saturation: -10,
    temperature: -48,
  },
  {
    id: "cool-crisp-morning",
    name: "Crisp Morning",
    category: "Cool",
    brightness: 10,
    contrast: 14,
    saturation: 8,
    temperature: -28,
  },
  {
    id: "cool-moonlight",
    name: "Moonlight",
    category: "Cool",
    brightness: -14,
    contrast: 18,
    saturation: -24,
    temperature: -55,
  },
  {
    id: "cool-ocean",
    name: "Ocean Blue",
    category: "Cool",
    brightness: 0,
    contrast: 16,
    saturation: 18,
    temperature: -42,
  },
  {
    id: "cool-slate",
    name: "Slate",
    category: "Cool",
    brightness: -4,
    contrast: 10,
    saturation: -32,
    temperature: -30,
  },

  // Vintage
  {
    id: "vintage-70s",
    name: "Vintage 70s",
    category: "Vintage",
    brightness: 4,
    contrast: -8,
    saturation: -18,
    temperature: 38,
  },
  {
    id: "vintage-kodak",
    name: "Kodak Warm",
    category: "Vintage",
    brightness: 6,
    contrast: 14,
    saturation: 12,
    temperature: 32,
  },
  {
    id: "vintage-faded-film",
    name: "Faded Film",
    category: "Vintage",
    brightness: 10,
    contrast: -18,
    saturation: -26,
    temperature: 16,
  },
  {
    id: "vintage-sepia",
    name: "Sepia Tone",
    category: "Vintage",
    brightness: 2,
    contrast: 8,
    saturation: -55,
    temperature: 72,
  },
  {
    id: "vintage-matte-retro",
    name: "Matte Retro",
    category: "Vintage",
    brightness: 8,
    contrast: -14,
    saturation: -12,
    temperature: 24,
  },

  // B&W
  {
    id: "bw-classic",
    name: "Classic B&W",
    category: "B&W",
    brightness: 2,
    contrast: 16,
    saturation: -100,
    temperature: 0,
  },
  {
    id: "bw-high-contrast",
    name: "High Contrast",
    category: "B&W",
    brightness: -4,
    contrast: 45,
    saturation: -100,
    temperature: 0,
  },
  {
    id: "bw-soft-mono",
    name: "Soft Mono",
    category: "B&W",
    brightness: 10,
    contrast: -8,
    saturation: -100,
    temperature: 0,
  },
  {
    id: "bw-silverscreen",
    name: "Silverscreen",
    category: "B&W",
    brightness: 4,
    contrast: 28,
    saturation: -100,
    temperature: 14,
  },

  // Vivid
  {
    id: "vivid-pop",
    name: "Vivid Pop",
    category: "Vivid",
    brightness: 6,
    contrast: 20,
    saturation: 45,
    temperature: 6,
  },
  {
    id: "vivid-fresh-bright",
    name: "Fresh Bright",
    category: "Vivid",
    brightness: 16,
    contrast: 10,
    saturation: 24,
    temperature: 4,
  },
  {
    id: "vivid-pastel-soft",
    name: "Pastel Soft",
    category: "Vivid",
    brightness: 14,
    contrast: -10,
    saturation: 16,
    temperature: 12,
  },
  {
    id: "vivid-dreamy-glow",
    name: "Dreamy Glow",
    category: "Vivid",
    brightness: 12,
    contrast: -4,
    saturation: 18,
    temperature: 18,
    blur: 6,
  },
  {
    id: "vivid-punch",
    name: "Color Punch",
    category: "Vivid",
    brightness: 2,
    contrast: 26,
    saturation: 56,
    temperature: 0,
  },
];

export function buildPresetPreviewCss(preset: Pick<FilterPreset, "brightness" | "contrast" | "saturation" | "temperature" | "blur">): string {
  const parts: string[] = [];
  if (preset.brightness !== 0) parts.push(`brightness(${(1 + preset.brightness / 100).toFixed(2)})`);
  if (preset.contrast !== 0) parts.push(`contrast(${(1 + preset.contrast / 100).toFixed(2)})`);
  if (preset.saturation !== 0) parts.push(`saturate(${(1 + preset.saturation / 100).toFixed(2)})`);
  if (preset.temperature > 0) parts.push(`sepia(${(preset.temperature / 200).toFixed(2)})`);
  if (preset.temperature < 0) parts.push(`hue-rotate(${(preset.temperature * 0.25).toFixed(1)}deg)`);
  if ((preset.blur ?? 0) > 0) parts.push(`blur(${(((preset.blur ?? 0) / 100) * 6).toFixed(1)}px)`);
  return parts.join(" ") || "none";
}
