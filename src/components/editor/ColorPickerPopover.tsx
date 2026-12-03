import { useState } from "react";
import { PipetteIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const RECOMMENDED_COLORS = [
  // Row 1: Light / Pastel
  "#FFFFFF",
  "#F5B7B1",
  "#F9C6D9",
  "#FDE7AF",
  "#BCEEB7",
  "#A9C6FA",
  "#D4BBFC",
  // Row 2: Vibrant
  "#737373",
  "#E5534B",
  "#EC4899",
  "#F59E0B",
  "#22C55E",
  "#4F86F7",
  "#9353F7",
  // Row 3: Deep / Dark
  "#111827",
  "#B91C1C",
  "#9D174D",
  "#92400E",
  "#14532D",
  "#1E3A8A",
  "#5B21B6",
];

interface EyeDropperResult {
  sRGBHex: string;
}

interface EyeDropperConstructor {
  new (): { open: () => Promise<EyeDropperResult> };
}

interface ColorPickerPopoverProps {
  label: string;
  color: string | null;
  defaultColor: string;
  allowDisable?: boolean;
  onChange: (next: string | null) => void;
}

export function ColorPickerPopover({
  label,
  color,
  defaultColor,
  allowDisable = true,
  onChange,
}: ColorPickerPopoverProps) {
  const [recents, setRecents] = useState<string[]>(["#000000"]);
  const enabled = color !== null;

  const pickColor = (hex: string) => {
    const normalized = hex.toUpperCase();
    onChange(normalized);
    setRecents((prev) => {
      const next = [normalized, ...prev.filter((c) => c.toUpperCase() !== normalized)];
      return next.slice(0, 4);
    });
  };

  const handleEyedropper = async () => {
    const EyeDropperApi = (window as unknown as { EyeDropper?: EyeDropperConstructor }).EyeDropper;
    if (!EyeDropperApi) return;
    try {
      const result = await new EyeDropperApi().open();
      if (result?.sRGBHex) {
        pickColor(result.sRGBHex);
      }
    } catch {
      // User cancelled eyedropper
    }
  };

  const supportsEyedropper = typeof window !== "undefined" && "EyeDropper" in window;

  return (
    <Popover>
      <PopoverTrigger asChild>
        {enabled ? (
          <button
            type="button"
            aria-label={`${label} color`}
            className="flex size-6 items-center justify-center rounded border border-input p-0.5 transition-shadow hover:ring-2 hover:ring-ring/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
          >
            <span className="size-full rounded-[2px]" style={{ backgroundColor: color }} />
          </button>
        ) : (
          <button
            type="button"
            aria-label={`Select ${label} color`}
            className="relative flex size-6 items-center justify-center overflow-hidden rounded border border-border bg-card text-muted-foreground hover:border-input focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
          >
            <span className="h-[1px] w-7 -rotate-45 bg-muted-foreground/70" />
          </button>
        )}
      </PopoverTrigger>

      <PopoverContent className="w-64 p-3">
        {/* Header */}
        <div className="flex items-center gap-2.5 border-b border-border pb-2.5">
          <div
            className="relative flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border"
            style={{ backgroundColor: enabled ? color : "transparent" }}
          >
            {!enabled && <span className="h-[1px] w-7 -rotate-45 bg-muted-foreground/70" />}
          </div>
          <span className="text-xs font-semibold text-foreground">{label}</span>
        </div>

        {/* Recents */}
        <div className="mt-2.5 flex flex-col gap-1.5">
          <span className="text-[11px] font-medium text-muted-foreground">Recents</span>
          <div className="flex items-center gap-1.5">
            {/* None / Clear */}
            <button
              type="button"
              aria-label={allowDisable ? `Clear ${label}` : `Reset ${label}`}
              onClick={() => onChange(allowDisable ? null : defaultColor)}
              className={cn(
                "relative flex size-7 items-center justify-center overflow-hidden rounded-md border bg-card hover:border-ring cursor-pointer",
                !enabled ? "border-ring ring-1 ring-ring/40" : "border-border"
              )}
            >
              <span className="h-[1px] w-8 -rotate-45 bg-muted-foreground/70" />
            </button>

            {/* Eyedropper */}
            <button
              type="button"
              aria-label="Pick color from screen"
              disabled={!supportsEyedropper}
              onClick={() => void handleEyedropper()}
              className="flex size-7 items-center justify-center rounded-md border border-border bg-card text-foreground hover:border-ring disabled:opacity-40 cursor-pointer"
            >
              <PipetteIcon className="size-3.5" />
            </button>

            {/* Spectrum Color Wheel */}
            <label
              aria-label="Custom color spectrum"
              className="relative flex size-7 items-center justify-center overflow-hidden rounded-md border border-border cursor-pointer hover:border-ring"
              style={{
                background:
                  "conic-gradient(from 0deg, #ef4444, #f59e0b, #22c55e, #06b6d4, #3b82f6, #a855f7, #ef4444)",
              }}
            >
              <input
                type="color"
                value={color || defaultColor}
                onChange={(e) => pickColor(e.target.value)}
                className="absolute inset-0 opacity-0 cursor-pointer"
              />
            </label>

            {/* Recent Swatches */}
            {recents.map((hex) => (
              <button
                key={hex}
                type="button"
                aria-label={`Recent color ${hex}`}
                onClick={() => pickColor(hex)}
                style={{ backgroundColor: hex }}
                className={cn(
                  "size-7 rounded-md border transition-transform hover:scale-105 cursor-pointer",
                  color?.toUpperCase() === hex.toUpperCase()
                    ? "border-ring ring-2 ring-ring/40"
                    : "border-border"
                )}
              />
            ))}
          </div>
        </div>

        {/* Recommended */}
        <div className="mt-3 flex flex-col gap-1.5">
          <span className="text-[11px] font-medium text-muted-foreground">Recommended</span>
          <div className="grid grid-cols-7 gap-1.5">
            {RECOMMENDED_COLORS.map((hex) => {
              const isSelected = color?.toUpperCase() === hex.toUpperCase();
              return (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Color ${hex}`}
                  onClick={() => pickColor(hex)}
                  style={{ backgroundColor: hex }}
                  className={cn(
                    "size-7 rounded-md border transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                    isSelected ? "border-ring ring-2 ring-ring/50" : "border-border/80"
                  )}
                />
              );
            })}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
