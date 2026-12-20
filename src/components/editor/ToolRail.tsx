import React from "react";
import {
  CaptionsIcon,
  FilmIcon,
  MusicIcon,
  ScrollTextIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  TypeIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { getUiStrings } from "@/lib/i18n";
import { useEditor, type ToolTab } from "@/store/editorStore";

const TOOLS: { id: ToolTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "media", label: "Media", icon: FilmIcon },
  { id: "audio", label: "Audio", icon: MusicIcon },
  { id: "text", label: "Text", icon: TypeIcon },
  { id: "captions", label: "Captions", icon: CaptionsIcon },
  { id: "effects", label: "Effects", icon: SparklesIcon },
  { id: "transcript", label: "Transcript", icon: ScrollTextIcon },
  { id: "filters", label: "Filters", icon: SlidersHorizontalIcon },
];

interface ToolRailProps {
  onSelectTool?: (tool: ToolTab) => void;
}

export function ToolRail({ onSelectTool }: ToolRailProps) {
  const { activeTool, setActiveTool, uiLanguage } = useEditor();
  const t = getUiStrings(uiLanguage);

  return (
    <nav
      aria-label="Editor tools"
      className="flex w-16 shrink-0 flex-col items-center gap-1 border-r border-border bg-card py-2"
    >
      {TOOLS.map((tool) => {
        const Icon = tool.icon;
        const isActive = activeTool === tool.id;
        return (
          <button
            key={tool.id}
            type="button"
            aria-pressed={isActive}
            onClick={() => {
              setActiveTool(tool.id);
              onSelectTool?.(tool.id);
            }}
            className={cn(
              "flex w-14 flex-col items-center justify-center gap-1 rounded-md py-2 text-[10px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
              isActive
                ? "bg-accent text-accent-foreground ring-1 ring-ring/40"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <Icon className="size-4" />
            <span>{t[tool.id]}</span>
          </button>
        );
      })}
    </nav>
  );
}
