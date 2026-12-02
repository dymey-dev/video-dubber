import React, { useState } from "react";
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  ChevronDownIcon,
  PanelRightCloseIcon,
} from "lucide-react";
import type { CaptionAlignment } from "@/bindings/CaptionAlignment";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useEditor } from "@/store/editorStore";

interface InspectorPanelProps {
  width: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

function InspectorSection({
  title,
  defaultOpen = true,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="border-b border-border">
      <CollapsibleTrigger className="flex w-full items-center justify-between px-3 py-2.5 text-xs font-semibold text-foreground hover:bg-muted/60 cursor-pointer">
        <span>{title}</span>
        <ChevronDownIcon
          className={cn("size-3.5 text-muted-foreground transition-transform", open && "rotate-180")}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-3 px-3 pb-3 pt-1">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

export function InspectorPanel({ width, collapsed, onToggleCollapse }: InspectorPanelProps) {
  const { selectedClip, updateClipProps } = useEditor();

  if (collapsed) {
    return null;
  }

  return (
    <aside
      style={{ width }}
      aria-label="Inspector"
      className="flex h-full shrink-0 flex-col border-l border-border bg-card"
    >
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-border px-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-foreground">Inspector</span>
          {selectedClip && (
            <Badge variant="secondary" className="truncate max-w-28">
              {selectedClip.kind}
            </Badge>
          )}
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Collapse inspector panel"
              onClick={onToggleCollapse}
            >
              <PanelRightCloseIcon className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Collapse inspector</TooltipContent>
        </Tooltip>
      </div>

      <ScrollArea className="flex-1">
        {!selectedClip ? (
          <div className="flex h-48 items-center justify-center px-5 text-center">
            <p className="text-xs text-muted-foreground">Select a clip to edit its properties.</p>
          </div>
        ) : (
          <div className="flex flex-col">
            {selectedClip.kind === "video" && selectedClip.videoProps && (
              <>
                <InspectorSection title="Transform">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="pos-x">Position X</Label>
                      <Input
                        id="pos-x"
                        type="number"
                        value={selectedClip.videoProps.positionX}
                        onChange={(e) =>
                          updateClipProps(selectedClip.id, {
                            videoProps: { positionX: Number(e.target.value) || 0 },
                          })
                        }
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="pos-y">Position Y</Label>
                      <Input
                        id="pos-y"
                        type="number"
                        value={selectedClip.videoProps.positionY}
                        onChange={(e) =>
                          updateClipProps(selectedClip.id, {
                            videoProps: { positionY: Number(e.target.value) || 0 },
                          })
                        }
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <Label>Scale</Label>
                      <span className="tabular-timecode text-xs text-muted-foreground">
                        {Math.round(selectedClip.videoProps.scale)}%
                      </span>
                    </div>
                    <Slider
                      aria-label="Video scale"
                      min={10}
                      max={300}
                      step={1}
                      value={[selectedClip.videoProps.scale]}
                      onValueChange={([v]) =>
                        updateClipProps(selectedClip.id, { videoProps: { scale: v } }, false)
                      }
                      onValueCommit={([v]) =>
                        updateClipProps(selectedClip.id, { videoProps: { scale: v } }, true)
                      }
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <Label>Rotation</Label>
                      <span className="tabular-timecode text-xs text-muted-foreground">
                        {Math.round(selectedClip.videoProps.rotation)}°
                      </span>
                    </div>
                    <Slider
                      aria-label="Video rotation"
                      min={-180}
                      max={180}
                      step={1}
                      value={[selectedClip.videoProps.rotation]}
                      onValueChange={([v]) =>
                        updateClipProps(selectedClip.id, { videoProps: { rotation: v } }, false)
                      }
                      onValueCommit={([v]) =>
                        updateClipProps(selectedClip.id, { videoProps: { rotation: v } }, true)
                      }
                    />
                  </div>
                </InspectorSection>

                <InspectorSection title="Compositing">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <Label>Opacity</Label>
                      <span className="tabular-timecode text-xs text-muted-foreground">
                        {Math.round(selectedClip.videoProps.opacity)}%
                      </span>
                    </div>
                    <Slider
                      aria-label="Video opacity"
                      min={0}
                      max={100}
                      step={1}
                      value={[selectedClip.videoProps.opacity]}
                      onValueChange={([v]) =>
                        updateClipProps(selectedClip.id, { videoProps: { opacity: v } }, false)
                      }
                      onValueCommit={([v]) =>
                        updateClipProps(selectedClip.id, { videoProps: { opacity: v } }, true)
                      }
                    />
                  </div>
                </InspectorSection>
              </>
            )}

            {selectedClip.kind === "captions" && selectedClip.captionProps && (
              <InspectorSection title="Caption">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="caption-text">Text</Label>
                  <Input
                    id="caption-text"
                    value={selectedClip.captionProps.text}
                    onChange={(e) =>
                      updateClipProps(selectedClip.id, {
                        captionProps: { text: e.target.value },
                      })
                    }
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <Label>Font Size</Label>
                    <span className="tabular-timecode text-xs text-muted-foreground">
                      {selectedClip.captionProps.fontSize} px
                    </span>
                  </div>
                  <Slider
                    aria-label="Caption font size"
                    min={12}
                    max={72}
                    step={1}
                    value={[selectedClip.captionProps.fontSize]}
                    onValueChange={([v]) =>
                      updateClipProps(selectedClip.id, { captionProps: { fontSize: v } }, false)
                    }
                    onValueCommit={([v]) =>
                      updateClipProps(selectedClip.id, { captionProps: { fontSize: v } }, true)
                    }
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label>Alignment</Label>
                  <ToggleGroup
                    type="single"
                    value={selectedClip.captionProps.alignment}
                    onValueChange={(val) => {
                      if (!val) return;
                      updateClipProps(selectedClip.id, {
                        captionProps: { alignment: val as CaptionAlignment },
                      });
                    }}
                  >
                    <ToggleGroupItem value="left" aria-label="Align left" className="flex-1">
                      <AlignLeftIcon className="size-3.5" />
                    </ToggleGroupItem>
                    <ToggleGroupItem value="center" aria-label="Align center" className="flex-1">
                      <AlignCenterIcon className="size-3.5" />
                    </ToggleGroupItem>
                    <ToggleGroupItem value="right" aria-label="Align right" className="flex-1">
                      <AlignRightIcon className="size-3.5" />
                    </ToggleGroupItem>
                  </ToggleGroup>
                </div>
              </InspectorSection>
            )}

            {selectedClip.kind === "audio" && selectedClip.audioProps && (
              <>
                <InspectorSection title="Audio Levels">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <Label>Volume</Label>
                      <span className="tabular-timecode text-xs text-muted-foreground">
                        {Math.round(selectedClip.audioProps.volume)}%
                      </span>
                    </div>
                    <Slider
                      aria-label="Audio clip volume"
                      min={0}
                      max={200}
                      step={1}
                      value={[selectedClip.audioProps.volume]}
                      onValueChange={([v]) =>
                        updateClipProps(selectedClip.id, { audioProps: { volume: v } }, false)
                      }
                      onValueCommit={([v]) =>
                        updateClipProps(selectedClip.id, { audioProps: { volume: v } }, true)
                      }
                    />
                  </div>
                </InspectorSection>

                <InspectorSection title="Fades">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <Label>Fade In</Label>
                      <span className="tabular-timecode text-xs text-muted-foreground">
                        {(selectedClip.audioProps.fadeInMs / 1000).toFixed(1)}s
                      </span>
                    </div>
                    <Slider
                      aria-label="Audio fade in"
                      min={0}
                      max={Math.min(5000, selectedClip.durationMs)}
                      step={50}
                      value={[selectedClip.audioProps.fadeInMs]}
                      onValueChange={([v]) =>
                        updateClipProps(selectedClip.id, { audioProps: { fadeInMs: v } }, false)
                      }
                      onValueCommit={([v]) =>
                        updateClipProps(selectedClip.id, { audioProps: { fadeInMs: v } }, true)
                      }
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <Label>Fade Out</Label>
                      <span className="tabular-timecode text-xs text-muted-foreground">
                        {(selectedClip.audioProps.fadeOutMs / 1000).toFixed(1)}s
                      </span>
                    </div>
                    <Slider
                      aria-label="Audio fade out"
                      min={0}
                      max={Math.min(5000, selectedClip.durationMs)}
                      step={50}
                      value={[selectedClip.audioProps.fadeOutMs]}
                      onValueChange={([v]) =>
                        updateClipProps(selectedClip.id, { audioProps: { fadeOutMs: v } }, false)
                      }
                      onValueCommit={([v]) =>
                        updateClipProps(selectedClip.id, { audioProps: { fadeOutMs: v } }, true)
                      }
                    />
                  </div>
                </InspectorSection>
              </>
            )}
          </div>
        )}
      </ScrollArea>
    </aside>
  );
}
