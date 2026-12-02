import { useEffect, useState } from "react";
import { InfoIcon } from "lucide-react";
import type { ExportStatusResponse } from "@/bindings/ExportStatusResponse";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { commands, normalizeAppError } from "@/lib/commands";
import { useEditor } from "@/store/editorStore";

interface ExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ExportDialog({ open, onOpenChange }: ExportDialogProps) {
  const { project } = useEditor();
  const [resolution, setResolution] = useState("1080p");
  const [fps, setFps] = useState("30");
  const [format, setFormat] = useState("mp4");
  const [quality, setQuality] = useState("high");
  const [status, setStatus] = useState<ExportStatusResponse | null>(null);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setSubmitMessage(null);
      return;
    }
    commands
      .getExportStatus()
      .then(setStatus)
      .catch(() => {});
  }, [open]);

  const handleValidateExport = async () => {
    setSubmitMessage(null);
    try {
      await commands.exportProject({
        project,
        outputPath: `${project.name}.${format}`,
        settings: {
          resolution,
          fps: Number(fps),
          format,
          quality,
        },
      });
    } catch (err) {
      const appErr = normalizeAppError(err);
      setSubmitMessage(
        appErr.details ? `${appErr.message} ${appErr.details}` : appErr.message
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Export Video</DialogTitle>
          <DialogDescription>
            Configure output settings for <span className="font-medium text-foreground">{project.name}</span> ({project.aspectRatio}).
          </DialogDescription>
        </DialogHeader>

        <Alert>
          <InfoIcon />
          <AlertTitle>
            {status?.implemented ? "Ready to render" : "Rendering Not Yet Implemented"}
          </AlertTitle>
          <AlertDescription>
            {status?.statusMessage ??
              "Video rendering is not yet implemented in this build. Export settings are validated, and full FFmpeg timeline compositing will be enabled in a future release."}
          </AlertDescription>
        </Alert>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <Label>Resolution</Label>
            <Select value={resolution} onValueChange={setResolution}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="720p">720p (HD)</SelectItem>
                  <SelectItem value="1080p">1080p (Full HD)</SelectItem>
                  <SelectItem value="4k">2160p (4K)</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>Frame Rate</Label>
            <Select value={fps} onValueChange={setFps}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="24">24 fps</SelectItem>
                  <SelectItem value="30">30 fps</SelectItem>
                  <SelectItem value="60">60 fps</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>Format</Label>
            <Select value={format} onValueChange={setFormat}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="mp4">MP4 (H.264)</SelectItem>
                  <SelectItem value="mov">MOV (QuickTime)</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>Quality</Label>
            <Select value={quality} onValueChange={setQuality}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="draft">Draft</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        </div>

        {submitMessage && (
          <p className="rounded-md border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
            {submitMessage}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button
            variant="default"
            size="sm"
            onClick={() => void handleValidateExport()}
          >
            Validate Export Settings
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
