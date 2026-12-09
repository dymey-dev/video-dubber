import { useEffect, useRef, useState } from "react";
import {
  ChevronDownIcon,
  DownloadIcon,
  FilePlus2Icon,
  FolderOpenIcon,
  HandIcon,
  LayersIcon,
  MousePointer2Icon,
  Redo2Icon,
  SaveIcon,
  Undo2Icon,
} from "lucide-react";
import appIcon from "../../../src-tauri/icons/64x64.png";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ExportPopover } from "@/components/editor/ExportDialog";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useEditor } from "@/store/editorStore";

export function TopBar() {
  const {
    project,
    setProjectName,
    newProject,
    openProject,
    saveProject,
    undo,
    redo,
    canUndo,
    canRedo,
    hasPlayableMedia,
    hasAnyPlayableMedia,
    createTimeline,
    canvasTool,
    setCanvasTool,
    canvasZoom,
    setCanvasZoom,
    setCanvasPan,
  } = useEditor();

  const [draftName, setDraftName] = useState(project.name);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const zoomMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!zoomMenuOpen) return;
    const onDown = (ev: MouseEvent) => {
      if (zoomMenuRef.current && !zoomMenuRef.current.contains(ev.target as Node)) {
        setZoomMenuOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setZoomMenuOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [zoomMenuOpen]);

  useEffect(() => {
    setDraftName(project.name);
  }, [project.name]);

  const commitName = () => {
    const trimmed = draftName.trim();
    if (trimmed && trimmed !== project.name) {
      setProjectName(trimmed);
    } else {
      setDraftName(project.name);
    }
  };

  return (
    <header className="flex h-11 w-full shrink-0 items-center justify-between border-b border-border bg-card px-3">
      {/* Left: Brand + Project Menu + Editable Project Name */}
      <div className="flex items-center gap-2 min-w-0">
        <div className="flex items-center gap-1.5 pr-1">
          <img
            src={appIcon}
            alt="Cutline"
            className="size-6 rounded-md object-contain"
            draggable={false}
          />
          <span className="text-xs font-semibold tracking-tight text-foreground hidden sm:inline">
            Cutline
          </span>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs">
              Project
              <ChevronDownIcon className="size-3 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => void newProject()}>
                <FilePlus2Icon />
                New Project
              </DropdownMenuItem>
              <DropdownMenuItem onClick={createTimeline}>
                <LayersIcon />
                New Timeline
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void openProject()}>
                <FolderOpenIcon />
                Open Project...
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => void saveProject(false)}>
                <SaveIcon />
                Save Project
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void saveProject(true)}>
                <SaveIcon />
                Save Project As...
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <Input
          aria-label="Project name"
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commitName();
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              setDraftName(project.name);
              e.currentTarget.blur();
            }
          }}
          className="h-7 w-44 border-transparent bg-transparent px-2 text-xs font-medium hover:border-border focus-visible:border-input focus-visible:bg-card"
        />
      </div>

      {/* Center: Canvas Tools + Undo / Redo */}
      <div className="flex items-center gap-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Move tool (V)"
              aria-pressed={canvasTool === "move"}
              onClick={() => setCanvasTool((curr) => (curr === "move" ? "none" : "move"))}
              className={cn(
                "flex size-7 items-center justify-center rounded-md transition-colors cursor-pointer",
                canvasTool === "move"
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              <MousePointer2Icon className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent>Move (V)</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Hand tool (H)"
              aria-pressed={canvasTool === "hand"}
              onClick={() => setCanvasTool((curr) => (curr === "hand" ? "none" : "hand"))}
              className={cn(
                "flex size-7 items-center justify-center rounded-md transition-colors cursor-pointer",
                canvasTool === "hand"
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              <HandIcon className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent>Hand tool (H)</TooltipContent>
        </Tooltip>

        <div ref={zoomMenuRef} className="relative">
          <button
            type="button"
            aria-label="Preview canvas zoom"
            aria-expanded={zoomMenuOpen}
            onClick={() => setZoomMenuOpen((v) => !v)}
            className={cn(
              "flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors cursor-pointer tabular-timecode",
              zoomMenuOpen
                ? "bg-accent text-accent-foreground"
                : "text-foreground hover:bg-muted"
            )}
          >
            <span>{canvasZoom}%</span>
            <ChevronDownIcon className="size-3 text-muted-foreground" />
          </button>

          {zoomMenuOpen && (
            <div className="absolute top-9 left-0 z-50 w-56 rounded-xl border border-border bg-popover p-2.5 text-xs text-popover-foreground shadow-xl">
              <div className="mb-2 flex flex-col gap-2">
                <span className="text-[11px] font-medium text-muted-foreground">Size</span>
                <div className="flex items-center gap-2.5">
                  <Slider
                    aria-label="Canvas zoom size"
                    className="flex-1"
                    min={25}
                    max={300}
                    step={5}
                    value={[canvasZoom]}
                    onValueChange={([v]) => setCanvasZoom(v)}
                  />
                  <span className="w-12 rounded-md border border-border bg-muted/60 py-1 text-center tabular-timecode text-[11px] font-medium text-foreground">
                    {canvasZoom}%
                  </span>
                </div>
              </div>

              <div className="my-2 h-px bg-border" />

              <div className="flex flex-col gap-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setCanvasZoom(100);
                    setCanvasPan({ x: 0, y: 0 });
                    setZoomMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 hover:bg-accent hover:text-accent-foreground cursor-pointer"
                >
                  <span>Zoom to fit</span>
                  <span className="text-[10px] text-muted-foreground">Shift+F</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCanvasZoom(50);
                    setZoomMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 hover:bg-accent hover:text-accent-foreground cursor-pointer"
                >
                  <span>Zoom to 50%</span>
                  <span className="text-[10px] text-muted-foreground">Shift+0</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCanvasZoom(100);
                    setZoomMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 hover:bg-accent hover:text-accent-foreground cursor-pointer"
                >
                  <span>Zoom to 100%</span>
                  <span className="text-[10px] text-muted-foreground">Shift+1</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCanvasZoom(200);
                    setZoomMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 hover:bg-accent hover:text-accent-foreground cursor-pointer"
                >
                  <span>Zoom to 200%</span>
                  <span className="text-[10px] text-muted-foreground">Shift+2</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="mx-1 h-4 w-px bg-border" />

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Undo"
              disabled={!canUndo}
              onClick={undo}
            >
              <Undo2Icon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Undo (Ctrl+Z)</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Redo"
              disabled={!canRedo}
              onClick={redo}
            >
              <Redo2Icon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Redo (Ctrl+Y)</TooltipContent>
        </Tooltip>
      </div>

      {/* Right: Export */}
      <div className="flex items-center gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <span>
              <ExportPopover>
                <Button
                  variant="default"
                  size="sm"
                  className="h-7 px-3 text-xs font-medium"
                  disabled={!hasPlayableMedia && !hasAnyPlayableMedia}
                >
                  <DownloadIcon data-icon="inline-start" />
                  Export
                </Button>
              </ExportPopover>
            </span>
          </TooltipTrigger>
          {!hasPlayableMedia && (
            <TooltipContent>Add playable media to the Timeline to export</TooltipContent>
          )}
        </Tooltip>
      </div>
    </header>
  );
}
