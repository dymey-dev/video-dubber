import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  CaptionsIcon,
  FileAudioIcon,
  FileVideoIcon,
  PanelLeftCloseIcon,
  PlusIcon,
  SparklesIcon,
  UploadIcon,
} from "lucide-react";
import type { MediaAsset } from "@/bindings/MediaAsset";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isTauriRuntime } from "@/lib/commands";
import { formatTimecode } from "@/lib/timecode";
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
    addAudioTrack,
    updateClipProps,
  } = useEditor();

  const [captionText, setCaptionText] = useState("New caption");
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
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-cutline-asset", asset.id);
        e.dataTransfer.effectAllowed = "copy";
      }}
      className="group flex flex-col gap-1.5 rounded-md border border-border bg-card p-2 transition-colors hover:border-ring/60 cursor-grab active:cursor-grabbing"
    >
      <div className="relative flex h-24 w-full items-center justify-center overflow-hidden rounded-sm bg-muted">
        {asset.kind === "video" && asset.thumbnailDataUrl ? (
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
                    Click Import Media or drag and drop local video, WAV, or MP3 files here.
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

          {(activeTool === "text" || activeTool === "captions") && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="caption-draft-input">Caption Text</Label>
                <Input
                  id="caption-draft-input"
                  value={captionText}
                  onChange={(e) => setCaptionText(e.target.value)}
                  placeholder="Enter caption text..."
                />
              </div>
              <Button
                variant="default"
                size="sm"
                onClick={() => addCaptionClip(captionText)}
              >
                <CaptionsIcon data-icon="inline-start" />
                Add Caption at Playhead
              </Button>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Captions are placed on the Captions track at the current playhead position and can
                be styled in the Inspector.
              </p>
            </div>
          )}

          {activeTool === "effects" && (
            <div className="flex flex-col gap-3">
              {selectedClip?.kind === "video" && selectedClip.videoProps ? (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-foreground">Quick Presets</span>
                    <Badge variant="secondary">{selectedClip.name}</Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        updateClipProps(selectedClip.id, {
                          videoProps: { opacity: 100, scale: 100, rotation: 0 },
                        })
                      }
                    >
                      <SparklesIcon data-icon="inline-start" />
                      Reset
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        updateClipProps(selectedClip.id, {
                          videoProps: { opacity: 70 },
                        })
                      }
                    >
                      70% Opacity
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        updateClipProps(selectedClip.id, {
                          videoProps: { scale: 115 },
                        })
                      }
                    >
                      Zoom 115%
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        updateClipProps(selectedClip.id, {
                          videoProps: { rotation: 90 },
                        })
                      }
                    >
                      Rotate 90°
                    </Button>
                  </div>
                </>
              ) : (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  Select a video clip on the Timeline to apply quick transform or opacity presets.
                </p>
              )}
            </div>
          )}
        </div>
      </ScrollArea>
    </aside>
  );
}
