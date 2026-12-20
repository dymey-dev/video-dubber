import { useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  CaptionsIcon,
  CheckIcon,
  CheckSquareIcon,
  ClipboardPasteIcon,
  FileAudioIcon,
  FileVideoIcon,
  ImagePlusIcon,
  Loader2Icon,
  Maximize2Icon,
  PanelLeftCloseIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RotateCcwIcon,
  ScrollTextIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  UploadCloudIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import type { MediaAsset } from "@/bindings/MediaAsset";
import filterPreviewSample from "@/assets/filter-preview-sample.png";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  FILTER_CATEGORIES,
  FILTER_PRESETS,
  buildPresetPreviewCss,
  type FilterCategory,
  type FilterPreset,
} from "@/lib/filterPresets";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isTauriRuntime } from "@/lib/commands";
import { formatTimecode, formatTimecodeFrames } from "@/lib/timecode";
import { getUiStrings } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useEditor } from "@/store/editorStore";

interface LibraryPanelProps {
  width: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

export function LibraryPanel({ width, collapsed, onToggleCollapse }: LibraryPanelProps) {
  const {
    project,
    activeTool,
    isImporting,
    selectedClip,
    importMediaFiles,
    addAssetToTimeline,
    deleteAssets,
    addCaptionClip,
    importCaptionFile,
    importCaptionsFromText,
    addAudioTrack,
    updateClipProps,
    updateClipsProps,
    voiceProfiles,
    applyVoiceProfileToAllCaptions,
    addEffectClip,
    addFilterClip,
    startLibraryDrag,
    setHoverPreviewEffect,
    selectClip,
    deleteClip,
    getCurrentTimeMs,
    setCurrentTimeMs,
    setIsPlaying,
    transcriptSegments,
    transcriptLanguage,
    isTranscribing,
    transcriptProgress,
    transcribeTrack,
    updateTranscriptSegment,
    deleteTranscriptSegment,
    addTranscriptToCaptions,
    setActiveTool,
    uiLanguage,
  } = useEditor();
  const t = getUiStrings(uiLanguage);

  const [captionsListOpen, setCaptionsListOpen] = useState(false);
  const [pasteDialogOpen, setPasteDialogOpen] = useState(false);
  const [pasteDraft, setPasteDraft] = useState("");
  const [isDragHover, setIsDragHover] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<{
    asset: MediaAsset;
    top: number;
    left: number;
  } | null>(null);
  const [assetContextMenu, setAssetContextMenu] = useState<{
    assetId: string;
    x: number;
    y: number;
  } | null>(null);
  const assetMenuRef = useRef<HTMLDivElement | null>(null);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [transcriptLang, setTranscriptLang] = useState("auto");
  const [transcriptTrackId, setTranscriptTrackId] = useState("");
  const [transcriptModel, setTranscriptModel] = useState("large-v3");
  const [filterCategory, setFilterCategory] = useState<FilterCategory>("All");
  const [filterQuery, setFilterQuery] = useState("");

  useEffect(() => {
    setHoverPreviewEffect(null);
    return () => setHoverPreviewEffect(null);
  }, [activeTool, setHoverPreviewEffect]);

  useEffect(() => {
    if (!assetContextMenu) return;
    const onDown = (ev: MouseEvent) => {
      if (assetMenuRef.current && !assetMenuRef.current.contains(ev.target as Node)) {
        setAssetContextMenu(null);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setAssetContextMenu(null);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [assetContextMenu]);

  const toggleAssetSelection = (assetId: string) => {
    setSelectedAssetIds((prev) =>
      prev.includes(assetId) ? prev.filter((id) => id !== assetId) : [...prev, assetId]
    );
  };

  const handleDeleteAssets = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    deleteAssets(ids);
    setSelectedAssetIds((prev) => prev.filter((id) => !idSet.has(id)));
    if (previewTarget && idSet.has(previewTarget.asset.id)) {
      setPreviewTarget(null);
    }
    setAssetContextMenu(null);
  };

  const handleAddAssetsToTimeline = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    for (const asset of project.assets) {
      if (idSet.has(asset.id)) {
        addAssetToTimeline(asset);
      }
    }
    setAssetContextMenu(null);
  };

  // Listen to native OS file drops when running inside Tauri
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    getCurrentWindow()
      .onDragDropEvent((event) => {
        if (event.payload.type === "over") {
          setIsDragHover(true);
        } else if (event.payload.type === "leave") {
          setIsDragHover(false);
        } else if (event.payload.type === "drop") {
          setIsDragHover(false);
          if (event.payload.paths.length > 0) {
            void importMediaFiles(event.payload.paths);
          }
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      unlisten?.();
    };
  }, [importMediaFiles]);

  if (collapsed) {
    return null;
  }

  const renderAssetCard = (asset: MediaAsset) => {
    const isSelected = selectedAssetIds.includes(asset.id);
    return (
      <div
        key={asset.id}
        data-asset-card="true"
        onMouseDown={(e) => {
          if (multiSelectMode || e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
          e.preventDefault();
          startLibraryDrag({ kind: "asset", asset }, e.clientX, e.clientY);
        }}
        onClick={(e) => {
          if (!multiSelectMode || (e.target as HTMLElement).closest("button")) return;
          e.stopPropagation();
          toggleAssetSelection(asset.id);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setPreviewTarget(null);
          setAssetContextMenu({ assetId: asset.id, x: e.clientX, y: e.clientY });
        }}
        className={cn(
          "group flex select-none flex-col gap-1.5 rounded-md border border-border bg-card p-2 transition-colors hover:border-ring/60",
          multiSelectMode ? "cursor-pointer" : "cursor-grab active:cursor-grabbing",
          multiSelectMode && isSelected && "border-primary ring-2 ring-ring"
        )}
      >
        <div className="relative flex h-24 w-full items-center justify-center overflow-hidden rounded-sm bg-muted">
          {multiSelectMode && (
            <span
              className={cn(
                "absolute left-1.5 top-1.5 z-10 flex size-4 items-center justify-center rounded border transition-colors",
                isSelected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card/90 text-transparent"
              )}
            >
              <CheckIcon className="size-3" />
            </span>
          )}
        {asset.kind === "image" ? (
          <img
            src={
              asset.thumbnailDataUrl ??
              (isTauriRuntime() ? convertFileSrc(asset.path) : asset.path)
            }
            alt={asset.name}
            className="size-full object-cover"
            draggable={false}
          />
        ) : asset.kind === "video" && asset.thumbnailDataUrl ? (
          <img
            src={asset.thumbnailDataUrl}
            alt={asset.name}
            className="size-full object-cover"
            draggable={false}
          />
        ) : asset.kind === "video" ? (
          <FileVideoIcon className="size-7 text-muted-foreground" />
        ) : (
          <div className="flex flex-col items-center gap-1 text-audio-waveform">
            <FileAudioIcon className="size-7" />
            <span className="text-[10px] font-medium uppercase">Audio</span>
          </div>
        )}
        {asset.kind !== "image" && (
          <span className="tabular-timecode absolute left-1.5 bottom-1.5 rounded bg-foreground/80 px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground">
            {formatTimecode(asset.durationMs)}
          </span>
        )}
        <button
          type="button"
          aria-label={`Preview ${asset.name}`}
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.closest("[data-asset-card]")?.getBoundingClientRect();
            const popupH = asset.kind === "audio" ? 210 : 420;
            setPreviewTarget({
              asset,
              top: rect
                ? Math.min(window.innerHeight - popupH - 16, Math.max(48, rect.top - 40))
                : 96,
              left: rect ? Math.min(window.innerWidth - 304, rect.right + 12) : width + 56,
            });
          }}
          title="Preview"
          className="absolute right-1.5 bottom-1.5 flex size-6 items-center justify-center rounded bg-foreground/80 text-primary-foreground opacity-0 shadow-xs transition-opacity group-hover:opacity-100 hover:bg-primary cursor-pointer"
        >
          <Maximize2Icon className="size-3.5" />
        </button>
      </div>

      <div className="flex items-center justify-between gap-1.5">
        <span className="truncate text-xs font-medium text-foreground" title={asset.name}>
          {asset.name}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="secondary"
              size="icon-sm"
              aria-label={`Add ${asset.name} to Timeline`}
              onClick={() => addAssetToTimeline(asset)}
            >
              <PlusIcon className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Add to Timeline</TooltipContent>
        </Tooltip>
      </div>
    </div>
    );
  };

  const renderMultiSelectBar = () => {
    if (!multiSelectMode) return null;
    return (
      <div className="flex items-center justify-between gap-1.5 rounded-md border border-border bg-muted/60 px-2 py-1.5">
        <span className="text-[11px] font-medium text-foreground">
          {selectedAssetIds.length} selected
        </span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="h-6 px-2 text-[11px]"
            disabled={selectedAssetIds.length === 0}
            onClick={() => handleAddAssetsToTimeline(selectedAssetIds)}
          >
            <PlusIcon className="size-3" />
            Add
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-6 text-destructive hover:bg-destructive/10 hover:text-destructive"
            aria-label="Delete selected media"
            disabled={selectedAssetIds.length === 0}
            onClick={() => handleDeleteAssets(selectedAssetIds)}
          >
            <Trash2Icon className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-6"
            aria-label="Exit multi-select"
            onClick={() => {
              setMultiSelectMode(false);
              setSelectedAssetIds([]);
            }}
          >
            <XIcon className="size-3.5" />
          </Button>
        </div>
      </div>
    );
  };

  const audioAssets = project.assets.filter((a) => a.kind === "audio");
  const captionClips = project.clips
    .filter((c) => c.kind === "captions" && !c.captionProps?.isText)
    .sort((a, b) => a.startMs - b.startMs);
  const showCaptionsList = captionClips.length > 0 || captionsListOpen;

  const handleAddNextCaption = () => {
    addCaptionClip("Default", undefined, 3000);
    setCaptionsListOpen(true);
  };

  return (
    <aside
      style={{ width }}
      className={cn(
        "flex h-full shrink-0 flex-col border-r border-border bg-card",
        isDragHover && "ring-2 ring-inset ring-ring bg-accent/30"
      )}
    >
      {/* Header */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-border px-3">
        <span className="text-xs font-semibold capitalize text-foreground">{t[activeTool]}</span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Collapse library panel"
              onClick={onToggleCollapse}
            >
              <PanelLeftCloseIcon className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Collapse library</TooltipContent>
        </Tooltip>
      </div>

      <ScrollArea className="flex-1">
        <div className="flex w-full min-w-0 flex-col gap-3 p-3">
          {activeTool === "media" && (
            <>
              <Button
                variant="default"
                size="sm"
                className="w-full"
                disabled={isImporting}
                onClick={() => void importMediaFiles()}
              >
                <UploadIcon data-icon="inline-start" />
                {isImporting ? "Importing..." : "Import Media"}
              </Button>

              {project.assets.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border bg-muted/40 px-4 py-8 text-center">
                  <UploadIcon className="size-6 text-muted-foreground" />
                  <p className="text-xs font-medium text-foreground">No media imported</p>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    Click Import Media or drag and drop local video, image, WAV, or MP3 files here.
                  </p>
                </div>
              ) : (
                <>
                  {renderMultiSelectBar()}
                  <div className="grid grid-cols-2 gap-2">
                    {project.assets.map(renderAssetCard)}
                  </div>
                </>
              )}
            </>
          )}

          {activeTool === "audio" && (
            <>
              <div className="flex flex-col gap-2">
                <Label>Add Audio Track</Label>
                <div className="grid grid-cols-3 gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => addAudioTrack("voiceover")}
                  >
                    Voiceover
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => addAudioTrack("music")}>
                    Music
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => addAudioTrack("sfx")}>
                    SFX
                  </Button>
                </div>
              </div>

              <Separator />

              <Button
                variant="secondary"
                size="sm"
                className="w-full"
                disabled={isImporting}
                onClick={() => void importMediaFiles()}
              >
                <UploadIcon data-icon="inline-start" />
                Import Audio (WAV / MP3)
              </Button>

              {audioAssets.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  No audio files imported yet.
                </p>
              ) : (
                <>
                  {renderMultiSelectBar()}
                  <div className="grid grid-cols-2 gap-2">
                    {audioAssets.map(renderAssetCard)}
                  </div>
                </>
              )}
            </>
          )}

          {activeTool === "text" && (
            <div className="flex flex-col gap-2.5">
              <span className="text-xs font-semibold text-foreground">Basic</span>
              <button
                type="button"
                onClick={() =>
                  addCaptionClip("Add heading", undefined, 3000, {
                    fontSize: 36,
                    bold: true,
                    alignment: "center",
                    backgroundColor: null,
                    letterSpacing: 0,
                    lineSpacing: 0,
                    verticalAlignment: "middle",
                    isText: true,
                  })
                }
                className="flex h-14 w-full items-center justify-center rounded-lg border border-border/60 bg-muted/70 px-3 text-lg font-bold text-foreground transition-colors hover:border-primary/50 hover:bg-muted cursor-pointer"
              >
                Add heading
              </button>
              <button
                type="button"
                onClick={() =>
                  addCaptionClip("Add body text", undefined, 3000, {
                    fontSize: 20,
                    bold: false,
                    alignment: "center",
                    backgroundColor: null,
                    letterSpacing: 0,
                    lineSpacing: 0,
                    verticalAlignment: "middle",
                    isText: true,
                  })
                }
                className="flex h-14 w-full items-center justify-center rounded-lg border border-border/60 bg-muted/70 px-3 text-xs font-semibold text-foreground transition-colors hover:border-primary/50 hover:bg-muted cursor-pointer"
              >
                Add body text
              </button>
            </div>
          )}

          {activeTool === "captions" && (
            <div className="flex flex-col gap-3">
              {!showCaptionsList ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      addCaptionClip("Default", undefined, 3000);
                      setCaptionsListOpen(true);
                    }}
                    className="flex w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-muted/70 px-4 py-6 text-center transition-colors hover:border-ring/50 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                  >
                    <div className="flex size-8 items-center justify-center rounded-md bg-foreground text-card">
                      <CaptionsIcon className="size-4" />
                    </div>
                    <span className="text-sm font-semibold text-foreground">Manual captions</span>
                    <span className="text-xs text-muted-foreground">
                      Enter captions manually.
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      void importCaptionFile().then(() => setCaptionsListOpen(true));
                    }}
                    className="flex w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-muted/70 px-4 py-6 text-center transition-colors hover:border-ring/50 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                  >
                    <div className="flex size-8 items-center justify-center rounded-md text-foreground">
                      <UploadCloudIcon className="size-5" />
                    </div>
                    <span className="text-sm font-semibold text-foreground">
                      Upload caption file
                    </span>
                    <span className="text-xs text-muted-foreground">
                      Supports: .srt, .vtt, .txt
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPasteDialogOpen(true)}
                    className="flex w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-muted/70 px-4 py-6 text-center transition-colors hover:border-ring/50 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                  >
                    <div className="flex size-8 items-center justify-center rounded-md text-foreground">
                      <ClipboardPasteIcon className="size-5" />
                    </div>
                    <span className="text-sm font-semibold text-foreground">
                      Paste from clipboard
                    </span>
                    <span className="text-xs text-muted-foreground">
                      Supports: .srt, .vtt, or plain text
                    </span>
                  </button>
                </>
              ) : (
                <>
                  {/* Top: Generate captions quick icon bar */}
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Generate captions
                    </span>
                    <div className="grid grid-cols-3 gap-2">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label="Manual captions"
                            onClick={handleAddNextCaption}
                            className="flex h-10 items-center justify-center rounded-md border border-border bg-muted/70 text-foreground transition-colors hover:border-ring/50 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                          >
                            <CaptionsIcon className="size-4" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>Manual captions</TooltipContent>
                      </Tooltip>

                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label="Upload caption file"
                            onClick={() => void importCaptionFile()}
                            className="flex h-10 items-center justify-center rounded-md border border-border bg-muted/70 text-foreground transition-colors hover:border-ring/50 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                          >
                            <UploadCloudIcon className="size-4" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>Upload caption file (.srt, .vtt, .txt)</TooltipContent>
                      </Tooltip>

                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label="Paste from clipboard"
                            onClick={() => setPasteDialogOpen(true)}
                            className="flex h-10 items-center justify-center rounded-md border border-border bg-muted/70 text-foreground transition-colors hover:border-ring/50 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                          >
                            <ClipboardPasteIcon className="size-4" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>Paste from clipboard</TooltipContent>
                      </Tooltip>
                    </div>
                  </div>

                  <Separator />

                  {/* Captions list header */}
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-foreground">Captions</span>
                    <span className="text-[11px] text-muted-foreground">
                      {captionClips.length} {captionClips.length === 1 ? "line" : "lines"}
                    </span>
                  </div>

                  {/* Apply voice profile to all captions */}
                  {voiceProfiles.length > 0 && (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-1.5">
                      <span className="text-[11px] text-muted-foreground shrink-0">
                        All voices
                      </span>
                      <Select
                        value=""
                        onValueChange={(profileId) => {
                          if (profileId) applyVoiceProfileToAllCaptions(profileId);
                        }}
                      >
                        <SelectTrigger
                          aria-label="Apply voice profile to all captions"
                          className="h-6 w-36 text-[11px]"
                        >
                          <SelectValue placeholder="Apply to all..." />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {voiceProfiles.map((vp) => (
                              <SelectItem key={vp.id} value={vp.id} className="text-xs">
                                {vp.name}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  {/* Caption cue items */}
                  <div className="flex flex-col gap-1.5">
                    {captionClips.map((cap) => {
                      const isSelected = project.clips.some(
                        (c) => c.id === cap.id && c.id === selectedClip?.id
                      );
                      const textValue = cap.captionProps?.text ?? cap.name;
                      const capVoiceProfileId =
                        cap.captionProps?.voiceProfileId ?? voiceProfiles[0]?.id ?? "";

                      return (
                        <div
                          key={cap.id}
                          onClick={() => {
                            selectClip(cap.id);
                            setCurrentTimeMs(cap.startMs);
                          }}
                          className={cn(
                            "group flex flex-col gap-1 rounded-lg px-3 py-2.5 transition-colors cursor-pointer",
                            isSelected
                              ? "border border-ring/35 bg-accent"
                              : "border border-transparent hover:bg-muted/60"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={cn(
                                "tabular-timecode text-[11px] font-medium",
                                isSelected ? "text-accent-foreground" : "text-muted-foreground"
                              )}
                            >
                              {formatTimecodeFrames(cap.startMs)} -{" "}
                              {formatTimecodeFrames(cap.startMs + cap.durationMs)}
                            </span>

                            <div
                              className={cn(
                                "flex items-center gap-1 transition-opacity",
                                isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                              )}
                            >
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <button
                                    type="button"
                                    aria-label="Play caption segment"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      selectClip(cap.id);
                                      setCurrentTimeMs(cap.startMs);
                                      setIsPlaying(true);
                                    }}
                                    className="flex size-6 items-center justify-center rounded text-foreground hover:bg-card cursor-pointer"
                                  >
                                    <PlayIcon className="size-3 fill-current" />
                                  </button>
                                </TooltipTrigger>
                                <TooltipContent>Play from here</TooltipContent>
                              </Tooltip>

                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <button
                                    type="button"
                                    aria-label="Delete caption"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      deleteClip(cap.id);
                                    }}
                                    className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-card hover:text-destructive cursor-pointer"
                                  >
                                    <Trash2Icon className="size-3.5" />
                                  </button>
                                </TooltipTrigger>
                                <TooltipContent>Delete caption</TooltipContent>
                              </Tooltip>
                            </div>
                          </div>

                          <input
                            type="text"
                            aria-label="Caption text"
                            value={textValue}
                            onClick={(e) => {
                              e.stopPropagation();
                              selectClip(cap.id);
                            }}
                            onChange={(e) =>
                              updateClipProps(
                                cap.id,
                                { captionProps: { text: e.target.value } },
                                false
                              )
                            }
                            onBlur={(e) =>
                              updateClipProps(
                                cap.id,
                                { captionProps: { text: e.target.value } },
                                true
                              )
                            }
                            className={cn(
                              "w-full bg-transparent text-xs font-medium outline-none focus-visible:underline",
                              isSelected ? "text-accent-foreground" : "text-foreground"
                            )}
                          />

                          {voiceProfiles.length > 0 && (
                            <div
                              className="flex items-center justify-between gap-2 pt-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span className="text-[10px] text-muted-foreground">Voice</span>
                              <Select
                                value={capVoiceProfileId}
                                onValueChange={(profileId) =>
                                  updateClipProps(cap.id, {
                                    captionProps: { voiceProfileId: profileId },
                                  })
                                }
                              >
                                <SelectTrigger
                                  aria-label="Caption voice profile"
                                  className="h-6 w-36 bg-background/60 text-[11px]"
                                >
                                  <SelectValue placeholder="Select voice" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectGroup>
                                    {voiceProfiles.map((vp) => (
                                      <SelectItem key={vp.id} value={vp.id} className="text-xs">
                                        {vp.name}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Bottom + Add button */}
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full rounded-lg"
                    onClick={handleAddNextCaption}
                  >
                    <PlusIcon data-icon="inline-start" />
                    Add
                  </Button>
                </>
              )}
            </div>
          )}

          {activeTool === "effects" && (
            <div className="flex flex-col gap-3">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-xs font-medium text-foreground">Video Effects</span>
                  <span className="text-[10px] text-muted-foreground">Drag to clip or track</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: "blur", label: "Blur", defaultVal: 50, badge: "50%", css: "blur(3px)", vignette: false, tint: "" },
                      { id: "pixelate", label: "Pixelate", defaultVal: 50, badge: "50%", css: "blur(1.5px) contrast(1.25)", vignette: false, tint: "" },
                      { id: "grayscale", label: "Grayscale", defaultVal: 100, badge: "100%", css: "grayscale(1)", vignette: false, tint: "" },
                      { id: "sepia", label: "Sepia", defaultVal: 80, badge: "80%", css: "sepia(0.8)", vignette: false, tint: "" },
                      { id: "invert", label: "Invert", defaultVal: 100, badge: "100%", css: "invert(1)", vignette: false, tint: "" },
                      { id: "vignette", label: "Vignette", defaultVal: 60, badge: "60%", css: "none", vignette: true, tint: "" },
                      { id: "sharpen", label: "Sharpen", defaultVal: 50, badge: "50%", css: "contrast(1.22) saturate(1.12)", vignette: false, tint: "" },
                      { id: "rgb_split", label: "RGB Split", defaultVal: 65, badge: "Trend", css: "contrast(1.08) saturate(1.18)", vignette: false, tint: "linear-gradient(90deg, rgba(255,0,70,0.28) 0%, transparent 28%, transparent 72%, rgba(0,235,255,0.28) 100%)" },
                      { id: "vhs", label: "VHS Retro", defaultVal: 70, badge: "Trend", css: "contrast(1.1) saturate(0.88)", vignette: false, tint: "repeating-linear-gradient(to bottom, rgba(255,255,255,0.14) 0px, rgba(255,255,255,0.14) 1px, transparent 1px, transparent 3px)" },
                      { id: "film_grain", label: "Film Grain", defaultVal: 60, badge: "Trend", css: "contrast(1.08) sepia(0.12)", vignette: false, tint: "repeating-radial-gradient(circle at 0 0, rgba(255,255,255,0.12) 0, rgba(0,0,0,0.12) 1px, transparent 2px)" },
                      { id: "neon_edge", label: "Neon Edge", defaultVal: 80, badge: "Trend", css: "contrast(1.5) saturate(1.8) brightness(0.9)", vignette: false, tint: "linear-gradient(135deg, rgba(168,85,247,0.26), rgba(34,211,238,0.22))" },
                      { id: "sketch", label: "Comic Sketch", defaultVal: 80, badge: "Trend", css: "grayscale(1) contrast(2.2) brightness(1.15)", vignette: false, tint: "" },
                      { id: "dreamy_glow", label: "Dreamy Glow", defaultVal: 65, badge: "Trend", css: "blur(2px) brightness(1.12) saturate(1.28)", vignette: false, tint: "" },
                      { id: "night_vision", label: "Night Vision", defaultVal: 75, badge: "Trend", css: "grayscale(1) contrast(1.28) brightness(1.06)", vignette: false, tint: "rgba(16, 185, 129, 0.34)" },
                      { id: "cyber_neon", label: "Cyber Neon", defaultVal: 75, badge: "Trend", css: "contrast(1.2) saturate(1.5) hue-rotate(-14deg)", vignette: false, tint: "rgba(56, 189, 248, 0.14)" },
                    ] as const
                  ).map((fx) => (
                    <div
                      key={fx.id}
                      onMouseEnter={() =>
                        setHoverPreviewEffect({
                          kind: "effect",
                          effectType: fx.id,
                          blur: fx.defaultVal,
                        })
                      }
                      onMouseLeave={() => setHoverPreviewEffect(null)}
                      onMouseDown={(e) => {
                        if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
                        e.preventDefault();
                        setHoverPreviewEffect(null);
                        startLibraryDrag(
                          { kind: "effect", effectType: fx.id, label: fx.label },
                          e.clientX,
                          e.clientY
                        );
                      }}
                      className="group relative flex min-w-0 select-none cursor-grab flex-col overflow-hidden rounded-lg border border-border/80 bg-card transition-colors hover:border-primary/60 active:cursor-grabbing"
                    >
                      <div className="relative flex h-16 items-center justify-center overflow-hidden bg-muted/60">
                        <img
                          src={filterPreviewSample}
                          alt={fx.label}
                          style={{ filter: fx.css }}
                          className="size-full object-cover transition-transform group-hover:scale-105"
                        />
                        {fx.vignette && (
                          <div
                            style={{
                              background:
                                "radial-gradient(circle, rgba(0,0,0,0) 32%, rgba(0,0,0,0.72) 100%)",
                            }}
                            className="pointer-events-none absolute inset-0"
                          />
                        )}
                        {fx.tint && (
                          <div
                            style={{ background: fx.tint }}
                            className="pointer-events-none absolute inset-0"
                          />
                        )}
                        <Button
                          type="button"
                          variant="secondary"
                          size="icon-sm"
                          className="absolute right-1.5 bottom-1.5 z-10 opacity-0 shadow-sm transition-opacity group-hover:opacity-100"
                          onClick={(e) => {
                            e.stopPropagation();
                            addEffectClip(fx.id, fx.defaultVal);
                          }}
                          title={`Add ${fx.label} effect clip`}
                        >
                          <PlusIcon className="size-3.5" />
                        </Button>
                      </div>
                      <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                        <span className="truncate text-xs font-medium text-foreground">{fx.label}</span>
                        <Badge variant="outline" className="shrink-0 px-1 py-0 text-[9px]">
                          {fx.badge}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTool === "transcript" && (() => {
            const assetMap = new Map(project.assets.map((a) => [a.id, a]));
            const trackOptions = project.tracks
              .filter((t) => t.kind === "video" || t.kind === "audio")
              .map((track) => {
                const clips = project.clips
                  .filter((c) => {
                    if (c.trackId !== track.id || !c.assetId) return false;
                    const asset = assetMap.get(c.assetId);
                    return asset && asset.kind !== "image";
                  })
                  .sort((a, b) => a.startMs - b.startMs);
                const firstAsset = clips[0]?.assetId ? assetMap.get(clips[0].assetId) : undefined;
                const thumb = clips[0]?.thumbnails?.[0] ?? firstAsset?.thumbnailDataUrl ?? null;
                return { track, clips, thumb };
              })
              .filter((opt) => opt.clips.length > 0);

            const videoTrackOptions = trackOptions.filter((o) => o.track.kind === "video");
            const audioTrackOptions = trackOptions.filter((o) => o.track.kind === "audio");
            const hasTimelineMedia = trackOptions.length > 0;
            const selectedOption =
              trackOptions.find((o) => o.track.id === transcriptTrackId) ?? trackOptions[0] ?? null;
            const effectiveTrackId = selectedOption?.track.id ?? "";

            return (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/40 p-3.5">
                  <div className="flex flex-col items-center gap-1 text-center">
                    <div className="flex size-8 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                      <ScrollTextIcon className="size-4" />
                    </div>
                    <h3 className="text-xs font-semibold text-foreground">
                      Transcript-based editing
                    </h3>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Edit videos quickly by editing their transcripts.
                    </p>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="transcript-lang" className="text-[11px] text-muted-foreground">
                      Select spoken language
                    </Label>
                    <Select
                      value={transcriptLang}
                      onValueChange={setTranscriptLang}
                      disabled={isTranscribing}
                    >
                      <SelectTrigger id="transcript-lang">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="auto">Auto-detect</SelectItem>
                          <SelectItem value="en">English (US)</SelectItem>
                          <SelectItem value="km">Khmer (ខ្មែរ)</SelectItem>
                          <SelectItem value="zh">Chinese (中文)</SelectItem>
                          <SelectItem value="ja">Japanese (日本語)</SelectItem>
                          <SelectItem value="ko">Korean (한국어)</SelectItem>
                          <SelectItem value="th">Thai (ไทย)</SelectItem>
                          <SelectItem value="vi">Vietnamese (Tiếng Việt)</SelectItem>
                          <SelectItem value="fr">French</SelectItem>
                          <SelectItem value="es">Spanish</SelectItem>
                          <SelectItem value="de">German</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="transcript-track" className="text-[11px] text-muted-foreground">
                      Select track to transcribe
                    </Label>
                    <Select
                      value={effectiveTrackId}
                      onValueChange={setTranscriptTrackId}
                      disabled={isTranscribing || !hasTimelineMedia}
                    >
                      <SelectTrigger id="transcript-track">
                        <SelectValue placeholder="Select">
                          {selectedOption ? selectedOption.track.name : "Select"}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent className="w-(--radix-select-trigger-width)">
                        {videoTrackOptions.length > 0 && (
                          <SelectGroup>
                            <div className="px-2 py-1 text-[10px] font-medium text-muted-foreground">
                              Video tracks
                            </div>
                            {videoTrackOptions.map(({ track, clips, thumb }) => (
                              <SelectItem key={track.id} value={track.id} className="py-1.5">
                                <div className="flex items-center gap-2">
                                  <div className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded bg-muted">
                                    {thumb ? (
                                      <img
                                        src={thumb}
                                        alt={track.name}
                                        className="size-full object-cover"
                                      />
                                    ) : (
                                      <FileVideoIcon className="size-3.5 text-muted-foreground" />
                                    )}
                                  </div>
                                  <div className="flex min-w-0 flex-col">
                                    <span className="truncate text-xs font-medium text-foreground">
                                      {track.name}
                                    </span>
                                    <span className="text-[10px] text-muted-foreground">
                                      {clips.length} {clips.length === 1 ? "video clip" : "video clips"}
                                    </span>
                                  </div>
                                </div>
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        )}
                        {audioTrackOptions.length > 0 && (
                          <SelectGroup>
                            <div className="px-2 py-1 text-[10px] font-medium text-muted-foreground">
                              Audio tracks
                            </div>
                            {audioTrackOptions.map(({ track, clips }) => (
                              <SelectItem key={track.id} value={track.id} className="py-1.5">
                                <div className="flex items-center gap-2">
                                  <div className="flex size-7 shrink-0 items-center justify-center rounded bg-muted text-audio-waveform">
                                    <FileAudioIcon className="size-3.5" />
                                  </div>
                                  <div className="flex min-w-0 flex-col">
                                    <span className="truncate text-xs font-medium text-foreground">
                                      {track.name}
                                    </span>
                                    <span className="text-[10px] text-muted-foreground">
                                      {clips.length} {clips.length === 1 ? "audio clip" : "audio clips"}
                                    </span>
                                  </div>
                                </div>
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        )}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="transcript-model" className="text-[11px] text-muted-foreground">
                      Faster-Whisper model
                    </Label>
                    <Select
                      value={transcriptModel}
                      onValueChange={setTranscriptModel}
                      disabled={isTranscribing || !hasTimelineMedia}
                    >
                      <SelectTrigger id="transcript-model">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="large-v3">large-v3 (Best accuracy)</SelectItem>
                          <SelectItem value="large-v3-turbo">large-v3-turbo (Fast &amp; accurate)</SelectItem>
                          <SelectItem value="medium">medium</SelectItem>
                          <SelectItem value="small">small</SelectItem>
                          <SelectItem value="base">base</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    className="w-full"
                    disabled={isTranscribing || !hasTimelineMedia || !effectiveTrackId}
                    onClick={() => void transcribeTrack(effectiveTrackId, transcriptLang, transcriptModel)}
                  >
                    {isTranscribing ? (
                      <>
                        <Loader2Icon className="size-3.5 animate-spin" />
                        Transcribing...
                      </>
                    ) : (
                      "Transcribe"
                    )}
                  </Button>

                  {isTranscribing && transcriptProgress && (
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                        <span className="truncate">{transcriptProgress.message}</span>
                        <span className="tabular-timecode shrink-0">
                          {Math.round(transcriptProgress.percent)}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full bg-primary transition-all duration-200"
                          style={{ width: `${Math.min(100, Math.max(0, transcriptProgress.percent))}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {transcriptSegments.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-foreground">
                          Transcript ({transcriptSegments.length})
                        </span>
                        {transcriptLanguage && (
                          <Badge variant="outline" className="px-1.5 py-0 text-[10px] uppercase">
                            {transcriptLanguage}
                          </Badge>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-7 px-2 text-[11px]"
                        onClick={() => {
                          addTranscriptToCaptions(false);
                          setActiveTool("captions");
                        }}
                      >
                        <CaptionsIcon className="size-3" />
                        To Captions
                      </Button>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      {transcriptSegments.map((seg) => (
                        <div
                          key={seg.id}
                          className="group flex flex-col gap-1 rounded-lg border border-border bg-card p-2 transition-colors hover:border-ring/60"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <button
                              type="button"
                              onClick={() => setCurrentTimeMs(seg.startMs)}
                              className="tabular-timecode text-[10px] font-medium text-primary hover:underline cursor-pointer"
                              title="Jump to timestamp"
                            >
                              {formatTimecode(seg.startMs)} → {formatTimecode(seg.endMs)}
                            </button>
                            <button
                              type="button"
                              aria-label="Delete transcript segment"
                              onClick={() => deleteTranscriptSegment(seg.id)}
                              className="rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 cursor-pointer"
                            >
                              <Trash2Icon className="size-3" />
                            </button>
                          </div>
                          <textarea
                            rows={2}
                            value={seg.text}
                            onChange={(e) => updateTranscriptSegment(seg.id, e.target.value)}
                            className="w-full resize-none rounded bg-transparent text-xs leading-snug text-foreground outline-none focus-visible:bg-muted/40 focus-visible:ring-1 focus-visible:ring-ring"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {activeTool === "filters" && (() => {
            const videoClips = project.clips.filter((c) => c.kind === "video");
            const nowMs = getCurrentTimeMs();
            const targetClip =
              (selectedClip?.kind === "video" ? selectedClip : null) ??
              videoClips.find((c) => nowMs >= c.startMs && nowMs < c.startMs + c.durationMs) ??
              videoClips[0] ??
              null;
            const targetAsset = targetClip?.assetId
              ? project.assets.find((a) => a.id === targetClip.assetId) ?? null
              : null;
            void targetAsset;

            const q = filterQuery.trim().toLowerCase();
            const visiblePresets = FILTER_PRESETS.filter((p) => {
              if (filterCategory !== "All" && p.category !== filterCategory) return false;
              if (q && !p.name.toLowerCase().includes(q) && !p.category.toLowerCase().includes(q)) {
                return false;
              }
              return true;
            });

            const resetFilter = () => {
              if (!targetClip) return;
              updateClipProps(targetClip.id, {
                videoProps: {
                  brightness: 0,
                  contrast: 0,
                  saturation: 0,
                  temperature: 0,
                  blur: 0,
                },
              });
            };

            const activeVp = targetClip?.videoProps;
            const isPresetActive = (p: FilterPreset) =>
              Boolean(
                activeVp &&
                  Math.abs((activeVp.brightness ?? 0) - p.brightness) < 0.5 &&
                  Math.abs((activeVp.contrast ?? 0) - p.contrast) < 0.5 &&
                  Math.abs((activeVp.saturation ?? 0) - p.saturation) < 0.5 &&
                  Math.abs((activeVp.temperature ?? 0) - p.temperature) < 0.5 &&
                  Math.abs((activeVp.blur ?? 0) - (p.blur ?? 0)) < 0.5
              );

            const matchedPreset = FILTER_PRESETS.find(isPresetActive) ?? null;

            return (
              <div className="flex w-full min-w-0 flex-col gap-3">
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <SlidersHorizontalIcon className="size-3.5 shrink-0 text-primary" />
                    <span className="truncate text-xs font-medium text-foreground">
                      {targetClip ? targetClip.name : "Filter Presets"}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    {matchedPreset && videoClips.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[10px]"
                        onClick={() =>
                          updateClipsProps(
                            videoClips.map((c) => c.id),
                            {
                              videoProps: {
                                brightness: matchedPreset.brightness,
                                contrast: matchedPreset.contrast,
                                saturation: matchedPreset.saturation,
                                temperature: matchedPreset.temperature,
                                blur: matchedPreset.blur ?? 0,
                              },
                            }
                          )
                        }
                      >
                        Apply all
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={!targetClip}
                      onClick={resetFilter}
                      className="h-6 gap-1 px-2 text-[10px]"
                    >
                      <RotateCcwIcon className="size-3" />
                      Reset
                    </Button>
                  </div>
                </div>

                {!targetClip && (
                  <p className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
                    Add a video or image clip to the timeline to apply filters.
                  </p>
                )}

                <div className="relative">
                  <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={filterQuery}
                    onChange={(e) => setFilterQuery(e.target.value)}
                    placeholder="Search filters..."
                    className="h-8 pl-8 text-xs"
                  />
                </div>

                <div className="flex flex-wrap gap-1">
                  {FILTER_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setFilterCategory(cat)}
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer",
                        filterCategory === cat
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-muted/50 text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {visiblePresets.map((preset) => {
                    const active = isPresetActive(preset);
                    return (
                      <div
                        key={preset.id}
                        onMouseEnter={() =>
                          setHoverPreviewEffect({ kind: "filter", preset })
                        }
                        onMouseLeave={() => setHoverPreviewEffect(null)}
                        onMouseDown={(e) => {
                          if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
                          e.preventDefault();
                          setHoverPreviewEffect(null);
                          startLibraryDrag(
                            { kind: "filter", preset, label: preset.name },
                            e.clientX,
                            e.clientY
                          );
                        }}
                        className={cn(
                          "group relative flex min-w-0 select-none flex-col overflow-hidden rounded-lg border text-left transition-all cursor-grab active:cursor-grabbing",
                          active
                            ? "border-primary ring-2 ring-primary/40 bg-accent/40"
                            : "border-border/80 bg-card hover:border-primary/60"
                        )}
                      >
                        <div className="relative h-16 w-full overflow-hidden bg-muted">
                          <img
                            src={filterPreviewSample}
                            alt={preset.name}
                            style={{ filter: buildPresetPreviewCss(preset) }}
                            className="size-full object-cover transition-transform group-hover:scale-105"
                          />
                          <Badge
                            variant="secondary"
                            className="absolute left-1 bottom-1 px-1 py-0 text-[9px] opacity-90"
                          >
                            {preset.category}
                          </Badge>
                          <Button
                            type="button"
                            variant="secondary"
                            size="icon-sm"
                            className="absolute right-1 bottom-1 z-10 opacity-0 shadow-sm transition-opacity group-hover:opacity-100"
                            onClick={(e) => {
                              e.stopPropagation();
                              addFilterClip(preset);
                            }}
                            title={`Add ${preset.name} filter clip to timeline`}
                          >
                            <PlusIcon className="size-3.5" />
                          </Button>
                        </div>
                        <div className="flex items-center justify-between px-2 py-1.5">
                          <span className="truncate text-[11px] font-medium text-foreground">
                            {preset.name}
                          </span>
                          {active && <CheckIcon className="size-3 shrink-0 text-primary" />}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>
      </ScrollArea>

      <Dialog open={pasteDialogOpen} onOpenChange={setPasteDialogOpen}>
        <DialogContent className="max-w-md rounded-xl border border-border bg-card p-4 text-foreground shadow-xl">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">Paste captions</DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Paste .srt, .vtt, or plain text lines below, then click Import.
            </DialogDescription>
          </DialogHeader>

          <textarea
            rows={9}
            value={pasteDraft}
            onChange={(e) => setPasteDraft(e.target.value)}
            placeholder={"1\n00:00:01,000 --> 00:00:03,500\nHello world\n\nOr paste plain lines..."}
            className="w-full resize-y rounded-lg border border-input bg-muted/40 p-2.5 text-xs text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring"
          />

          <DialogFooter className="flex items-center justify-between gap-2 sm:justify-between">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!pasteDraft}
              onClick={() => setPasteDraft("")}
            >
              Clear
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPasteDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!pasteDraft.trim()}
                onClick={() => {
                  void importCaptionsFromText(pasteDraft).then((ok) => {
                    if (ok) {
                      setPasteDialogOpen(false);
                      setPasteDraft("");
                      setCaptionsListOpen(true);
                    }
                  });
                }}
              >
                Import
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {previewTarget && (
        <MediaAssetPreviewPopup
          key={previewTarget.asset.id}
          asset={previewTarget.asset}
          top={previewTarget.top}
          left={previewTarget.left}
          onClose={() => setPreviewTarget(null)}
          onAdd={() => addAssetToTimeline(previewTarget.asset)}
        />
      )}

      {assetContextMenu && (() => {
        const useBatch =
          multiSelectMode &&
          selectedAssetIds.includes(assetContextMenu.assetId) &&
          selectedAssetIds.length > 1;
        const targetIds = useBatch ? selectedAssetIds : [assetContextMenu.assetId];
        const menuLeft = Math.min(assetContextMenu.x, window.innerWidth - 208);
        const menuTop = Math.min(assetContextMenu.y, window.innerHeight - 156);
        return (
          <div
            ref={assetMenuRef}
            role="menu"
            style={{ left: menuLeft, top: menuTop }}
            className="fixed z-50 w-48 rounded-xl border border-border bg-card p-1.5 text-foreground shadow-xl"
            onContextMenu={(e) => e.preventDefault()}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => handleDeleteAssets(targetIds)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-destructive transition-colors hover:bg-destructive/10 cursor-pointer"
            >
              <Trash2Icon className="size-4 shrink-0" />
              <span>{useBatch ? `Delete (${targetIds.length})` : "Delete"}</span>
            </button>
            <div className="my-1 h-px bg-border" />
            <button
              type="button"
              role="menuitem"
              onClick={() => handleAddAssetsToTimeline(targetIds)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-foreground transition-colors hover:bg-accent cursor-pointer"
            >
              <ImagePlusIcon className="size-4 shrink-0 text-muted-foreground" />
              <span>{useBatch ? `Add (${targetIds.length}) to timeline` : "Add to timeline"}</span>
            </button>
            <div className="my-1 h-px bg-border" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                if (multiSelectMode) {
                  setMultiSelectMode(false);
                  setSelectedAssetIds([]);
                } else {
                  setMultiSelectMode(true);
                  setSelectedAssetIds([assetContextMenu.assetId]);
                }
                setAssetContextMenu(null);
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-foreground transition-colors hover:bg-accent cursor-pointer"
            >
              <CheckSquareIcon className="size-4 shrink-0 text-muted-foreground" />
              <span>{multiSelectMode ? "Exit multi-select" : "Select multiple"}</span>
            </button>
          </div>
        );
      })()}
    </aside>
  );
}

function MediaAssetPreviewPopup({
  asset,
  top,
  left,
  onClose,
  onAdd,
}: {
  asset: MediaAsset;
  top: number;
  left: number;
  onClose: () => void;
  onAdd: () => void;
}) {
  const popupRef = useRef<HTMLDivElement | null>(null);
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(asset.kind !== "image");
  const [currentMs, setCurrentMs] = useState(0);
  const [durationMs, setDurationMs] = useState(asset.durationMs);

  const src = isTauriRuntime()
    ? convertFileSrc(asset.previewPath ?? asset.path)
    : asset.previewPath ?? asset.path;

  useEffect(() => {
    const onDown = (ev: MouseEvent) => {
      if (popupRef.current && !popupRef.current.contains(ev.target as Node)) {
        onClose();
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const togglePlay = () => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
      setPlaying(true);
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  return (
    <div
      ref={popupRef}
      style={{ top, left }}
      className="fixed z-50 flex w-72 flex-col overflow-hidden rounded-xl border border-border bg-card p-2.5 text-foreground shadow-2xl"
    >
      {asset.kind === "image" ? (
        <div className="relative flex max-h-96 items-center justify-center overflow-hidden rounded-lg bg-black">
          <img
            src={asset.thumbnailDataUrl ?? src}
            alt={asset.name}
            className="max-h-96 w-full object-contain"
          />
          <button
            type="button"
            aria-label="Close preview"
            onClick={onClose}
            className="absolute top-2 right-2 flex size-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 cursor-pointer"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      ) : asset.kind === "video" ? (
        <div className="relative flex max-h-96 min-h-44 items-center justify-center overflow-hidden rounded-lg bg-black">
          <video
            ref={(el) => {
              mediaRef.current = el;
            }}
            src={src}
            poster={asset.thumbnailDataUrl ?? undefined}
            autoPlay
            playsInline
            onClick={togglePlay}
            onTimeUpdate={(e) => setCurrentMs(Math.round(e.currentTarget.currentTime * 1000))}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setDurationMs(Math.round(d * 1000));
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            className="max-h-96 w-full cursor-pointer object-contain"
          />
          <button
            type="button"
            aria-label="Close preview"
            onClick={onClose}
            className="absolute top-2 right-2 flex size-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 cursor-pointer"
          >
            <XIcon className="size-3.5" />
          </button>
          <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1.5 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 pt-5 pb-2 text-white">
            <input
              type="range"
              aria-label="Seek preview"
              min={0}
              max={Math.max(100, durationMs)}
              value={Math.min(currentMs, durationMs)}
              onChange={(e) => {
                const ms = Number(e.target.value);
                setCurrentMs(ms);
                if (mediaRef.current) mediaRef.current.currentTime = ms / 1000;
              }}
              className="h-1 w-full cursor-pointer accent-primary"
            />
            <div className="flex items-center justify-between text-[11px]">
              <button
                type="button"
                aria-label={playing ? "Pause preview" : "Play preview"}
                onClick={togglePlay}
                className="flex size-5 items-center justify-center rounded hover:bg-white/15 cursor-pointer"
              >
                {playing ? <PauseIcon className="size-3.5" /> : <PlayIcon className="size-3.5" />}
              </button>
              <span className="tabular-timecode text-white/90">
                {formatTimecode(currentMs)} &nbsp; {formatTimecode(durationMs)}
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div className="relative flex flex-col gap-2.5 rounded-lg bg-muted/60 p-3">
          <audio
            ref={(el) => {
              mediaRef.current = el;
            }}
            src={src}
            autoPlay
            onTimeUpdate={(e) => setCurrentMs(Math.round(e.currentTarget.currentTime * 1000))}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setDurationMs(Math.round(d * 1000));
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
          />
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-audio-waveform">
              <FileAudioIcon className="size-5" />
              <span className="text-xs font-medium text-foreground">Audio Preview</span>
            </div>
            <button
              type="button"
              aria-label="Close preview"
              onClick={onClose}
              className="flex size-5 items-center justify-center rounded-full text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
          <input
            type="range"
            aria-label="Seek audio preview"
            min={0}
            max={Math.max(100, durationMs)}
            value={Math.min(currentMs, durationMs)}
            onChange={(e) => {
              const ms = Number(e.target.value);
              setCurrentMs(ms);
              if (mediaRef.current) mediaRef.current.currentTime = ms / 1000;
            }}
            className="h-1 w-full cursor-pointer accent-primary"
          />
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <button
              type="button"
              aria-label={playing ? "Pause preview" : "Play preview"}
              onClick={togglePlay}
              className="flex size-6 items-center justify-center rounded-full bg-card border border-border text-foreground hover:border-ring cursor-pointer"
            >
              {playing ? <PauseIcon className="size-3" /> : <PlayIcon className="size-3" />}
            </button>
            <span className="tabular-timecode">
              {formatTimecode(currentMs)} / {formatTimecode(durationMs)}
            </span>
          </div>
        </div>
      )}

      <div className="mt-2 flex items-center justify-between gap-2 px-0.5">
        <span className="truncate text-xs text-muted-foreground" title={asset.name}>
          {asset.name}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              aria-label={`Add ${asset.name} to Timeline`}
              onClick={() => {
                onAdd();
                onClose();
              }}
              className="size-6 shrink-0 rounded-full"
            >
              <PlusIcon className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Add to Timeline</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}
