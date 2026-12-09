import React, { Component, useEffect, useState } from "react";
import { AlertCircleIcon, PanelLeftOpenIcon, PanelRightOpenIcon, XIcon } from "lucide-react";
import { InspectorPanel } from "@/components/editor/InspectorPanel";
import { LibraryPanel } from "@/components/editor/LibraryPanel";
import { PreviewCanvas } from "@/components/editor/PreviewCanvas";
import { TimelinePanel } from "@/components/editor/TimelinePanel";
import { ToolRail } from "@/components/editor/ToolRail";
import { TopBar } from "@/components/editor/TopBar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useAudioSync } from "@/hooks/useAudioSync";
import { clamp } from "@/lib/timecode";
import { EditorProvider, useEditor } from "@/store/editorStore";

function EditorWorkspace() {
  useAudioSync();

  const {
    errorBanner,
    dismissError,
    hasPlayableMedia,
    selectedClipId,
    selectedClip,
    selectedClipIds,
    togglePlayback,
    undo,
    redo,
    selectAllClips,
    splitClipAtPlayhead,
    deleteClipLeftAtPlayhead,
    deleteClipRightAtPlayhead,
    toggleClipMarkerAtPlayhead,
    copyClip,
    cutClip,
    pasteClip,
    duplicateClip,
    separateAudioFromClip,
    updateClipProps,
    deleteClip,
    deleteClips,
  } = useEditor();

  const [libraryWidth, setLibraryWidth] = useState(264);
  const [libraryCollapsed, setLibraryCollapsed] = useState(false);

  const [inspectorWidth, setInspectorWidth] = useState(272);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);

  const [timelineHeight, setTimelineHeight] = useState(250);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextEntry =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (isTextEntry) return;

      if (e.code === "Space") {
        if (hasPlayableMedia) {
          e.preventDefault();
          togglePlayback();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        selectAllClips();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b" && selectedClipId) {
        e.preventDefault();
        splitClipAtPlayhead(selectedClipId);
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && selectedClipId) {
        const k = e.key.toLowerCase();
        if (k === "q") {
          e.preventDefault();
          deleteClipLeftAtPlayhead(selectedClipId);
          return;
        }
        if (k === "w") {
          e.preventDefault();
          deleteClipRightAtPlayhead(selectedClipId);
          return;
        }
        if (
          k === "m" &&
          selectedClip &&
          (selectedClip.kind === "video" || selectedClip.kind === "audio")
        ) {
          e.preventDefault();
          toggleClipMarkerAtPlayhead(selectedClip.id);
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && selectedClipId) {
        e.preventDefault();
        copyClip(selectedClipId);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "x" && selectedClipId) {
        e.preventDefault();
        cutClip(selectedClipId);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
        e.preventDefault();
        pasteClip();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && selectedClipId) {
        e.preventDefault();
        duplicateClip(selectedClipId);
        return;
      }

      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === "s" &&
        selectedClipId
      ) {
        e.preventDefault();
        void separateAudioFromClip(selectedClipId);
        return;
      }

      if (
        e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        selectedClip?.kind === "video" &&
        selectedClip.videoProps
      ) {
        const k = e.key.toLowerCase();
        if (k === "h") {
          e.preventDefault();
          updateClipProps(selectedClip.id, {
            videoProps: { flipHorizontal: !selectedClip.videoProps.flipHorizontal },
          });
          return;
        }
        if (k === "v") {
          e.preventDefault();
          updateClipProps(selectedClip.id, {
            videoProps: { flipVertical: !selectedClip.videoProps.flipVertical },
          });
          return;
        }
      }

      if (
        (e.key === "Delete" || e.key === "Backspace") &&
        (selectedClipIds.length > 0 || selectedClipId)
      ) {
        e.preventDefault();
        if (selectedClipIds.length > 1) {
          deleteClips(selectedClipIds);
        } else if (selectedClipId) {
          deleteClip(selectedClipId);
        }
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextEntry =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (!isTextEntry) {
        e.preventDefault();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("contextmenu", onContextMenu);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("contextmenu", onContextMenu);
    };
  }, [
    hasPlayableMedia,
    selectedClipId,
    selectedClip,
    selectedClipIds,
    togglePlayback,
    undo,
    redo,
    selectAllClips,
    splitClipAtPlayhead,
    deleteClipLeftAtPlayhead,
    deleteClipRightAtPlayhead,
    toggleClipMarkerAtPlayhead,
    copyClip,
    cutClip,
    pasteClip,
    duplicateClip,
    separateAudioFromClip,
    updateClipProps,
    deleteClip,
    deleteClips,
  ]);

  const startLibraryResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = libraryWidth;
    const onMove = (ev: MouseEvent) => {
      setLibraryWidth(clamp(startW + (ev.clientX - startX), 200, 420));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startInspectorResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = inspectorWidth;
    const onMove = (ev: MouseEvent) => {
      setInspectorWidth(clamp(startW - (ev.clientX - startX), 220, 420));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startTimelineResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = timelineHeight;
    const onMove = (ev: MouseEvent) => {
      const maxH = Math.max(200, window.innerHeight - 280);
      setTimelineHeight(clamp(startH - (ev.clientY - startY), 170, maxH));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
      <TopBar />

      {errorBanner && (
        <div className="border-b border-border bg-card px-3 py-2">
          <Alert variant="destructive" className="pr-8">
            <AlertCircleIcon />
            <AlertTitle>{errorBanner.message}</AlertTitle>
            {errorBanner.details && <AlertDescription>{errorBanner.details}</AlertDescription>}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Dismiss error"
              onClick={dismissError}
              className="absolute top-2 right-2 text-destructive hover:text-destructive"
            >
              <XIcon className="size-3.5" />
            </Button>
          </Alert>
        </div>
      )}

      {/* Main workspace below TopBar */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: ToolRail + LibraryPanel extending to bottom */}
        <ToolRail onSelectTool={() => setLibraryCollapsed(false)} />

        <LibraryPanel
          width={libraryWidth}
          collapsed={libraryCollapsed}
          onToggleCollapse={() => setLibraryCollapsed(true)}
        />

        {!libraryCollapsed ? (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize library panel"
            onMouseDown={startLibraryResize}
            className="w-1 shrink-0 cursor-ew-resize bg-transparent hover:bg-ring/30"
          />
        ) : (
          <div className="flex shrink-0 flex-col items-center border-r border-border bg-card py-2 px-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Expand library panel"
                  onClick={() => setLibraryCollapsed(false)}
                >
                  <PanelLeftOpenIcon className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Expand library</TooltipContent>
            </Tooltip>
          </div>
        )}

        {/* Right workspace: Preview + Inspector above Timeline */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <PreviewCanvas />

            {!inspectorCollapsed ? (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize inspector panel"
                onMouseDown={startInspectorResize}
                className="w-1 shrink-0 cursor-ew-resize bg-transparent hover:bg-ring/30"
              />
            ) : (
              <div className="flex shrink-0 flex-col items-center border-l border-border bg-card py-2 px-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Expand inspector panel"
                      onClick={() => setInspectorCollapsed(false)}
                    >
                      <PanelRightOpenIcon className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Expand inspector</TooltipContent>
                </Tooltip>
              </div>
            )}

            <InspectorPanel
              width={inspectorWidth}
              collapsed={inspectorCollapsed}
              onToggleCollapse={() => setInspectorCollapsed(true)}
            />
          </div>

          <TimelinePanel height={timelineHeight} onResizeStart={startTimelineResize} />
        </div>
      </div>

    </div>
  );
}

class ErrorBoundary extends Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-screen w-screen items-center justify-center bg-background p-6 text-foreground">
          <div className="max-w-lg rounded-md border border-destructive/40 bg-card p-5">
            <h1 className="text-sm font-semibold text-destructive">Application Error</h1>
            <p className="mt-2 text-xs text-muted-foreground">{this.state.error.message}</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  return (
    <ErrorBoundary>
      <TooltipProvider>
        <EditorProvider>
          <EditorWorkspace />
        </EditorProvider>
      </TooltipProvider>
    </ErrorBoundary>
  );
}

export default App;
