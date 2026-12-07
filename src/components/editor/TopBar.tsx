import { useEffect, useState } from "react";
import {
  ChevronDownIcon,
  DownloadIcon,
  FilePlus2Icon,
  FolderOpenIcon,
  LayersIcon,
  Redo2Icon,
  SaveIcon,
  ScissorsIcon,
  Undo2Icon,
} from "lucide-react";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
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
  } = useEditor();

  const [draftName, setDraftName] = useState(project.name);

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
          <div className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <ScissorsIcon className="size-3.5" />
          </div>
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

      {/* Center: Undo / Redo */}
      <div className="flex items-center gap-1">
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
