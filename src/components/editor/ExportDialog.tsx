import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import {
  CaptionsIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  FilmIcon,
  FolderOpenIcon,
  LayersIcon,
  Loader2Icon,
  MoreHorizontalIcon,
  XCircleIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { commands, isTauriRuntime, normalizeAppError } from "@/lib/commands";
import { useEditor } from "@/store/editorStore";

interface ExportPopoverProps {
  children: React.ReactNode;
}

type ExportView = "menu" | "settings" | "batch";

interface BatchQueueItem {
  id: string;
  name: string;
  selected: boolean;
  status: "idle" | "queued" | "running" | "done" | "error";
  percent: number;
  error?: string;
}

function formatSrtTimestamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3_600_000);
  const minutes = Math.floor((clamped % 3_600_000) / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  const millis = clamped % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(
    seconds
  ).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

export function ExportPopover({ children }: ExportPopoverProps) {
  const { project, timelines, getTimelineProjects, exportDir } = useEditor();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<ExportView>("menu");
  const [moreOpen, setMoreOpen] = useState(false);
  const [captionsOpen, setCaptionsOpen] = useState(false);

  const [exportName, setExportName] = useState(project.name);
  const [resolution, setResolution] = useState("720p");
  const [quality, setQuality] = useState("medium");
  const [fps, setFps] = useState("30");
  const [format, setFormat] = useState("mp4");
  const [burnCaptions, setBurnCaptions] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [confirmQuitOpen, setConfirmQuitOpen] = useState(false);
  const [exportPercent, setExportPercent] = useState(0);
  const [exportOutputPath, setExportOutputPath] = useState<string | null>(null);
  const [exportState, setExportState] = useState<"exporting" | "success" | "error">("exporting");
  const [exportErrorText, setExportErrorText] = useState<string | null>(null);
  const cancelRequestedRef = useRef(false);
  const [batchDir, setBatchDir] = useState<string>(() => exportDir || "");
  const [batchItems, setBatchItems] = useState<BatchQueueItem[]>([]);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const batchCancelledRef = useRef(false);
  const [submitMessage, setSubmitMessage] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (open) {
      setView("menu");
      setMoreOpen(false);
      setCaptionsOpen(false);
      setExportName(project.name);
      setSubmitMessage(null);
      if (!batchDir && exportDir) {
        setBatchDir(exportDir);
      }
    }
  }, [open, project.name, batchDir, exportDir]);

  const coverThumbSrc = useMemo(() => {
    const firstVisualClip = [...project.clips]
      .filter((c) => c.kind === "video" && c.assetId)
      .sort((a, b) => a.startMs - b.startMs)[0];
    if (!firstVisualClip) return null;
    if (firstVisualClip.thumbnails[0]) return firstVisualClip.thumbnails[0];
    const asset = project.assets.find((a) => a.id === firstVisualClip.assetId);
    if (!asset) return null;
    if (asset.thumbnailDataUrl) return asset.thumbnailDataUrl;
    if (asset.kind === "image") {
      return isTauriRuntime() ? convertFileSrc(asset.path) : asset.path;
    }
    return null;
  }, [project.clips, project.assets]);

  const captionClips = useMemo(
    () =>
      [...project.clips]
        .filter((c) => c.kind === "captions")
        .sort((a, b) => a.startMs - b.startMs),
    [project.clips]
  );

  const initBatchQueue = () => {
    const playable = timelines.filter((t) => t.hasPlayableMedia);
    setBatchItems(
      playable.map((t) => ({
        id: t.id,
        name: t.name,
        selected: true,
        status: "idle",
        percent: 0,
      }))
    );
  };

  const handleBrowseBatchDir = async () => {
    if (!isTauriRuntime()) return;
    const chosen = await openDialog({ directory: true, multiple: false });
    if (typeof chosen === "string" && chosen) {
      setBatchDir(chosen);
    }
  };

  const runBatchExport = async () => {
    const targets = batchItems.filter((item) => item.selected);
    if (targets.length === 0) return;
    if (!isTauriRuntime()) {
      setSubmitMessage({
        kind: "error",
        text: "Batch export requires the desktop app runtime.",
      });
      return;
    }
    let outDir = batchDir;
    if (!outDir) {
      const chosen = await openDialog({ directory: true, multiple: false });
      if (typeof chosen !== "string" || !chosen) return;
      outDir = chosen;
      setBatchDir(chosen);
    }

    const allProjects = new Map(getTimelineProjects().map((p) => [p.id, p]));
    const sep = outDir.includes("\\") ? "\\" : "/";
    const cleanDir = outDir.replace(/[\\/]+$/, "");

    batchCancelledRef.current = false;
    setIsBatchRunning(true);
    setSubmitMessage(null);
    setBatchItems((prev) =>
      prev.map((it) =>
        it.selected ? { ...it, status: "queued", percent: 0, error: undefined } : it
      )
    );

    let completedCount = 0;
    for (const item of targets) {
      if (batchCancelledRef.current) break;
      const tlData = allProjects.get(item.id);
      if (!tlData) continue;

      const safeFile =
        item.name
          .trim()
          .replace(/[<>:"/\\|?*]+/g, "_")
          .replace(/\s+/g, " ") || item.id;
      const outPath = `${cleanDir}${sep}${safeFile}.${format}`;

      setBatchItems((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, status: "running", percent: 0 } : it))
      );

      let unlisten: (() => void) | undefined;
      try {
        unlisten = await listen<{ percent: number }>("export-progress", (ev) => {
          setBatchItems((prev) =>
            prev.map((it) =>
              it.id === item.id ? { ...it, percent: Math.round(ev.payload.percent) } : it
            )
          );
        });
        await commands.exportProject({
          project: tlData.project,
          outputPath: outPath,
          settings: {
            resolution: format === "gif" ? "720p" : resolution,
            fps: Number(fps),
            format,
            quality,
            burnCaptions,
            previewWidth: null,
            previewHeight: null,
          },
        });
        completedCount += 1;
        setBatchItems((prev) =>
          prev.map((it) => (it.id === item.id ? { ...it, status: "done", percent: 100 } : it))
        );
      } catch (err) {
        const appErr = normalizeAppError(err);
        setBatchItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? { ...it, status: "error", error: appErr.details || appErr.message }
              : it
          )
        );
      } finally {
        unlisten?.();
      }
    }

    setIsBatchRunning(false);
    if (!batchCancelledRef.current) {
      setSubmitMessage({
        kind: "success",
        text: `Batch export finished (${completedCount}/${targets.length} timelines) in ${cleanDir}`,
      });
    }
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (isExporting && !nextOpen) return;
    setOpen(nextOpen);
  };

  const runVideoOrGifExport = async (targetFormat: string, targetFps: number) => {
    setSubmitMessage(null);
    const safeName = (exportName.trim() || project.name || "export").replace(/[\\/:*?"<>|]/g, "_");
    let unlistenProgress: (() => void) | null = null;
    try {
      let outputPath = `${safeName}.${targetFormat}`;
      if (isTauriRuntime()) {
        const filterName =
          targetFormat === "gif"
            ? "GIF Animation"
            : targetFormat === "mov"
              ? "QuickTime Movie"
              : "MP4 Video";
        const sep = exportDir.includes("\\") ? "\\" : "/";
        const defaultFullPath =
          exportDir && !exportDir.startsWith("%")
            ? `${exportDir.replace(/[\\/]+$/, "")}${sep}${outputPath}`
            : outputPath;
        const chosen = await saveDialog({
          defaultPath: defaultFullPath,
          filters: [{ name: filterName, extensions: [targetFormat] }],
        });
        if (!chosen) return;
        outputPath = chosen;
      }

      // Close popover and open centered export progress modal
      cancelRequestedRef.current = false;
      setOpen(false);
      setMoreOpen(false);
      setCaptionsOpen(false);
      setExportOutputPath(outputPath);
      setExportPercent(0);
      setExportErrorText(null);
      setExportState("exporting");
      setConfirmQuitOpen(false);
      setExportModalOpen(true);
      setIsExporting(true);

      if (isTauriRuntime()) {
        unlistenProgress = await listen<{ percent: number }>("export-progress", (event) => {
          setExportPercent(event.payload.percent);
        });
      }

      await commands.exportProject({
        project,
        outputPath,
        settings: {
          resolution: targetFormat === "gif" ? "720p" : resolution,
          fps: targetFps,
          format: targetFormat,
          quality,
          burnCaptions,
          previewWidth: null,
          previewHeight: null,
        },
      });

      if (!cancelRequestedRef.current) {
        setExportPercent(100);
        setExportState("success");
      }
    } catch (err) {
      if (cancelRequestedRef.current) {
        setExportModalOpen(false);
        setConfirmQuitOpen(false);
      } else {
        const appErr = normalizeAppError(err);
        setExportState("error");
        setExportErrorText(appErr.details ? `${appErr.message} ${appErr.details}` : appErr.message);
      }
    } finally {
      unlistenProgress?.();
      setIsExporting(false);
    }
  };

  const handleConfirmQuitExport = async () => {
    cancelRequestedRef.current = true;
    setConfirmQuitOpen(false);
    setExportModalOpen(false);
    if (isTauriRuntime()) {
      await commands.cancelExport().catch(() => {});
    }
  };

  const handleDownloadCaptions = async (ext: "srt" | "txt") => {
    setSubmitMessage(null);
    if (captionClips.length === 0) {
      setSubmitMessage({
        kind: "error",
        text: "No captions on the Timeline to export.",
      });
      return;
    }

    const content =
      ext === "srt"
        ? captionClips
            .map((clip, idx) => {
              const text = (clip.captionProps?.text || clip.name).trim();
              const start = formatSrtTimestamp(clip.startMs);
              const end = formatSrtTimestamp(clip.startMs + clip.durationMs);
              return `${idx + 1}\n${start} --> ${end}\n${text}`;
            })
            .join("\n\n") + "\n"
        : captionClips
            .map((clip) => (clip.captionProps?.text || clip.name).trim())
            .filter(Boolean)
            .join("\n") + "\n";

    const safeName = (exportName.trim() || project.name || "captions").replace(/[\\/:*?"<>|]/g, "_");
    try {
      if (isTauriRuntime()) {
        const sep = exportDir.includes("\\") ? "\\" : "/";
        const defaultCapPath =
          exportDir && !exportDir.startsWith("%")
            ? `${exportDir.replace(/[\\/]+$/, "")}${sep}${safeName}.${ext}`
            : `${safeName}.${ext}`;
        const chosen = await saveDialog({
          defaultPath: defaultCapPath,
          filters: [
            {
              name: ext === "srt" ? "SRT Subtitles" : "Text File",
              extensions: [ext],
            },
          ],
        });
        if (!chosen) return;
        await writeTextFile(chosen, content);
        setSubmitMessage({ kind: "success", text: `Saved captions to ${chosen}` });
      } else {
        const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${safeName}.${ext}`;
        a.click();
        URL.revokeObjectURL(url);
        setSubmitMessage({ kind: "success", text: `Downloaded ${safeName}.${ext}` });
      }
      setMoreOpen(false);
      setCaptionsOpen(false);
    } catch (err) {
      const appErr = normalizeAppError(err);
      setSubmitMessage({
        kind: "error",
        text: appErr.details ? `${appErr.message} ${appErr.details}` : appErr.message,
      });
    }
  };

  return (
    <>
      <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        className={
          view === "menu"
            ? "w-[330px] overflow-visible rounded-2xl border border-border bg-card p-4 text-foreground shadow-xl"
            : "w-[330px] rounded-2xl border border-border bg-card p-5 text-foreground shadow-xl"
        }
      >
        {view === "menu" ? (
          <div className="relative flex flex-col gap-3">
            {/* Primary row: Download > + ... */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isExporting}
                onClick={() => {
                  setMoreOpen(false);
                  setCaptionsOpen(false);
                  setView("settings");
                }}
                className="flex h-12 flex-1 items-center justify-between rounded-xl bg-muted/75 px-3 text-left transition-colors hover:bg-muted disabled:opacity-50 cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <span className="flex size-7 items-center justify-center rounded-lg bg-card text-foreground shadow-xs">
                    <DownloadIcon className="size-4" />
                  </span>
                  <span className="text-xs font-semibold">Download</span>
                </span>
                <ChevronRightIcon className="size-4 text-muted-foreground" />
              </button>

              <button
                type="button"
                aria-label="More export options"
                disabled={isExporting}
                onClick={() => {
                  setMoreOpen((prev) => !prev);
                  setCaptionsOpen(false);
                }}
                className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-muted/75 text-foreground transition-colors hover:bg-muted disabled:opacity-50 cursor-pointer"
              >
                <MoreHorizontalIcon className="size-4" />
              </button>
            </div>

            <button
              type="button"
              disabled={isExporting || isBatchRunning}
              onClick={() => {
                setMoreOpen(false);
                setCaptionsOpen(false);
                initBatchQueue();
                setView("batch");
              }}
              className="flex h-11 w-full items-center justify-between rounded-xl bg-muted/75 px-3 text-left transition-colors hover:bg-muted disabled:opacity-50 cursor-pointer"
            >
              <span className="flex items-center gap-2.5">
                <span className="flex size-7 items-center justify-center rounded-lg bg-card text-foreground shadow-xs">
                  <LayersIcon className="size-4" />
                </span>
                <span className="text-xs font-semibold">Batch Export Queue</span>
              </span>
              <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span>{timelines.filter((t) => t.hasPlayableMedia).length}</span>
                <ChevronRightIcon className="size-4" />
              </span>
            </button>

            {/* Secondary floating menu for ... */}
            {moreOpen && (
              <div className="relative flex flex-col items-end">
                <div className="w-52 rounded-xl border border-border bg-card p-1.5 shadow-lg">
                  <button
                    type="button"
                    disabled={isExporting || project.clips.length === 0}
                    onClick={() => {
                      setMoreOpen(false);
                      void runVideoOrGifExport("gif", 15);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors hover:bg-muted disabled:opacity-50 cursor-pointer"
                  >
                    <span className="w-6 text-center text-[10px] font-bold tracking-tight">
                      GIF
                    </span>
                    <span>{isExporting ? "Exporting GIF..." : "Download GIF"}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => setCaptionsOpen((prev) => !prev)}
                    className="flex w-full items-center justify-between rounded-lg bg-muted/60 px-2.5 py-2 text-left text-xs font-medium transition-colors hover:bg-muted cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <CaptionsIcon className="size-4 shrink-0" />
                      <span>Download captions</span>
                    </span>
                    <ChevronRightIcon className="size-3.5 text-muted-foreground" />
                  </button>
                </div>

                {/* Captions format submenu (SRT / TXT) */}
                {captionsOpen && (
                  <div className="absolute top-10 right-54 z-10 w-40 rounded-xl border border-border bg-card p-1.5 shadow-lg">
                    <button
                      type="button"
                      onClick={() => void handleDownloadCaptions("srt")}
                      className="flex w-full items-center rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors hover:bg-muted cursor-pointer"
                    >
                      SRT file
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadCaptions("txt")}
                      className="flex w-full items-center rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors hover:bg-muted cursor-pointer"
                    >
                      TXT file
                    </button>
                  </div>
                )}
              </div>
            )}

            {isExporting && (
              <div className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
                <Loader2Icon className="size-3.5 animate-spin" />
                <span>Exporting...</span>
              </div>
            )}

            {submitMessage && (
              <p
                className={
                  submitMessage.kind === "success"
                    ? "rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-300 break-all"
                    : "max-h-24 overflow-y-auto rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] text-destructive break-words"
                }
              >
                {submitMessage.text}
              </p>
            )}
          </div>
        ) : view === "settings" ? (
          <div className="flex flex-col gap-4">
            {/* Header */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Back to export menu"
                disabled={isExporting}
                onClick={() => {
                  setSubmitMessage(null);
                  setView("menu");
                }}
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50 cursor-pointer"
              >
                <ChevronLeftIcon className="size-4" />
              </button>
              <h2 className="text-sm font-semibold tracking-tight">Export settings</h2>
            </div>

            {/* Video cover */}
            <div className="flex items-start justify-between gap-3">
              <span className="pt-0.5 text-xs font-medium text-foreground">Video cover</span>
              <div className="flex h-20 w-14 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
                {coverThumbSrc ? (
                  <img
                    src={coverThumbSrc}
                    alt="Video cover"
                    className="size-full object-cover"
                    draggable={false}
                  />
                ) : (
                  <FilmIcon className="size-5 text-muted-foreground" />
                )}
              </div>
            </div>

            {/* Name */}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="export-name" className="text-xs font-medium">
                Name
              </Label>
              <Input
                id="export-name"
                value={exportName}
                disabled={isExporting}
                onChange={(e) => setExportName(e.target.value)}
                className="h-9 rounded-lg border-transparent bg-muted/70 px-3 text-xs font-medium focus-visible:border-input focus-visible:bg-background"
              />
            </div>

            {/* Resolution */}
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs font-medium">Resolution</Label>
              <Select value={resolution} onValueChange={setResolution} disabled={isExporting}>
                <SelectTrigger className="h-9 w-full rounded-lg border-transparent bg-muted/70 px-3 text-xs font-medium">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="720p">720p</SelectItem>
                    <SelectItem value="1080p">1080p</SelectItem>
                    <SelectItem value="4k">2160p (4K)</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            {/* Quality */}
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs font-medium">Quality</Label>
              <Select value={quality} onValueChange={setQuality} disabled={isExporting}>
                <SelectTrigger className="h-9 w-full rounded-lg border-transparent bg-muted/70 px-3 text-xs font-medium">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="draft">Draft (Fast)</SelectItem>
                    <SelectItem value="medium">Recommended quality</SelectItem>
                    <SelectItem value="high">High quality</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            {/* Frame rate */}
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs font-medium">Frame rate</Label>
              <Select value={fps} onValueChange={setFps} disabled={isExporting}>
                <SelectTrigger className="h-9 w-full rounded-lg border-transparent bg-muted/70 px-3 text-xs font-medium">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="24">24fps</SelectItem>
                    <SelectItem value="30">30fps</SelectItem>
                    <SelectItem value="60">60fps</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            {/* Format */}
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs font-medium">Format</Label>
              <Select value={format} onValueChange={setFormat} disabled={isExporting}>
                <SelectTrigger className="h-9 w-full rounded-lg border-transparent bg-muted/70 px-3 text-xs font-medium">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="mp4">MP4</SelectItem>
                    <SelectItem value="mov">MOV</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            {/* Burn captions / subtitles */}
            <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2">
              <div className="flex flex-col">
                <Label htmlFor="export-burn-captions" className="text-xs font-medium cursor-pointer">
                  Burn captions / subtitles
                </Label>
                <span className="text-[10px] text-muted-foreground">
                  Turn off if captions are only for TTS audio
                </span>
              </div>
              <Switch
                id="export-burn-captions"
                checked={burnCaptions}
                onCheckedChange={setBurnCaptions}
                disabled={isExporting}
              />
            </div>

            {submitMessage && (
              <p
                className={
                  submitMessage.kind === "success"
                    ? "rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-300 break-all"
                    : "max-h-24 overflow-y-auto rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] text-destructive break-words"
                }
              >
                {submitMessage.text}
              </p>
            )}

            <Button
              type="button"
              disabled={isExporting || project.clips.length === 0}
              onClick={() => void runVideoOrGifExport(format, Number(fps))}
              className="mt-1 h-10 w-full rounded-xl text-xs font-semibold"
            >
              {isExporting && <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />}
              {isExporting ? "Exporting..." : "Export"}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Back to export menu"
                disabled={isBatchRunning}
                onClick={() => setView("menu")}
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50 cursor-pointer"
              >
                <ChevronLeftIcon className="size-4" />
              </button>
              <span className="text-sm font-semibold">Batch Export Queue</span>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label className="text-xs text-muted-foreground">Output folder</Label>
              <div className="flex items-center gap-1.5">
                <Input
                  readOnly
                  value={batchDir}
                  placeholder="Choose destination folder..."
                  className="h-8 flex-1 rounded-lg border-transparent bg-muted/70 text-xs"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="icon-sm"
                  aria-label="Browse output folder"
                  disabled={isBatchRunning}
                  onClick={() => void handleBrowseBatchDir()}
                  className="size-8 shrink-0"
                >
                  <FolderOpenIcon className="size-3.5" />
                </Button>
              </div>
            </div>

            <div className="flex max-h-44 flex-col gap-1.5 overflow-y-auto pr-0.5">
              {batchItems.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  No timelines with playable media.
                </p>
              ) : (
                batchItems.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => {
                      if (isBatchRunning) return;
                      setBatchItems((prev) =>
                        prev.map((it) =>
                          it.id === item.id ? { ...it, selected: !it.selected } : it
                        )
                      );
                    }}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-2.5 py-2 text-xs cursor-pointer hover:bg-muted/70"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={
                          item.selected
                            ? "flex size-4 shrink-0 items-center justify-center rounded border border-primary bg-primary text-primary-foreground"
                            : "flex size-4 shrink-0 items-center justify-center rounded border border-border bg-card text-transparent"
                        }
                      >
                        <CheckIcon className="size-3" />
                      </span>
                      <span className="truncate font-medium">{item.name}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 text-[11px]">
                      {item.status === "queued" && (
                        <span className="text-muted-foreground">Queued</span>
                      )}
                      {item.status === "running" && (
                        <span className="flex items-center gap-1 text-primary tabular-timecode">
                          <Loader2Icon className="size-3 animate-spin" />
                          {item.percent}%
                        </span>
                      )}
                      {item.status === "done" && (
                        <CheckCircle2Icon className="size-3.5 text-emerald-500" />
                      )}
                      {item.status === "error" && (
                        <span title={item.error}>
                          <XCircleIcon className="size-3.5 text-destructive" />
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="flex items-center justify-between rounded-lg bg-muted/50 px-2.5 py-1.5 text-[11px] text-muted-foreground">
              <span>
                {format.toUpperCase()} · {format === "gif" ? "720p" : resolution} · {fps}fps
              </span>
              <span>{burnCaptions ? "Burn captions" : "No captions"}</span>
            </div>

            {submitMessage && (
              <p
                className={
                  submitMessage.kind === "success"
                    ? "rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-300 break-all"
                    : "max-h-24 overflow-y-auto rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] text-destructive break-words"
                }
              >
                {submitMessage.text}
              </p>
            )}

            <div className="flex items-center gap-2">
              {isBatchRunning ? (
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => {
                    batchCancelledRef.current = true;
                    void commands.cancelExport();
                  }}
                  className="h-9 w-full rounded-xl text-xs font-semibold"
                >
                  Cancel Queue
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled={batchItems.filter((i) => i.selected).length === 0}
                  onClick={() => void runBatchExport()}
                  className="h-9 w-full rounded-xl text-xs font-semibold"
                >
                  Start Batch Export ({batchItems.filter((i) => i.selected).length})
                </Button>
              )}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>

    {/* Export Progress Modal */}
    <Dialog
      open={exportModalOpen}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isExporting) {
          setConfirmQuitOpen(true);
          return;
        }
        setExportModalOpen(nextOpen);
      }}
    >
      <DialogContent
        className="max-w-2xl rounded-2xl border border-border bg-card p-5 text-foreground shadow-2xl"
        onInteractOutside={(e) => {
          if (isExporting) e.preventDefault();
        }}
      >
        <DialogHeader className="pb-1">
          <DialogTitle className="text-sm font-semibold">Download</DialogTitle>
          <DialogDescription className="sr-only">
            Video export progress and status
          </DialogDescription>
        </DialogHeader>

        <div className="relative flex min-h-[340px] flex-col items-center justify-center overflow-hidden rounded-xl bg-black px-6 py-10 text-center text-white">
          {coverThumbSrc && (
            <img
              src={coverThumbSrc}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 size-full object-cover opacity-15 blur-[2px]"
              draggable={false}
            />
          )}

          <div className="relative z-10 flex max-w-md flex-col items-center gap-3">
            {exportState === "exporting" && (
              <>
                <div className="tabular-timecode text-5xl font-bold tracking-tight">
                  {exportPercent.toFixed(1)}%
                </div>
                <div className="text-sm font-semibold">Exporting...</div>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Rendering timeline, overlays, captions, and audio tracks.
                  <br />
                  Your video is being saved to disk.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmQuitOpen(true)}
                  className="mt-2 h-8 rounded-lg border-white/15 bg-zinc-900/90 px-4 text-xs font-medium text-white hover:bg-zinc-800 hover:text-white"
                >
                  Cancel
                </Button>
              </>
            )}

            {exportState === "success" && (
              <>
                <CheckCircle2Icon className="size-11 text-emerald-400" />
                <div className="text-base font-semibold">Export complete!</div>
                {exportOutputPath && (
                  <p className="max-w-full break-all text-xs text-zinc-400">
                    Saved to {exportOutputPath}
                  </p>
                )}
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setExportModalOpen(false)}
                  className="mt-2 h-8 rounded-lg px-5 text-xs font-semibold"
                >
                  Done
                </Button>
              </>
            )}

            {exportState === "error" && (
              <>
                <div className="text-base font-semibold text-red-400">Export failed</div>
                {exportErrorText && (
                  <p className="max-h-28 max-w-full overflow-y-auto break-words text-xs text-zinc-300">
                    {exportErrorText}
                  </p>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setExportModalOpen(false)}
                  className="mt-2 h-8 rounded-lg border-white/15 bg-zinc-900/90 px-5 text-xs font-medium text-white hover:bg-zinc-800 hover:text-white"
                >
                  Close
                </Button>
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>

    {/* Confirm Quit Exporting Modal */}
    <Dialog open={confirmQuitOpen} onOpenChange={setConfirmQuitOpen}>
      <DialogContent className="max-w-sm rounded-2xl border border-border bg-card p-6 text-foreground shadow-2xl">
        <DialogHeader>
          <DialogTitle className="text-sm font-semibold">Quit exporting?</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Your video won&apos;t be saved.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-3 flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setConfirmQuitOpen(false)}
            className="h-8 rounded-lg px-4 text-xs"
          >
            Go back
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void handleConfirmQuitExport()}
            className="h-8 rounded-lg px-4 text-xs font-semibold"
          >
            Quit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}
