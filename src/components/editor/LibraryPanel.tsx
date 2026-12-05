import { useEffect, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  CaptionsIcon,
  FileAudioIcon,
  FileVideoIcon,
  PanelLeftCloseIcon,
  PlayIcon,
  PlusIcon,
  SparklesIcon,
  Trash2Icon,
  UploadCloudIcon,
  UploadIcon,
} from "lucide-react";
import type { MediaAsset } from "@/bindings/MediaAsset";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
    addCaptionClip,
    importCaptionFile,
    addAudioTrack,
    updateClipProps,
    voiceProfiles,
    applyVoiceProfileToAllCaptions,
    addEffectClip,
    startLibraryDrag,
    selectClip,
    deleteClip,
    setCurrentTimeMs,
    setIsPlaying,
  } = useEditor();

  const [captionsListOpen, setCaptionsListOpen] = useState(false);
  const [isDragHover, setIsDragHover] = useState(false);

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

  const renderAssetCard = (asset: MediaAsset) => (
    <div
      key={asset.id}
      onMouseDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
        e.preventDefault();
        startLibraryDrag({ kind: "asset", asset }, e.clientX, e.clientY);
      }}
      className="group flex select-none flex-col gap-1.5 rounded-md border border-border bg-card p-2 transition-colors hover:border-ring/60 cursor-grab active:cursor-grabbing"
    >
      <div className="relative flex h-24 w-full items-center justify-center overflow-hidden rounded-sm bg-muted">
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
        <span className="tabular-timecode absolute right-1.5 bottom-1.5 rounded bg-foreground/80 px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground">
          {formatTimecode(asset.durationMs)}
        </span>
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
        <span className="text-xs font-semibold capitalize text-foreground">{activeTool}</span>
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
        <div className="flex flex-col gap-3 p-3">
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
                <div className="grid grid-cols-2 gap-2">
                  {project.assets.map(renderAssetCard)}
                </div>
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
                <div className="grid grid-cols-2 gap-2">
                  {audioAssets.map(renderAssetCard)}
                </div>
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
                </>
              ) : (
                <>
                  {/* Top: Generate captions quick icon bar */}
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Generate captions
                    </span>
                    <div className="grid grid-cols-2 gap-2">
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
                  <div
                    onMouseDown={(e) => {
                      if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
                      e.preventDefault();
                      startLibraryDrag(
                        { kind: "effect", effectType: "blur", label: "Blur" },
                        e.clientX,
                        e.clientY
                      );
                    }}
                    className="group relative flex select-none cursor-grab flex-col overflow-hidden rounded-lg border border-border/80 bg-card transition-colors hover:border-primary/60 active:cursor-grabbing"
                  >
                    <div className="relative flex h-16 items-center justify-center overflow-hidden bg-muted/60">
                      <div className="absolute inset-0 bg-gradient-to-br from-primary/20 via-muted to-accent/20 blur-[3px]" />
                      <SparklesIcon className="relative z-10 size-5 text-primary" />
                      <Button
                        type="button"
                        variant="secondary"
                        size="icon-sm"
                        className="absolute right-1.5 bottom-1.5 z-10 opacity-0 shadow-sm transition-opacity group-hover:opacity-100"
                        onClick={(e) => {
                          e.stopPropagation();
                          addEffectClip("blur", 50);
                        }}
                        title="Add Blur effect clip"
                      >
                        <PlusIcon className="size-3.5" />
                      </Button>
                    </div>
                    <div className="flex items-center justify-between px-2 py-1.5">
                      <span className="text-xs font-medium text-foreground">Blur</span>
                      <Badge variant="outline" className="px-1 py-0 text-[9px]">
                        50%
                      </Badge>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </ScrollArea>
    </aside>
  );
}
