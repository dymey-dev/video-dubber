import { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  DownloadIcon,
  FilePlus2Icon,
  FolderOpenIcon,
  FolderOutputIcon,
  GlobeIcon,
  HandIcon,
  InfoIcon,
  KeyboardIcon,
  LayersIcon,
  MoonIcon,
  MoreHorizontalIcon,
  MousePointer2Icon,
  Redo2Icon,
  RefreshCwIcon,
  SaveIcon,
  SettingsIcon,
  SunIcon,
  Undo2Icon,
} from "lucide-react";
import appIcon from "../../../src-tauri/icons/64x64.png";
import appLogoLg from "../../../src-tauri/icons/128x128.png";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getUiStrings } from "@/lib/i18n";
import { isTauriRuntime } from "@/lib/commands";
import { ExportPopover } from "@/components/editor/ExportDialog";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useEditor } from "@/store/editorStore";

const CURRENT_YEAR = new Date().getFullYear();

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
    themeMode,
    setThemeMode,
    uiLanguage,
    setUiLanguage,
    exportDir,
    defaultExportDir,
    setExportDir,
    resetExportDir,
  } = useEditor();

  const t = getUiStrings(uiLanguage);
  const [draftName, setDraftName] = useState(project.name);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const zoomMenuRef = useRef<HTMLDivElement | null>(null);
  const [appVersion, setAppVersion] = useState("0.1.1");
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    void getVersion().then((v) => setAppVersion(v)).catch(() => {});
  }, []);
  const [updateOpen, setUpdateOpen] = useState(false);
  const [updatePhase, setUpdatePhase] = useState<
    "checking" | "up-to-date" | "available" | "downloading" | "installed" | "error"
  >("checking");
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [updateProgress, setUpdateProgress] = useState<number>(0);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);

  const runUpdateCheck = async () => {
    setUpdateOpen(true);
    setUpdatePhase("checking");
    setUpdateError(null);
    setUpdateProgress(0);
    setAvailableUpdate(null);
    if (!isTauriRuntime()) {
      setUpdatePhase("up-to-date");
      return;
    }
    try {
      const update = await check();
      if (update) {
        setAvailableUpdate(update);
        setUpdatePhase("available");
      } else {
        setUpdatePhase("up-to-date");
      }
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
      setUpdatePhase("error");
    }
  };

  const installAvailableUpdate = async () => {
    if (!availableUpdate) return;
    setUpdatePhase("downloading");
    setUpdateProgress(0);
    setUpdateError(null);
    let totalBytes = 0;
    let downloadedBytes = 0;
    try {
      await availableUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength ?? 0;
          downloadedBytes = 0;
          setUpdateProgress(0);
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          if (totalBytes > 0) {
            setUpdateProgress(Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)));
          }
        } else if (event.event === "Finished") {
          setUpdateProgress(100);
        }
      });
      setUpdatePhase("installed");
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
      setUpdatePhase("error");
    }
  };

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
              {t.project}
              <ChevronDownIcon className="size-3 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => void newProject()}>
                <FilePlus2Icon />
                {t.newProject}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={createTimeline}>
                <LayersIcon />
                New Timeline
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void openProject()}>
                <FolderOpenIcon />
                {t.openProject}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => void saveProject(false)}>
                <SaveIcon />
                {t.saveProject}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void saveProject(true)}>
                <SaveIcon />
                {t.saveProjectAs}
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

      {/* Right: Export + More Menu */}
      <div className="flex items-center gap-1.5">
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
                  {t.export}
                </Button>
              </ExportPopover>
            </span>
          </TooltipTrigger>
          {!hasPlayableMedia && (
            <TooltipContent>Add playable media to the Timeline to export</TooltipContent>
          )}
        </Tooltip>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="More options">
              <MoreHorizontalIcon className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                {themeMode === "dark" ? <MoonIcon /> : <SunIcon />}
                <span className="flex-1">{t.theme}</span>
                <ChevronRightIcon className="size-3.5 text-muted-foreground" />
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem onClick={() => setThemeMode("light")}>
                  <SunIcon />
                  <span className="flex-1">{t.lightMode}</span>
                  {themeMode === "light" && <CheckIcon className="size-3.5 text-primary" />}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setThemeMode("dark")}>
                  <MoonIcon />
                  <span className="flex-1">{t.darkMode}</span>
                  {themeMode === "dark" && <CheckIcon className="size-3.5 text-primary" />}
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>

            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <GlobeIcon />
                <span className="flex-1">
                  {t.language}: {uiLanguage === "km" ? "ខ្មែរ" : "English"}
                </span>
                <ChevronRightIcon className="size-3.5 text-muted-foreground" />
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem onClick={() => setUiLanguage("en")}>
                  <span className="flex-1">English</span>
                  {uiLanguage === "en" && <CheckIcon className="size-3.5 text-primary" />}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setUiLanguage("km")}>
                  <span className="flex-1">ខ្មែរ</span>
                  {uiLanguage === "km" && <CheckIcon className="size-3.5 text-primary" />}
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>

            <DropdownMenuSeparator />

            <DropdownMenuItem onClick={() => void runUpdateCheck()}>
              <RefreshCwIcon />
              <span>{t.checkForUpdate}</span>
            </DropdownMenuItem>

            <DropdownMenuItem onClick={() => setShortcutsOpen(true)}>
              <KeyboardIcon />
              <span>{t.shortcuts}</span>
            </DropdownMenuItem>

            <DropdownMenuItem onClick={() => setAboutOpen(true)}>
              <InfoIcon />
              <span>{t.about}</span>
            </DropdownMenuItem>

            <DropdownMenuSeparator />

            <DropdownMenuItem onClick={() => setSettingsOpen(true)}>
              <SettingsIcon />
              <span>{t.settings}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Settings Dialog */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t.settings}</DialogTitle>
            <DialogDescription>
              Configure application preferences and default export location.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 py-1">
            <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/30 p-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <FolderOutputIcon className="size-3.5 text-muted-foreground" />
                <span>{t.exportPath}</span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Default folder used when exporting videos, audio, and captions.
              </p>
              <Input
                value={exportDir}
                onChange={(e) => setExportDir(e.target.value)}
                placeholder={defaultExportDir}
                className="font-mono text-xs"
              />
              <div className="flex items-center justify-between pt-1">
                <Button type="button" variant="ghost" size="sm" onClick={resetExportDir}>
                  {t.resetDefault}
                </Button>
                {isTauriRuntime() && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      const chosen = await openDialog({
                        directory: true,
                        defaultPath: exportDir.startsWith("%") ? undefined : exportDir,
                        title: "Select Default Export Folder",
                      });
                      if (typeof chosen === "string" && chosen) {
                        setExportDir(chosen);
                      }
                    }}
                  >
                    {t.chooseFolder}
                  </Button>
                )}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" size="sm" onClick={() => setSettingsOpen(false)}>
              {t.close}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Check for Update Dialog */}
      <Dialog open={updateOpen} onOpenChange={setUpdateOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t.checkForUpdate}</DialogTitle>
            <DialogDescription>
              {t.currentVersion}: v{appVersion}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center gap-2 py-4 text-center">
            <img src={appLogoLg} alt="Cutline" className="size-12 rounded-xl" draggable={false} />
            {updatePhase === "checking" && (
              <p className="text-xs text-muted-foreground">Checking GitHub Releases for updates...</p>
            )}
            {updatePhase === "up-to-date" && (
              <>
                <p className="text-sm font-semibold text-foreground">{t.upToDate}</p>
                <p className="text-xs text-muted-foreground">{t.noUpdatesFound}</p>
              </>
            )}
            {updatePhase === "available" && availableUpdate && (
              <>
                <p className="text-sm font-semibold text-foreground">
                  New version v{availableUpdate.version} available!
                </p>
                {availableUpdate.body && (
                  <p className="max-h-24 w-full overflow-y-auto rounded-md border border-border bg-muted/40 p-2 text-left text-[11px] text-muted-foreground whitespace-pre-wrap">
                    {availableUpdate.body}
                  </p>
                )}
              </>
            )}
            {updatePhase === "downloading" && (
              <div className="flex w-full flex-col gap-1.5 px-2">
                <p className="text-xs font-medium text-foreground">
                  Downloading & installing update... {updateProgress}%
                </p>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{ width: `${updateProgress}%` }}
                  />
                </div>
              </div>
            )}
            {updatePhase === "installed" && (
              <>
                <p className="text-sm font-semibold text-foreground">Update installed!</p>
                <p className="text-xs text-muted-foreground">
                  Restart Cutline now to apply the new version.
                </p>
              </>
            )}
            {updatePhase === "error" && (
              <>
                <p className="text-sm font-semibold text-destructive">Update check failed</p>
                <p className="max-h-20 w-full overflow-y-auto text-[11px] text-muted-foreground break-words">
                  {updateError || "Unable to reach GitHub Releases."}
                </p>
              </>
            )}
          </div>
          <DialogFooter>
            {updatePhase === "available" && (
              <Button
                type="button"
                size="sm"
                onClick={() => void installAvailableUpdate()}
              >
                Download & Install
              </Button>
            )}
            {updatePhase === "installed" && (
              <Button
                type="button"
                size="sm"
                onClick={() => void relaunch()}
              >
                Restart now
              </Button>
            )}
            {(updatePhase === "up-to-date" || updatePhase === "error") && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void runUpdateCheck()}
              >
                {t.checkAgain}
              </Button>
            )}
            <Button
              type="button"
              variant={updatePhase === "available" || updatePhase === "installed" ? "ghost" : "default"}
              size="sm"
              disabled={updatePhase === "downloading"}
              onClick={() => setUpdateOpen(false)}
            >
              {t.close}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Shortcuts Dialog */}
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t.keyboardShortcuts}</DialogTitle>
          </DialogHeader>
          <div className="grid max-h-80 grid-cols-1 gap-1.5 overflow-y-auto pr-1 text-xs sm:grid-cols-2">
            {[
              { label: "Play / Pause", keys: "Space" },
              { label: "Undo", keys: "Ctrl + Z" },
              { label: "Redo", keys: "Ctrl + Y" },
              { label: "Select all clips", keys: "Ctrl + A" },
              { label: "Split at playhead", keys: "Ctrl + B" },
              { label: "Delete left of playhead", keys: "Q" },
              { label: "Delete right of playhead", keys: "W" },
              { label: "Add / Remove marker", keys: "M" },
              { label: "Copy clip", keys: "Ctrl + C" },
              { label: "Cut clip", keys: "Ctrl + X" },
              { label: "Paste clip", keys: "Ctrl + V" },
              { label: "Duplicate clip", keys: "Ctrl + D" },
              { label: "Separate audio", keys: "Ctrl + Shift + S" },
              { label: "Flip horizontal", keys: "Shift + H" },
              { label: "Flip vertical", keys: "Shift + V" },
              { label: "Delete selected", keys: "Del / Backspace" },
              { label: "Select tool", keys: "Shift + 1" },
              { label: "Hand tool", keys: "Shift + 2" },
            ].map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 px-2.5 py-1.5"
              >
                <span className="text-foreground">{item.label}</span>
                <kbd className="shrink-0 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                  {item.keys}
                </kbd>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" size="sm" onClick={() => setShortcutsOpen(false)}>
              {t.close}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* About Dialog */}
      <Dialog open={aboutOpen} onOpenChange={setAboutOpen}>
        <DialogContent className="sm:max-w-xs">
          <div className="flex flex-col items-center justify-center gap-2 py-4 text-center">
            <img
              src={appLogoLg}
              alt="Cutline"
              className="size-16 rounded-2xl shadow-sm"
              draggable={false}
            />
            <h3 className="text-base font-semibold tracking-tight text-foreground">Cutline</h3>
            <p className="text-xs text-muted-foreground">Version {appVersion}</p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              © {CURRENT_YEAR} Cutline. {t.allRightsReserved}
            </p>
          </div>
          <DialogFooter className="sm:justify-center">
            <Button type="button" size="sm" onClick={() => setAboutOpen(false)}>
              {t.close}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </header>
  );
}
