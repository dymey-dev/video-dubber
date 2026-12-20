import React, { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  AlignVerticalJustifyCenterIcon,
  AlignVerticalJustifyEndIcon,
  AlignVerticalJustifyStartIcon,
  BanIcon,
  BoldIcon,
  CaseSensitiveIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  HeadphonesIcon,
  ItalicIcon,
  Loader2Icon,
  MicIcon,
  MoreHorizontalIcon,
  MusicIcon,
  PanelRightCloseIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
  UnderlineIcon,
  UploadIcon,
  Volume2Icon,
  XIcon,
} from "lucide-react";
import type { CaptionAlignment } from "@/bindings/CaptionAlignment";
import type { CaptionClipProps } from "@/bindings/CaptionClipProps";
import type { EffectClipProps } from "@/bindings/EffectClipProps";
import type { TtsVoice } from "@/bindings/TtsVoice";
import type { VideoClipProps } from "@/bindings/VideoClipProps";
import { ColorPickerPopover } from "@/components/editor/ColorPickerPopover";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CAPTION_STYLE_PRESETS, type CaptionStylePreset } from "@/lib/captionPresets";
import { commands, isTauriRuntime } from "@/lib/commands";
import { cn } from "@/lib/utils";
import { applyPronunciationDictionary, useEditor } from "@/store/editorStore";

interface InspectorPanelProps {
  width: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

const FONT_FAMILIES = [
  { value: "Ubuntu, Google Sans", label: "Ubuntu + Google Sans" },
  { value: "Ubuntu", label: "Ubuntu" },
  { value: "Google Sans", label: "Google Sans" },
  { value: "Inter", label: "Inter" },
  { value: "Georgia", label: "Georgia" },
  { value: "Courier New", label: "Courier New" },
  { value: "Impact", label: "Impact" },
  { value: "Arial Black", label: "Arial Black" },
  { value: "Trebuchet MS", label: "Trebuchet MS" },
];

const FONT_SIZES = [8, 10, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 42, 48, 56, 64, 72];

const VOICE_CHANGER_PRESETS: { id: string; label: string }[] = [
  { id: "deep", label: "Deep" },
  { id: "low", label: "Low" },
  { id: "high", label: "High" },
  { id: "teenager", label: "Teenager" },
  { id: "sweet", label: "Sweet" },
  { id: "elf", label: "Elf" },
  { id: "energetic", label: "Energetic" },
  { id: "robot", label: "Robot" },
  { id: "echo", label: "Echo" },
  { id: "valley", label: "Valley" },
  { id: "telephone", label: "Telephone" },
  { id: "megaphone", label: "Megaphone" },
  { id: "3d-surround", label: "3D Surround Sound" },
];

function InspectorSection({
  title,
  defaultOpen = true,
  onReset,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  onReset?: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="border-b border-border">
      <div className="flex items-center justify-between px-3 py-2">
        <CollapsibleTrigger className="flex flex-1 items-center justify-between text-xs font-semibold text-foreground hover:text-primary cursor-pointer">
          <span>{title}</span>
          <ChevronDownIcon
            className={cn(
              "size-3.5 text-muted-foreground transition-transform",
              open && "rotate-180"
            )}
          />
        </CollapsibleTrigger>
        {onReset && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={`Reset ${title}`}
                onClick={onReset}
                className="ml-2 flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              >
                <RotateCcwIcon className="size-3" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Reset {title}</TooltipContent>
          </Tooltip>
        )}
      </div>
      <CollapsibleContent className="flex flex-col gap-3 px-3 pb-3 pt-1">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

function ColorOptionRow({
  label,
  color,
  defaultColor,
  allowDisable = true,
  onChange,
  popoverContent,
}: {
  label: string;
  color: string | null;
  defaultColor: string;
  allowDisable?: boolean;
  onChange: (next: string | null) => void;
  popoverContent?: React.ReactNode;
}) {
  const enabled = color !== null;

  return (
    <div className="flex items-center justify-between gap-2">
      <span className={cn("text-xs", enabled ? "text-foreground" : "text-muted-foreground")}>
        {label}
      </span>
      <div className="flex items-center gap-1.5">
        <ColorPickerPopover
          label={label}
          color={color}
          defaultColor={defaultColor}
          allowDisable={allowDisable}
          onChange={onChange}
        />

        {popoverContent && (
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={`${label} options`}
                className="flex size-6 items-center justify-center rounded bg-muted/80 text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent cursor-pointer"
              >
                <MoreHorizontalIcon className="size-3.5" />
              </button>
            </PopoverTrigger>
            <PopoverContent>{popoverContent}</PopoverContent>
          </Popover>
        )}
      </div>
    </div>
  );
}

let cachedTtsVoices: TtsVoice[] | null = null;
let ttsVoicesPromise: Promise<TtsVoice[]> | null = null;

function fetchTtsVoicesOnce(): Promise<TtsVoice[]> {
  if (cachedTtsVoices) return Promise.resolve(cachedTtsVoices);
  if (!ttsVoicesPromise) {
    ttsVoicesPromise = commands
      .listTtsVoices()
      .then((res) => {
        cachedTtsVoices = res.voices;
        return res.voices;
      })
      .catch((err) => {
        ttsVoicesPromise = null;
        throw err;
      });
  }
  return ttsVoicesPromise;
}

function VoiceProfilePopoverForm({
  title,
  submitLabel,
  nameInputId,
  nameValue,
  onNameChange,
  voiceValue,
  onVoiceChange,
  voices,
  onCancel,
  onSubmit,
}: {
  title: string;
  submitLabel: string;
  nameInputId: string;
  nameValue: string;
  onNameChange: (val: string) => void;
  voiceValue: string;
  onVoiceChange: (val: string) => void;
  voices: TtsVoice[];
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const [search, setSearch] = useState("");
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return voices;
    return voices.filter(
      (v) =>
        v.friendlyName.toLowerCase().includes(q) ||
        v.shortName.toLowerCase().includes(q) ||
        v.locale.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q)
    );
  }, [voices, search]);

  return (
    <div className="flex flex-col gap-2.5">
      <span className="text-xs font-semibold text-foreground">{title}</span>
      <div className="flex flex-col gap-1">
        <Label htmlFor={nameInputId}>Name</Label>
        <Input
          id={nameInputId}
          placeholder="e.g. Khmer Narrator"
          value={nameValue}
          onChange={(e) => onNameChange(e.target.value)}
          className="h-7 text-xs"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label>Voice</Label>
        {voices.length > 0 ? (
          <>
            <Input
              aria-label="Search Edge TTS voices"
              placeholder="Search voice or locale..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-7 text-xs"
            />
            <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-md border border-border bg-muted/30 p-1">
              {filtered.length === 0 ? (
                <p className="py-3 text-center text-[11px] text-muted-foreground">
                  No matching voices.
                </p>
              ) : (
                filtered.map((v) => {
                  const isSelected = voiceValue === v.shortName;
                  return (
                    <button
                      key={v.shortName}
                      type="button"
                      onClick={() => onVoiceChange(v.shortName)}
                      className={cn(
                        "flex flex-col items-start rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer",
                        isSelected
                          ? "bg-accent text-accent-foreground ring-1 ring-ring/40"
                          : "hover:bg-muted text-foreground"
                      )}
                    >
                      <span className="w-full truncate font-medium">{v.friendlyName}</span>
                      <span className="w-full truncate text-[10px] text-muted-foreground">
                        {v.locale} · {v.gender}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </>
        ) : (
          <Input
            aria-label="Voice short name"
            value={voiceValue}
            onChange={(e) => onVoiceChange(e.target.value)}
            placeholder="km-KH-PisethNeural"
            className="h-7 text-xs"
          />
        )}
      </div>
      <div className="flex justify-end gap-1.5 pt-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onCancel}
          className="h-6 px-2 text-[11px]"
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="default"
          size="sm"
          disabled={!voiceValue.trim()}
          onClick={onSubmit}
          className="h-6 px-2 text-[11px]"
        >
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}

function CaptionTtsTab({
  clipId,
  captionText,
  voiceProfileId,
}: {
  clipId: string;
  captionText: string;
  voiceProfileId: string | null;
}) {
  const {
    project,
    voiceProfiles,
    pronunciationDict,
    addVoiceProfile,
    updateVoiceProfile,
    removeVoiceProfile,
    resetVoiceProfiles,
    applyVoiceProfileToAllCaptions,
    updateClipProps,
    generateCaptionTts,
    ttsGenerating,
    ttsProgress,
    reportError,
  } = useEditor();
  const [voices, setVoices] = useState<TtsVoice[]>(() => cachedTtsVoices ?? []);
  const [loadingVoices, setLoadingVoices] = useState(
    () => cachedTtsVoices === null && isTauriRuntime()
  );
  const [category, setCategory] = useState<string>("All");
  const [selectedVoice, setSelectedVoice] = useState<string>(
    () => voiceProfiles[0]?.voiceShortName ?? "km-KH-PisethNeural"
  );
  const [addPopoverOpen, setAddPopoverOpen] = useState(false);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [profileNameInput, setProfileNameInput] = useState("");
  const [profileVoiceInput, setProfileVoiceInput] = useState("");
  const [fitToSlot, setFitToSlot] = useState(true);
  const [syncSpeechAndText, setSyncSpeechAndText] = useState(false);
  const [previewingVoice, setPreviewingVoice] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const activeProfile = useMemo(
    () =>
      (voiceProfileId ? voiceProfiles.find((p) => p.id === voiceProfileId) : undefined) ??
      voiceProfiles[0],
    [voiceProfileId, voiceProfiles]
  );

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    if (!cachedTtsVoices) {
      fetchTtsVoicesOnce()
        .then((loaded) => {
          if (!active) return;
          setVoices(loaded);
          const preferred =
            loaded.find((v) => v.locale.toLowerCase().startsWith("km-")) ??
            loaded.find((v) => v.shortName === "en-US-AriaNeural") ??
            loaded[0];
          if (preferred) {
            setSelectedVoice((curr) => curr || preferred.shortName);
          }
        })
        .catch((err) => {
          if (active) reportError(err);
        })
        .finally(() => {
          if (active) setLoadingVoices(false);
        });
    }
    return () => {
      active = false;
      previewAudioRef.current?.pause();
    };
  }, [reportError]);

  const categories = useMemo(() => {
    const unique = Array.from(new Set(voices.map((v) => v.category)));
    return ["All", ...unique];
  }, [voices]);

  const filteredVoices = useMemo(() => {
    if (category === "All") return voices;
    return voices.filter((v) => v.category === category);
  }, [voices, category]);

  const handlePreviewVoice = async (voiceShortName: string) => {
    if (!isTauriRuntime()) return;
    setPreviewingVoice(voiceShortName);
    try {
      const sampleText =
        applyPronunciationDictionary(captionText, pronunciationDict) ||
        "Hello, this is an Edge TTS voice preview.";
      const res = await commands.synthesizeSpeech({
        text: sampleText,
        voice: voiceShortName,
        rate: null,
        targetDurationMs: null,
        maxDurationMs: null,
        fitToSlot: false,
      });
      previewAudioRef.current?.pause();
      const audio = new Audio(convertFileSrc(res.asset.path));
      previewAudioRef.current = audio;
      await audio.play();
    } catch (err) {
      reportError(err);
    } finally {
      setPreviewingVoice(null);
    }
  };

  const handleSelectProfile = (profileId: string, voiceShortName: string) => {
    updateClipProps(clipId, { captionProps: { voiceProfileId: profileId } });
    setSelectedVoice(voiceShortName);
  };

  const handleAddPopoverOpenChange = (open: boolean) => {
    setAddPopoverOpen(open);
    if (open) {
      setEditingProfileId(null);
      setProfileNameInput("");
      setProfileVoiceInput(selectedVoice || activeProfile?.voiceShortName || "km-KH-PisethNeural");
    }
  };

  const handleEditPopoverOpenChange = (
    open: boolean,
    profile: { id: string; name: string; voiceShortName: string }
  ) => {
    if (open) {
      setAddPopoverOpen(false);
      setEditingProfileId(profile.id);
      setProfileNameInput(profile.name);
      setProfileVoiceInput(profile.voiceShortName);
    } else if (editingProfileId === profile.id) {
      setEditingProfileId(null);
    }
  };

  const handleSaveNewProfile = () => {
    const voiceShortName = profileVoiceInput.trim();
    if (!voiceShortName) return;
    const matchedVoice = voices.find((v) => v.shortName === voiceShortName);
    const label = profileNameInput.trim() || matchedVoice?.friendlyName || voiceShortName;
    const created = addVoiceProfile(label, voiceShortName, null, matchedVoice?.gender ?? null);
    updateClipProps(clipId, { captionProps: { voiceProfileId: created.id } });
    setSelectedVoice(voiceShortName);
    setAddPopoverOpen(false);
  };

  const handleSaveEditedProfile = () => {
    if (!editingProfileId) return;
    const voiceShortName = profileVoiceInput.trim();
    if (!voiceShortName) return;
    updateVoiceProfile(editingProfileId, {
      name: profileNameInput,
      voiceShortName,
    });
    if (activeProfile?.id === editingProfileId) {
      setSelectedVoice(voiceShortName);
    }
    setEditingProfileId(null);
  };

  const handleApplySelected = async () => {
    const voiceToUse = activeProfile?.voiceShortName || selectedVoice;
    if (!voiceToUse || ttsGenerating) return;
    await generateCaptionTts(
      [clipId],
      voiceToUse,
      !fitToSlot && syncSpeechAndText,
      fitToSlot
    );
  };

  const handleApplyAll = async () => {
    const fallbackVoice = activeProfile?.voiceShortName || selectedVoice;
    if (!fallbackVoice || ttsGenerating) return;
    const allCaptionIds = project.clips
      .filter((c) => c.kind === "captions")
      .sort((a, b) => a.startMs - b.startMs)
      .map((c) => c.id);
    if (allCaptionIds.length === 0) return;

    await generateCaptionTts(
      allCaptionIds,
      fallbackVoice,
      !fitToSlot && syncSpeechAndText,
      fitToSlot
    );
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-foreground">Text to speech</span>
        <Badge variant="secondary">Edge TTS</Badge>
      </div>

      {/* Voice Profiles */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-foreground">Voice profiles</span>
          <div className="flex items-center gap-2">
            {activeProfile && (
              <button
                type="button"
                onClick={() => applyVoiceProfileToAllCaptions(activeProfile.id)}
                className="text-[11px] font-medium text-primary hover:underline cursor-pointer"
              >
                Apply to all
              </button>
            )}
            <Popover open={addPopoverOpen} onOpenChange={handleAddPopoverOpenChange}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="flex items-center gap-0.5 text-[11px] font-medium text-foreground hover:text-primary cursor-pointer"
                >
                  <PlusIcon className="size-3" />
                  Add
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 p-3">
                <VoiceProfilePopoverForm
                  title="Add voice profile"
                  submitLabel="Add profile"
                  nameInputId="add-voice-profile-name"
                  nameValue={profileNameInput}
                  onNameChange={setProfileNameInput}
                  voiceValue={profileVoiceInput}
                  onVoiceChange={setProfileVoiceInput}
                  voices={voices}
                  onCancel={() => setAddPopoverOpen(false)}
                  onSubmit={handleSaveNewProfile}
                />
              </PopoverContent>
            </Popover>
          </div>
        </div>

        <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-md border border-border bg-muted/30 p-1">
          {voiceProfiles.length === 0 ? (
            <div className="flex items-center justify-between px-2 py-2 text-xs text-muted-foreground">
              <span>No voice profiles</span>
              <button
                type="button"
                onClick={resetVoiceProfiles}
                className="text-[11px] font-medium text-primary hover:underline cursor-pointer"
              >
                Restore defaults
              </button>
            </div>
          ) : (
            voiceProfiles.map((profile) => {
              const isSelected = activeProfile?.id === profile.id;
              const isPreviewing = previewingVoice === profile.voiceShortName;

              return (
                <div
                  key={profile.id}
                  onClick={() => handleSelectProfile(profile.id, profile.voiceShortName)}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs transition-colors cursor-pointer",
                    isSelected
                      ? "bg-accent text-accent-foreground ring-1 ring-ring/40"
                      : "hover:bg-muted text-foreground"
                  )}
                >
                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-medium">{profile.name}</span>
                      {profile.isDefault && (
                        <span className="rounded bg-background/70 px-1 py-0.2 text-[9px] text-muted-foreground">
                          Default
                        </span>
                      )}
                    </div>
                    <span className="truncate text-[10px] text-muted-foreground">
                      {profile.voiceShortName}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label={`Preview ${profile.name}`}
                          disabled={isPreviewing}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handlePreviewVoice(profile.voiceShortName);
                          }}
                          className="flex size-6 items-center justify-center rounded-full bg-card border border-border text-foreground hover:border-ring cursor-pointer"
                        >
                          {isPreviewing ? (
                            <Loader2Icon className="size-3 animate-spin" />
                          ) : (
                            <HeadphonesIcon className="size-3" />
                          )}
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>Preview profile</TooltipContent>
                    </Tooltip>

                    <Popover
                      open={editingProfileId === profile.id}
                      onOpenChange={(open) => handleEditPopoverOpenChange(open, profile)}
                    >
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <PopoverTrigger asChild>
                            <button
                              type="button"
                              aria-label={`Edit ${profile.name}`}
                              onClick={(e) => e.stopPropagation()}
                              className="flex size-6 items-center justify-center rounded-full bg-card border border-border text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              <PencilIcon className="size-3" />
                            </button>
                          </PopoverTrigger>
                        </TooltipTrigger>
                        <TooltipContent>Edit profile</TooltipContent>
                      </Tooltip>
                      <PopoverContent
                        align="end"
                        className="w-64 p-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <VoiceProfilePopoverForm
                          title="Edit voice profile"
                          submitLabel="Save"
                          nameInputId={`edit-voice-profile-${profile.id}`}
                          nameValue={profileNameInput}
                          onNameChange={setProfileNameInput}
                          voiceValue={profileVoiceInput}
                          onVoiceChange={setProfileVoiceInput}
                          voices={voices}
                          onCancel={() => setEditingProfileId(null)}
                          onSubmit={handleSaveEditedProfile}
                        />
                      </PopoverContent>
                    </Popover>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label={`Delete ${profile.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            removeVoiceProfile(profile.id);
                          }}
                          className="flex size-6 items-center justify-center rounded-full bg-card border border-border text-muted-foreground hover:text-destructive cursor-pointer"
                        >
                          <Trash2Icon className="size-3" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>Delete profile</TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Category */}
      <div className="flex flex-col gap-1.5 border-t border-border pt-2.5">
        <Label>Browse Edge TTS voices</Label>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger aria-label="Voice category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {categories.map((cat) => (
                <SelectItem key={cat} value={cat}>
                  {cat}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      {/* Voices List */}
      <div className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-md border border-border bg-muted/30 p-1">
        {loadingVoices ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
            <Loader2Icon className="size-3.5 animate-spin" />
            Loading Edge TTS voices...
          </div>
        ) : filteredVoices.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            {isTauriRuntime()
              ? "No voices found for this category."
              : "Run the desktop app to load Edge TTS voices."}
          </p>
        ) : (
          filteredVoices.map((voice) => {
            const isSelected = selectedVoice === voice.shortName;
            const isPreviewing = previewingVoice === voice.shortName;

            return (
              <div
                key={voice.shortName}
                onClick={() => setSelectedVoice(voice.shortName)}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-md px-2.5 py-2 text-xs transition-colors cursor-pointer",
                  isSelected
                    ? "bg-accent text-accent-foreground ring-1 ring-ring/40"
                    : "hover:bg-muted text-foreground"
                )}
              >
                <div className="flex flex-col min-w-0">
                  <span className="truncate font-medium">{voice.friendlyName}</span>
                  <span className="truncate text-[10px] text-muted-foreground">
                    {voice.locale} · {voice.gender}
                  </span>
                </div>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={`Preview ${voice.friendlyName}`}
                      disabled={isPreviewing}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handlePreviewVoice(voice.shortName);
                      }}
                      className="flex size-7 shrink-0 items-center justify-center rounded-full bg-card border border-border text-foreground hover:border-ring cursor-pointer"
                    >
                      {isPreviewing ? (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      ) : (
                        <HeadphonesIcon className="size-3.5" />
                      )}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Preview voice</TooltipContent>
                </Tooltip>
              </div>
            );
          })
        )}
      </div>

      {/* Dubbing slot timing */}
      <div className="flex flex-col gap-1.5 border-t border-border pt-2.5">
        <label className="flex items-start gap-2 text-xs text-foreground cursor-pointer select-none">
          <input
            type="checkbox"
            checked={fitToSlot}
            onChange={(e) => {
              const checked = e.target.checked;
              setFitToSlot(checked);
              if (checked) setSyncSpeechAndText(false);
            }}
            className="mt-0.5 size-3.5 rounded border-input accent-primary cursor-pointer"
          />
          <div className="flex flex-col">
            <span className="font-medium">Fit audio to caption slot</span>
            <span className="text-[10px] text-muted-foreground">
              Trims silence &amp; time-stretches speech (atempo) to avoid overlap
            </span>
          </div>
        </label>

        <label
          className={cn(
            "flex items-center gap-2 text-xs text-muted-foreground select-none",
            fitToSlot ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
          )}
        >
          <input
            type="checkbox"
            disabled={fitToSlot}
            checked={!fitToSlot && syncSpeechAndText}
            onChange={(e) => setSyncSpeechAndText(e.target.checked)}
            className="size-3.5 rounded border-input accent-primary cursor-pointer disabled:cursor-not-allowed"
          />
          <span>Resize caption to speech length</span>
        </label>
      </div>

      <div className="flex gap-1.5">
        <Button
          variant="default"
          size="sm"
          disabled={(!activeProfile && !selectedVoice) || ttsGenerating}
          onClick={() => void handleApplySelected()}
          className="flex-1"
        >
          {ttsGenerating ? (
            <Loader2Icon className="size-3.5 animate-spin" data-icon="inline-start" />
          ) : (
            <Volume2Icon className="size-3.5" data-icon="inline-start" />
          )}
          {ttsGenerating
            ? ttsProgress && ttsProgress.total > 1
              ? `Generating ${ttsProgress.completed}/${ttsProgress.total}...`
              : "Generating..."
            : "Generate speech"}
        </Button>

        <Button
          variant="secondary"
          size="sm"
          disabled={(!activeProfile && !selectedVoice) || ttsGenerating}
          onClick={() => void handleApplyAll()}
        >
          All
        </Button>
      </div>
    </div>
  );
}

function parsePronunciationImportText(
  raw: string
): Array<{ word: string; phonetic: string; matchCase?: boolean }> {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : typeof parsed === "object" &&
            parsed !== null &&
            Array.isArray((parsed as { rules?: unknown }).rules)
          ? (parsed as { rules: unknown[] }).rules
          : [];
      return list
        .filter(
          (item): item is { word: string; phonetic: string; matchCase?: boolean } =>
            typeof item === "object" &&
            item !== null &&
            typeof (item as { word?: unknown }).word === "string" &&
            typeof (item as { phonetic?: unknown }).phonetic === "string"
        )
        .map((item) => ({
          word: item.word,
          phonetic: item.phonetic,
          matchCase: Boolean(item.matchCase),
        }));
    } catch {
      // Fall through to line-by-line parser
    }
  }

  const results: Array<{ word: string; phonetic: string }> = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean || clean.startsWith("#")) continue;
    const match = clean.match(/^(.+?)\s*(?:->|=>|\t|,|=)\s*(.+)$/);
    if (!match) continue;
    const word = match[1].replace(/^["']|["']$/g, "").trim();
    const phonetic = match[2].replace(/^["']|["']$/g, "").trim();
    if (word && phonetic && word.toLowerCase() !== "word") {
      results.push({ word, phonetic });
    }
  }
  return results;
}

function CaptionPronunciationTab({
  captionText,
  voiceProfileId,
}: {
  captionText: string;
  voiceProfileId: string | null;
}) {
  const {
    voiceProfiles,
    pronunciationDict,
    addPronunciationEntry,
    updatePronunciationEntry,
    removePronunciationEntry,
    importPronunciationEntries,
    reportError,
  } = useEditor();
  const [wordInput, setWordInput] = useState("");
  const [phoneticInput, setPhoneticInput] = useState("");
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editWord, setEditWord] = useState("");
  const [editPhonetic, setEditPhonetic] = useState("");
  const [testingId, setTestingId] = useState<string | null>(null);
  const [ioStatus, setIoStatus] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeProfile =
    (voiceProfileId ? voiceProfiles.find((p) => p.id === voiceProfileId) : undefined) ??
    voiceProfiles[0];
  const resolvedVoice = activeProfile?.voiceShortName ?? "km-KH-PisethNeural";

  const spokenPreview = useMemo(
    () => applyPronunciationDictionary(captionText, pronunciationDict),
    [captionText, pronunciationDict]
  );

  const handleAdd = () => {
    if (!wordInput.trim() || !phoneticInput.trim()) return;
    addPronunciationEntry(wordInput, phoneticInput);
    setWordInput("");
    setPhoneticInput("");
  };

  const applyImportedText = (raw: string) => {
    const parsed = parsePronunciationImportText(raw);
    const count = importPronunciationEntries(parsed);
    if (count > 0) {
      setIoStatus(`Imported ${count} rule${count > 1 ? "s" : ""}.`);
    } else {
      setIoStatus("No valid pronunciation rules found in file.");
    }
  };

  const handleImportRules = async () => {
    setIoStatus(null);
    if (!isTauriRuntime()) {
      fileInputRef.current?.click();
      return;
    }
    try {
      const chosen = await openDialog({
        title: "Import Pronunciation Rules",
        multiple: false,
        filters: [
          { name: "Pronunciation Rules", extensions: ["json", "csv", "txt"] },
        ],
      });
      if (typeof chosen !== "string" || !chosen) return;
      const content = await readTextFile(chosen);
      applyImportedText(content);
    } catch (err) {
      reportError(err);
    }
  };

  const handleExportRules = async () => {
    if (pronunciationDict.length === 0) return;
    setIoStatus(null);
    const payload = JSON.stringify(
      pronunciationDict.map((e) => ({
        word: e.word,
        phonetic: e.phonetic,
        ...(e.matchCase ? { matchCase: true } : {}),
      })),
      null,
      2
    );
    if (!isTauriRuntime()) {
      const blob = new Blob([payload], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "pronunciation-rules.json";
      a.click();
      URL.revokeObjectURL(url);
      setIoStatus(`Exported ${pronunciationDict.length} rule${pronunciationDict.length > 1 ? "s" : ""}.`);
      return;
    }
    try {
      const chosen = await saveDialog({
        title: "Export Pronunciation Rules",
        defaultPath: "pronunciation-rules.json",
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!chosen) return;
      await writeTextFile(chosen, payload);
      setIoStatus(`Exported ${pronunciationDict.length} rule${pronunciationDict.length > 1 ? "s" : ""}.`);
    } catch (err) {
      reportError(err);
    }
  };

  const handleTestSpeak = async (id: string, textToSpeak: string) => {
    const clean = textToSpeak.trim();
    if (!clean || !isTauriRuntime()) return;
    setTestingId(id);
    try {
      const res = await commands.synthesizeSpeech({
        text: clean,
        voice: resolvedVoice,
        rate: activeProfile?.rate ?? null,
        targetDurationMs: null,
        maxDurationMs: null,
        fitToSlot: false,
      });
      previewAudioRef.current?.pause();
      const audio = new Audio(convertFileSrc(res.asset.path));
      previewAudioRef.current = audio;
      await audio.play();
    } catch (err) {
      reportError(err);
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex flex-col gap-1">
        <span className="text-xs font-semibold text-foreground">Pronunciation Dictionary</span>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Teach the AI how to say tricky words — names, brands, or foreign terms it mispronounces.
          Spell out how it should sound in Khmer letters; only the spoken audio changes while your
          on-screen subtitle text stays exactly as written.
        </p>
      </div>

      {/* Add entry */}
      <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-2.5">
        <div className="flex flex-col gap-1">
          <Label htmlFor="pron-word" className="text-[11px] text-muted-foreground">
            Word or term
          </Label>
          <Input
            id="pron-word"
            value={wordInput}
            onChange={(e) => setWordInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAdd();
            }}
            placeholder="e.g. CapCut, AI, iPhone"
            className="h-7 text-xs"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="pron-phonetic" className="text-[11px] text-muted-foreground">
            Khmer phonetic spelling
          </Label>
          <Input
            id="pron-phonetic"
            value={phoneticInput}
            onChange={(e) => setPhoneticInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAdd();
            }}
            placeholder="e.g. ខែបខាត់, អេអាយ"
            className="h-7 text-xs"
          />
        </div>
        <Button
          type="button"
          size="sm"
          disabled={!wordInput.trim() || !phoneticInput.trim()}
          onClick={handleAdd}
          className="h-7 w-full text-xs"
        >
          <PlusIcon data-icon="inline-start" />
          Add rule
        </Button>
      </div>

      {/* Live spoken preview */}
      {captionText.trim() && (
        <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-muted-foreground">Spoken AI preview</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={!spokenPreview || testingId === "__preview__"}
              aria-label="Test spoken preview"
              onClick={() => void handleTestSpeak("__preview__", spokenPreview)}
              className="size-6"
            >
              {testingId === "__preview__" ? (
                <Loader2Icon className="size-3 animate-spin" />
              ) : (
                <Volume2Icon className="size-3.5" />
              )}
            </Button>
          </div>
          <p className="text-xs leading-relaxed text-foreground break-words">
            {spokenPreview || "—"}
          </p>
        </div>
      )}

      {/* Dictionary list */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label className="text-[11px] text-muted-foreground">
            Saved rules ({pronunciationDict.length})
          </Label>
          <div className="flex items-center gap-1">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.csv,.txt"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                void file.text().then(applyImportedText).catch(reportError);
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 gap-1 px-2 text-[10px]"
              onClick={() => void handleImportRules()}
              title="Import rules (.json, .csv, .txt)"
            >
              <UploadIcon className="size-3" />
              Import
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 gap-1 px-2 text-[10px]"
              disabled={pronunciationDict.length === 0}
              onClick={() => void handleExportRules()}
              title="Export rules as JSON"
            >
              <DownloadIcon className="size-3" />
              Export
            </Button>
          </div>
        </div>
        {ioStatus && (
          <p className="text-[10px] text-muted-foreground">{ioStatus}</p>
        )}
        {pronunciationDict.length === 0 ? (
          <p className="rounded-md border border-dashed border-border py-4 text-center text-[11px] text-muted-foreground">
            No pronunciation rules yet.
          </p>
        ) : (
          <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto pr-1">
            {pronunciationDict.map((entry) => {
              const isEditing = editingEntryId === entry.id;
              if (isEditing) {
                const saveEdit = () => {
                  if (!editWord.trim() || !editPhonetic.trim()) return;
                  updatePronunciationEntry(entry.id, editWord, editPhonetic);
                  setEditingEntryId(null);
                };
                return (
                  <div
                    key={entry.id}
                    className="flex flex-col gap-1.5 rounded-md border border-ring bg-muted/60 p-2 text-xs"
                  >
                    <Input
                      aria-label="Edit original word"
                      value={editWord}
                      onChange={(e) => setEditWord(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") saveEdit();
                        else if (e.key === "Escape") setEditingEntryId(null);
                      }}
                      className="h-7 text-xs"
                      autoFocus
                    />
                    <Input
                      aria-label="Edit phonetic spelling"
                      value={editPhonetic}
                      onChange={(e) => setEditPhonetic(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") saveEdit();
                        else if (e.key === "Escape") setEditingEntryId(null);
                      }}
                      className="h-7 text-xs"
                    />
                    <div className="flex justify-end gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => setEditingEntryId(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        disabled={!editWord.trim() || !editPhonetic.trim()}
                        onClick={saveEdit}
                      >
                        Save
                      </Button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-xs"
                >
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium text-foreground">{entry.word}</span>
                    <span className="truncate text-[11px] text-primary">→ {entry.phonetic}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={testingId === entry.id}
                      aria-label={`Preview ${entry.word}`}
                      onClick={() => void handleTestSpeak(entry.id, entry.phonetic)}
                      className="size-6"
                    >
                      {testingId === entry.id ? (
                        <Loader2Icon className="size-3 animate-spin" />
                      ) : (
                        <Volume2Icon className="size-3" />
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Edit ${entry.word}`}
                      onClick={() => {
                        setEditingEntryId(entry.id);
                        setEditWord(entry.word);
                        setEditPhonetic(entry.phonetic);
                      }}
                      className="size-6"
                    >
                      <PencilIcon className="size-3" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${entry.word}`}
                      onClick={() => removePronunciationEntry(entry.id)}
                      className="size-6 text-destructive hover:text-destructive"
                    >
                      <Trash2Icon className="size-3" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function CaptionInspector({
  clipId,
  cp,
}: {
  clipId: string;
  cp: CaptionClipProps;
}) {
  const { updateClipProps } = useEditor();
  const [captionTab, setCaptionTab] = useState<
    "basic" | "presets" | "tts" | "pronunciation"
  >("basic");
  const [presetSubTab, setPresetSubTab] = useState<"styles" | "templates">("styles");

  const applyPreset = (preset: CaptionStylePreset) => {
    updateClipProps(clipId, {
      captionProps: {
        presetId: preset.isNone ? null : preset.id,
        fillColor: preset.fillColor,
        strokeColor: preset.strokeColor,
        strokeWidth: preset.strokeWidth,
        backgroundColor: preset.backgroundColor,
        shadowColor: preset.shadowColor,
        glow: preset.glow,
        bold: preset.bold ?? false,
      },
    });
  };

  return (
    <Tabs
      value={captionTab}
      onValueChange={(v) =>
        setCaptionTab(v as "basic" | "presets" | "tts" | "pronunciation")
      }
      className="flex flex-col"
    >
      <div className="border-b border-border px-3 py-2">
        <TabsList className="grid w-full min-w-0 grid-cols-4">
          <TabsTrigger value="basic" className="min-w-0 truncate px-0.5 text-[10px]">
            Basic
          </TabsTrigger>
          <TabsTrigger value="presets" className="min-w-0 truncate px-0.5 text-[10px]">
            Presets
          </TabsTrigger>
          <TabsTrigger value="tts" className="min-w-0 truncate px-0.5 text-[10px]">
            Speech
          </TabsTrigger>
          <TabsTrigger value="pronunciation" className="min-w-0 truncate px-0.5 text-[10px]">
            Pronounce
          </TabsTrigger>
        </TabsList>
      </div>

      {/* BASIC TAB */}
      <TabsContent value="basic" className="mt-0 flex flex-col">
        {/* Multi-line Caption Text */}
        <div className="border-b border-border p-3">
          <textarea
            aria-label="Caption text"
            rows={3}
            value={cp.text}
            onChange={(e) =>
              updateClipProps(clipId, { captionProps: { text: e.target.value } }, false)
            }
            onBlur={(e) =>
              updateClipProps(clipId, { captionProps: { text: e.target.value } }, true)
            }
            className="w-full resize-none rounded-md border border-input bg-muted/40 px-2.5 py-2 text-xs text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>

        {/* Font */}
        <div className="flex flex-col gap-2 border-b border-border p-3">
          <Label>Font</Label>
          <Select
            value={cp.fontFamily || "Inter"}
            onValueChange={(val) => updateClipProps(clipId, { captionProps: { fontFamily: val } })}
          >
            <SelectTrigger aria-label="Font family">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {FONT_FAMILIES.map((f) => (
                  <SelectItem key={f.value} value={f.value}>
                    {f.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        {/* Format */}
        <div className="flex flex-col gap-2 border-b border-border p-3">
          <Label className="text-xs font-semibold text-foreground">Format</Label>
          <div className="flex items-center justify-between gap-1">
            <Select
              value={String(cp.fontSize)}
              onValueChange={(val) =>
                updateClipProps(clipId, { captionProps: { fontSize: Number(val) } })
              }
            >
              <SelectTrigger
                aria-label="Font size"
                className="h-7 w-14 shrink-0 border-border/60 bg-muted/80 px-2 text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {FONT_SIZES.map((s) => (
                    <SelectItem key={s} value={String(s)}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            <button
              type="button"
              aria-label="Bold"
              aria-pressed={cp.bold}
              onClick={() => updateClipProps(clipId, { captionProps: { bold: !cp.bold } })}
              className={cn(
                "flex size-7 items-center justify-center rounded-md text-foreground transition-colors hover:bg-muted cursor-pointer",
                cp.bold && "bg-primary/15 text-primary"
              )}
            >
              <BoldIcon className="size-3.5" />
            </button>

            <button
              type="button"
              aria-label="Italic"
              aria-pressed={cp.italic}
              onClick={() => updateClipProps(clipId, { captionProps: { italic: !cp.italic } })}
              className={cn(
                "flex size-7 items-center justify-center rounded-md text-foreground transition-colors hover:bg-muted cursor-pointer",
                cp.italic && "bg-primary/15 text-primary"
              )}
            >
              <ItalicIcon className="size-3.5" />
            </button>

            <button
              type="button"
              aria-label="Underline"
              aria-pressed={cp.underline}
              onClick={() =>
                updateClipProps(clipId, { captionProps: { underline: !cp.underline } })
              }
              className={cn(
                "flex size-7 items-center justify-center rounded-md text-foreground transition-colors hover:bg-muted cursor-pointer",
                cp.underline && "bg-primary/15 text-primary"
              )}
            >
              <UnderlineIcon className="size-3.5" />
            </button>

            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Text alignment"
                  className="flex size-7 items-center justify-center rounded-md bg-muted/70 text-foreground transition-colors hover:bg-muted cursor-pointer"
                >
                  {cp.alignment === "left" ? (
                    <AlignLeftIcon className="size-3.5" />
                  ) : cp.alignment === "right" ? (
                    <AlignRightIcon className="size-3.5" />
                  ) : (
                    <AlignCenterIcon className="size-3.5" />
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent align="center" className="w-auto p-2">
                <div className="flex flex-col gap-1.5">
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { val: "left", icon: AlignLeftIcon, label: "Align left" },
                        { val: "center", icon: AlignCenterIcon, label: "Align center" },
                        { val: "right", icon: AlignRightIcon, label: "Align right" },
                      ] as const
                    ).map(({ val, icon: Icon, label }) => (
                      <button
                        key={val}
                        type="button"
                        aria-label={label}
                        onClick={() =>
                          updateClipProps(clipId, {
                            captionProps: { alignment: val as CaptionAlignment },
                          })
                        }
                        className={cn(
                          "flex size-8 items-center justify-center rounded-md transition-colors hover:bg-muted cursor-pointer",
                          cp.alignment === val && "bg-primary/15 text-primary"
                        )}
                      >
                        <Icon className="size-4" />
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { val: "top", icon: AlignVerticalJustifyStartIcon, label: "Align top" },
                        { val: "middle", icon: AlignVerticalJustifyCenterIcon, label: "Align middle" },
                        { val: "bottom", icon: AlignVerticalJustifyEndIcon, label: "Align bottom" },
                      ] as const
                    ).map(({ val, icon: Icon, label }) => {
                      const activeV = cp.verticalAlignment ?? "bottom";
                      return (
                        <button
                          key={val}
                          type="button"
                          aria-label={label}
                          onClick={() =>
                            updateClipProps(clipId, {
                              captionProps: { verticalAlignment: val },
                            })
                          }
                          className={cn(
                            "flex size-8 items-center justify-center rounded-md transition-colors hover:bg-muted cursor-pointer",
                            activeV === val && "bg-primary/15 text-primary"
                          )}
                        >
                          <Icon className="size-4" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </PopoverContent>
            </Popover>

            <button
              type="button"
              aria-label="Uppercase"
              aria-pressed={cp.uppercase}
              onClick={() =>
                updateClipProps(clipId, { captionProps: { uppercase: !cp.uppercase } })
              }
              className={cn(
                "flex size-7 items-center justify-center rounded-md text-foreground transition-colors hover:bg-muted cursor-pointer",
                cp.uppercase && "bg-primary/15 text-primary"
              )}
            >
              <CaseSensitiveIcon className="size-4" />
            </button>

            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Character and line spacing"
                  className={cn(
                    "flex size-7 items-center justify-center rounded-md text-foreground transition-colors hover:bg-muted cursor-pointer",
                    ((cp.letterSpacing ?? 0) !== 0 || (cp.lineSpacing ?? 0) !== 0) &&
                      "bg-primary/15 text-primary"
                  )}
                >
                  <svg
                    viewBox="0 0 16 16"
                    className="size-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M4 3v10M2.5 4.5L4 3l1.5 1.5M2.5 11.5L4 13l1.5-1.5" />
                    <path d="M8 4h6M8 8h6M8 12h6" />
                  </svg>
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-60 p-3">
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col gap-1.5">
                    <Label className="text-xs text-muted-foreground">Character</Label>
                    <div className="flex items-center gap-2.5">
                      <Slider
                        aria-label="Character spacing"
                        className="flex-1"
                        min={-10}
                        max={40}
                        step={1}
                        value={[cp.letterSpacing ?? 0]}
                        onValueChange={([v]) =>
                          updateClipProps(clipId, { captionProps: { letterSpacing: v } }, false)
                        }
                        onValueCommit={([v]) =>
                          updateClipProps(clipId, { captionProps: { letterSpacing: v } }, true)
                        }
                      />
                      <Input
                        aria-label="Character spacing value"
                        type="number"
                        min={-10}
                        max={40}
                        value={Math.round(cp.letterSpacing ?? 0)}
                        onChange={(e) => {
                          const raw = Number(e.target.value);
                          const val = Number.isFinite(raw) ? Math.max(-10, Math.min(40, Math.round(raw))) : 0;
                          updateClipProps(clipId, { captionProps: { letterSpacing: val } });
                        }}
                        className="h-7 w-14 bg-muted/70 text-center tabular-timecode text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <Label className="text-xs text-muted-foreground">Line</Label>
                    <div className="flex items-center gap-2.5">
                      <Slider
                        aria-label="Line spacing"
                        className="flex-1"
                        min={-10}
                        max={40}
                        step={1}
                        value={[cp.lineSpacing ?? 0]}
                        onValueChange={([v]) =>
                          updateClipProps(clipId, { captionProps: { lineSpacing: v } }, false)
                        }
                        onValueCommit={([v]) =>
                          updateClipProps(clipId, { captionProps: { lineSpacing: v } }, true)
                        }
                      />
                      <Input
                        aria-label="Line spacing value"
                        type="number"
                        min={-10}
                        max={40}
                        value={Math.round(cp.lineSpacing ?? 0)}
                        onChange={(e) => {
                          const raw = Number(e.target.value);
                          const val = Number.isFinite(raw) ? Math.max(-10, Math.min(40, Math.round(raw))) : 0;
                          updateClipProps(clipId, { captionProps: { lineSpacing: val } });
                        }}
                        className="h-7 w-14 bg-muted/70 text-center tabular-timecode text-xs"
                      />
                    </div>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        </div>

        {/* Style */}
        <InspectorSection
          title="Style"
          onReset={() =>
            updateClipProps(clipId, {
              captionProps: {
                fillColor: "#FFFFFF",
                strokeColor: null,
                strokeWidth: 2,
                backgroundColor: null,
                shadowColor: null,
                backgroundOpacity: 100,
                shadowOpacity: 90,
                shadowBlur: 33,
                shadowDistance: 5,
                shadowAngle: -45,
                presetId: null,
              },
            })
          }
        >
          <ColorOptionRow
            label="Fill"
            color={cp.fillColor || "#FFFFFF"}
            defaultColor="#FFFFFF"
            allowDisable={false}
            onChange={(next) =>
              updateClipProps(clipId, { captionProps: { fillColor: next ?? "#FFFFFF" } })
            }
          />
          <ColorOptionRow
            label="Stroke"
            color={cp.strokeColor}
            defaultColor="#111827"
            onChange={(next) =>
              updateClipProps(clipId, {
                captionProps: { strokeColor: next, strokeWidth: next ? cp.strokeWidth || 2 : 0 },
              })
            }
            popoverContent={
              <div className="flex flex-col gap-2">
                <Label>Size</Label>
                <div className="flex items-center gap-2.5">
                  <Slider
                    aria-label="Stroke size"
                    min={0}
                    max={12}
                    step={1}
                    value={[cp.strokeWidth]}
                    onValueChange={([v]) =>
                      updateClipProps(
                        clipId,
                        {
                          captionProps: {
                            strokeWidth: v,
                            strokeColor: cp.strokeColor ?? (v > 0 ? "#111827" : null),
                          },
                        },
                        false
                      )
                    }
                    onValueCommit={([v]) =>
                      updateClipProps(
                        clipId,
                        {
                          captionProps: {
                            strokeWidth: v,
                            strokeColor: cp.strokeColor ?? (v > 0 ? "#111827" : null),
                          },
                        },
                        true
                      )
                    }
                  />
                  <span className="tabular-timecode w-11 shrink-0 rounded bg-muted px-2 py-1 text-right text-xs font-medium">
                    {cp.strokeWidth}
                  </span>
                </div>
              </div>
            }
          />
          <ColorOptionRow
            label="Background"
            color={cp.backgroundColor}
            defaultColor="#172033"
            onChange={(next) =>
              updateClipProps(clipId, { captionProps: { backgroundColor: next } })
            }
            popoverContent={
              <div className="flex flex-col gap-2">
                <Label>Opacity</Label>
                <div className="flex items-center gap-2.5">
                  <Slider
                    aria-label="Background opacity"
                    min={0}
                    max={100}
                    step={1}
                    value={[cp.backgroundOpacity]}
                    onValueChange={([v]) =>
                      updateClipProps(
                        clipId,
                        {
                          captionProps: {
                            backgroundOpacity: v,
                            backgroundColor: cp.backgroundColor ?? "#172033",
                          },
                        },
                        false
                      )
                    }
                    onValueCommit={([v]) =>
                      updateClipProps(
                        clipId,
                        {
                          captionProps: {
                            backgroundOpacity: v,
                            backgroundColor: cp.backgroundColor ?? "#172033",
                          },
                        },
                        true
                      )
                    }
                  />
                  <span className="tabular-timecode w-12 shrink-0 rounded bg-muted px-2 py-1 text-right text-xs font-medium">
                    {Math.round(cp.backgroundOpacity)} %
                  </span>
                </div>
              </div>
            }
          />
          <ColorOptionRow
            label="Shadow"
            color={cp.shadowColor}
            defaultColor="#334155"
            onChange={(next) => updateClipProps(clipId, { captionProps: { shadowColor: next } })}
            popoverContent={
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label>Opacity</Label>
                  <div className="flex items-center gap-2.5">
                    <Slider
                      aria-label="Shadow opacity"
                      min={0}
                      max={100}
                      step={1}
                      value={[cp.shadowOpacity]}
                      onValueChange={([v]) =>
                        updateClipProps(
                          clipId,
                          {
                            captionProps: {
                              shadowOpacity: v,
                              shadowColor: cp.shadowColor ?? "#334155",
                            },
                          },
                          false
                        )
                      }
                      onValueCommit={([v]) =>
                        updateClipProps(
                          clipId,
                          {
                            captionProps: {
                              shadowOpacity: v,
                              shadowColor: cp.shadowColor ?? "#334155",
                            },
                          },
                          true
                        )
                      }
                    />
                    <span className="tabular-timecode w-12 shrink-0 rounded bg-muted px-2 py-1 text-right text-xs font-medium">
                      {Math.round(cp.shadowOpacity)} %
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label>Blur</Label>
                  <div className="flex items-center gap-2.5">
                    <Slider
                      aria-label="Shadow blur"
                      min={0}
                      max={100}
                      step={1}
                      value={[cp.shadowBlur]}
                      onValueChange={([v]) =>
                        updateClipProps(
                          clipId,
                          {
                            captionProps: {
                              shadowBlur: v,
                              shadowColor: cp.shadowColor ?? "#334155",
                            },
                          },
                          false
                        )
                      }
                      onValueCommit={([v]) =>
                        updateClipProps(
                          clipId,
                          {
                            captionProps: {
                              shadowBlur: v,
                              shadowColor: cp.shadowColor ?? "#334155",
                            },
                          },
                          true
                        )
                      }
                    />
                    <span className="tabular-timecode w-12 shrink-0 rounded bg-muted px-2 py-1 text-right text-xs font-medium">
                      {Math.round(cp.shadowBlur)} %
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label>Distance</Label>
                  <div className="flex items-center gap-2.5">
                    <Slider
                      aria-label="Shadow distance"
                      min={0}
                      max={40}
                      step={1}
                      value={[cp.shadowDistance]}
                      onValueChange={([v]) =>
                        updateClipProps(
                          clipId,
                          {
                            captionProps: {
                              shadowDistance: v,
                              shadowColor: cp.shadowColor ?? "#334155",
                            },
                          },
                          false
                        )
                      }
                      onValueCommit={([v]) =>
                        updateClipProps(
                          clipId,
                          {
                            captionProps: {
                              shadowDistance: v,
                              shadowColor: cp.shadowColor ?? "#334155",
                            },
                          },
                          true
                        )
                      }
                    />
                    <span className="tabular-timecode w-12 shrink-0 rounded bg-muted px-2 py-1 text-right text-xs font-medium">
                      {Math.round(cp.shadowDistance)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label>Angle</Label>
                  <div className="flex items-center gap-2.5">
                    <Slider
                      aria-label="Shadow angle"
                      min={-180}
                      max={180}
                      step={1}
                      value={[cp.shadowAngle]}
                      onValueChange={([v]) =>
                        updateClipProps(
                          clipId,
                          {
                            captionProps: {
                              shadowAngle: v,
                              shadowColor: cp.shadowColor ?? "#334155",
                            },
                          },
                          false
                        )
                      }
                      onValueCommit={([v]) =>
                        updateClipProps(
                          clipId,
                          {
                            captionProps: {
                              shadowAngle: v,
                              shadowColor: cp.shadowColor ?? "#334155",
                            },
                          },
                          true
                        )
                      }
                    />
                    <span className="tabular-timecode w-12 shrink-0 rounded bg-muted px-2 py-1 text-right text-xs font-medium">
                      {Math.round(cp.shadowAngle)}
                    </span>
                  </div>
                </div>
              </div>
            }
          />
        </InspectorSection>

        {/* Glow */}
        <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
          <span className="text-xs font-semibold text-foreground">Glow</span>
          <Switch
            aria-label="Caption glow"
            checked={cp.glow}
            onCheckedChange={(checked) =>
              updateClipProps(clipId, { captionProps: { glow: checked } })
            }
          />
        </div>

        {/* Opacity */}
        <InspectorSection
          title="Opacity"
          onReset={() => updateClipProps(clipId, { captionProps: { opacity: 100 } })}
        >
          <div className="flex items-center gap-2.5">
            <Slider
              aria-label="Caption opacity"
              min={0}
              max={100}
              step={1}
              value={[cp.opacity]}
              onValueChange={([v]) =>
                updateClipProps(clipId, { captionProps: { opacity: v } }, false)
              }
              onValueCommit={([v]) =>
                updateClipProps(clipId, { captionProps: { opacity: v } }, true)
              }
            />
            <span className="tabular-timecode w-12 shrink-0 rounded bg-muted px-2 py-1 text-right text-xs font-medium text-foreground">
              {Math.round(cp.opacity)} %
            </span>
          </div>
        </InspectorSection>

        {/* Transform */}
        <InspectorSection
          title="Transform"
          onReset={() =>
            updateClipProps(clipId, {
              captionProps: { scale: 100, positionX: 0, positionY: 0, rotation: 0 },
            })
          }
        >
          <div className="flex flex-col gap-1.5">
            <Label>Scale</Label>
            <div className="flex items-center gap-2.5">
              <Slider
                aria-label="Caption scale"
                min={25}
                max={300}
                step={1}
                value={[cp.scale]}
                onValueChange={([v]) =>
                  updateClipProps(clipId, { captionProps: { scale: v } }, false)
                }
                onValueCommit={([v]) =>
                  updateClipProps(clipId, { captionProps: { scale: v } }, true)
                }
              />
              <span className="tabular-timecode w-12 shrink-0 rounded bg-muted px-2 py-1 text-right text-xs font-medium text-foreground">
                {Math.round(cp.scale)} %
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>Position</Label>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex items-center rounded-md border border-input bg-muted/40 px-2">
                <Input
                  aria-label="Caption position X"
                  type="number"
                  value={cp.positionX}
                  onChange={(e) =>
                    updateClipProps(clipId, {
                      captionProps: { positionX: Number(e.target.value) || 0 },
                    })
                  }
                  className="h-7 border-0 bg-transparent px-0 text-xs focus-visible:ring-0"
                />
                <span className="text-[11px] text-muted-foreground">X</span>
              </div>
              <div className="flex items-center rounded-md border border-input bg-muted/40 px-2">
                <Input
                  aria-label="Caption position Y"
                  type="number"
                  value={cp.positionY}
                  onChange={(e) =>
                    updateClipProps(clipId, {
                      captionProps: { positionY: Number(e.target.value) || 0 },
                    })
                  }
                  className="h-7 border-0 bg-transparent px-0 text-xs focus-visible:ring-0"
                />
                <span className="text-[11px] text-muted-foreground">Y</span>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="caption-rotate">Rotate</Label>
            <div className="flex items-center gap-2">
              <Input
                id="caption-rotate"
                type="number"
                value={cp.rotation}
                onChange={(e) =>
                  updateClipProps(clipId, {
                    captionProps: { rotation: Number(e.target.value) || 0 },
                  })
                }
                className="h-7 w-24 text-xs"
              />
              <span className="text-xs text-muted-foreground">°</span>
            </div>
          </div>
        </InspectorSection>
      </TabsContent>

      {/* PRESETS TAB */}
      <TabsContent value="presets" className="mt-0 flex flex-col gap-3 p-3">
        <Tabs
          value={presetSubTab}
          onValueChange={(v) => setPresetSubTab(v as "styles" | "templates")}
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="styles">Styles</TabsTrigger>
            <TabsTrigger value="templates">Templates</TabsTrigger>
          </TabsList>

          <TabsContent value="styles" className="mt-3">
            <div className="grid grid-cols-3 gap-2">
              {CAPTION_STYLE_PRESETS.map((preset) => {
                const isActive = preset.isNone ? !cp.presetId : cp.presetId === preset.id;

                return (
                  <Tooltip key={preset.id}>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={preset.label}
                        aria-pressed={isActive}
                        onClick={() => applyPreset(preset)}
                        className={cn(
                          "flex h-14 items-center justify-center rounded-md border bg-muted/60 px-1.5 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                          isActive ? "border-ring ring-2 ring-ring/40" : "border-border"
                        )}
                      >
                        {preset.isNone ? (
                          <BanIcon className="size-4 text-muted-foreground" />
                        ) : (
                          <span
                            style={{
                              color: preset.fillColor,
                              backgroundColor: preset.backgroundColor ?? "transparent",
                              WebkitTextStroke:
                                preset.strokeColor && preset.strokeWidth > 0
                                  ? `${Math.min(2, preset.strokeWidth)}px ${preset.strokeColor}`
                                  : undefined,
                              paintOrder: "stroke fill",
                              textShadow: [
                                preset.shadowColor ? `0 1px 3px ${preset.shadowColor}` : "",
                                preset.glow
                                  ? `0 0 6px ${preset.strokeColor || preset.fillColor}`
                                  : "",
                              ]
                                .filter(Boolean)
                                .join(", ") || undefined,
                            }}
                            className="rounded px-2 py-0.5 text-xs font-bold"
                          >
                            Text
                          </span>
                        )}
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{preset.label}</TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          </TabsContent>

          <TabsContent value="templates" className="mt-3 flex flex-col gap-2">
            <button
              type="button"
              onClick={() =>
                updateClipProps(clipId, {
                  captionProps: {
                    fontSize: 34,
                    bold: true,
                    uppercase: true,
                    positionX: 0,
                    positionY: -40,
                    backgroundColor: null,
                    strokeColor: "#111827",
                    strokeWidth: 3,
                    fillColor: "#FACC15",
                    presetId: "gold-outline",
                  },
                })
              }
              className="flex items-center justify-between rounded-md border border-border bg-muted/50 px-3 py-2.5 text-left text-xs font-medium hover:bg-accent cursor-pointer"
            >
              <span>Bold Hook Title</span>
              <Badge variant="secondary">34px</Badge>
            </button>

            <button
              type="button"
              onClick={() =>
                updateClipProps(clipId, {
                  captionProps: {
                    fontSize: 22,
                    bold: false,
                    uppercase: false,
                    positionX: 0,
                    positionY: 0,
                    backgroundColor: "#111827",
                    strokeColor: null,
                    fillColor: "#FFFFFF",
                    presetId: "black-pill",
                  },
                })
              }
              className="flex items-center justify-between rounded-md border border-border bg-muted/50 px-3 py-2.5 text-left text-xs font-medium hover:bg-accent cursor-pointer"
            >
              <span>Subtitle Pill</span>
              <Badge variant="secondary">22px</Badge>
            </button>

            <button
              type="button"
              onClick={() =>
                updateClipProps(clipId, {
                  captionProps: {
                    fontSize: 28,
                    bold: true,
                    uppercase: false,
                    positionX: 0,
                    positionY: 0,
                    backgroundColor: "#7C3AED",
                    strokeColor: null,
                    fillColor: "#FFFFFF",
                    presetId: "purple-pill",
                  },
                })
              }
              className="flex items-center justify-between rounded-md border border-border bg-muted/50 px-3 py-2.5 text-left text-xs font-medium hover:bg-accent cursor-pointer"
            >
              <span>Highlight Callout</span>
              <Badge variant="secondary">28px</Badge>
            </button>
          </TabsContent>
        </Tabs>
      </TabsContent>

      {/* TEXT TO SPEECH TAB */}
      <TabsContent value="tts" className="mt-0">
        <CaptionTtsTab
          clipId={clipId}
          captionText={cp.text}
          voiceProfileId={cp.voiceProfileId}
        />
      </TabsContent>

      {/* PRONUNCIATION DICTIONARY TAB */}
      <TabsContent value="pronunciation" className="mt-0">
        <CaptionPronunciationTab
          captionText={cp.text}
          voiceProfileId={cp.voiceProfileId}
        />
      </TabsContent>
    </Tabs>
  );
}

const MASK_OPTIONS: { id: string; label: string }[] = [
  { id: "none", label: "None" },
  { id: "horizontal", label: "Horizontal" },
  { id: "mirror", label: "Mirror" },
  { id: "circle", label: "Circle" },
  { id: "rectangle", label: "Rectangle" },
  { id: "heart", label: "Heart" },
  { id: "stars", label: "Stars" },
];

const BLEND_MODES: { value: string; label: string }[] = [
  { value: "normal", label: "Normal" },
  { value: "multiply", label: "Multiply" },
  { value: "screen", label: "Screen" },
  { value: "overlay", label: "Overlay" },
  { value: "darken", label: "Darken" },
  { value: "lighten", label: "Lighten" },
  { value: "color-dodge", label: "Color Dodge" },
  { value: "soft-light", label: "Soft Light" },
  { value: "hard-light", label: "Hard Light" },
  { value: "difference", label: "Difference" },
  { value: "exclusion", label: "Exclusion" },
];

function MaskShapeIcon({ type }: { type: string }) {
  switch (type) {
    case "horizontal":
      return (
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="M4 12h16v8H4z" fill="currentColor" fillOpacity="0.3" stroke="none" />
          <line x1="4" y1="12" x2="20" y2="12" />
        </svg>
      );
    case "mirror":
      return (
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <rect x="4" y="9" width="16" height="6" fill="currentColor" fillOpacity="0.3" stroke="none" />
          <line x1="4" y1="9" x2="20" y2="9" />
          <line x1="4" y1="15" x2="20" y2="15" />
        </svg>
      );
    case "circle":
      return (
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <circle cx="12" cy="12" r="4.5" fill="currentColor" fillOpacity="0.2" />
        </svg>
      );
    case "rectangle":
      return (
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <rect x="7.5" y="7.5" width="9" height="9" rx="1" fill="currentColor" fillOpacity="0.2" />
        </svg>
      );
    case "heart":
      return (
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path
            d="M12 16.5s-4.2-2.7-4.2-5.4a2.3 2.3 0 0 1 4.2-1.2 2.3 2.3 0 0 1 4.2 1.2c0 2.7-4.2 5.4-4.2 5.4Z"
            fill="currentColor"
            fillOpacity="0.2"
          />
        </svg>
      );
    case "stars":
      return (
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path
            d="m12 7.2 1.35 2.75 3.05.45-2.2 2.15.52 3.05L12 14.15 9.28 15.6l.52-3.05-2.2-2.15 3.05-.45Z"
            fill="currentColor"
            fillOpacity="0.2"
          />
        </svg>
      );
    default:
      return <BanIcon className="size-4.5" />;
  }
}

function VideoInspector({
  clipId,
  vp,
  isImage,
}: {
  clipId: string;
  vp: VideoClipProps;
  isImage: boolean;
}) {
  const { updateClipProps } = useEditor();
  const [subView, setSubView] = useState<"basic" | "mask" | "color">("basic");

  const maskType = vp.maskType ?? "none";
  const maskFeather = vp.maskFeather ?? 0;
  const maskSize = vp.maskSize ?? 100;
  const maskPosX = vp.maskPositionX ?? 0;
  const maskPosY = vp.maskPositionY ?? 0;
  const maskRotation = vp.maskRotation ?? 0;
  const maskInvert = Boolean(vp.maskInvert);

  const brightness = vp.brightness ?? 0;
  const contrast = vp.contrast ?? 0;
  const saturation = vp.saturation ?? 0;
  const temperature = vp.temperature ?? 0;
  const blendMode = vp.blendMode ?? "normal";

  const activeMaskLabel = MASK_OPTIONS.find((m) => m.id === maskType)?.label ?? "None";

  if (subView === "mask") {
    return (
      <MaskSubView
        maskType={maskType}
        maskFeather={maskFeather}
        maskSize={maskSize}
        maskPosX={maskPosX}
        maskPosY={maskPosY}
        maskRotation={maskRotation}
        maskInvert={maskInvert}
        onPatch={(patch, commit = true) => updateClipProps(clipId, { videoProps: patch }, commit)}
        onReset={() =>
          updateClipProps(clipId, {
            videoProps: {
              maskFeather: 0,
              maskSize: 100,
              maskPositionX: 0,
              maskPositionY: 0,
              maskRotation: 0,
              maskInvert: false,
            },
          })
        }
        onDone={() => setSubView("basic")}
      />
    );
  }

  if (subView === "color") {
    const colorSliders: {
      key: "brightness" | "contrast" | "saturation" | "temperature";
      label: string;
      val: number;
    }[] = [
      { key: "brightness", label: "Brightness", val: brightness },
      { key: "contrast", label: "Contrast", val: contrast },
      { key: "saturation", label: "Saturation", val: saturation },
      { key: "temperature", label: "Temperature", val: temperature },
    ];

    return (
      <div className="flex flex-col">
        <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
          <button
            type="button"
            onClick={() => setSubView("basic")}
            className="flex items-center gap-1.5 text-xs font-semibold text-foreground hover:text-primary cursor-pointer"
          >
            <ChevronLeftIcon className="size-4" />
            <span>Color adjustment</span>
          </button>
          <button
            type="button"
            aria-label="Reset color adjustment"
            onClick={() =>
              updateClipProps(clipId, {
                videoProps: { brightness: 0, contrast: 0, saturation: 0, temperature: 0 },
              })
            }
            className="text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <RotateCcwIcon className="size-3.5" />
          </button>
        </div>

        <div className="flex flex-col gap-3 border-b border-border px-3 py-3">
          {colorSliders.map((item) => (
            <div key={item.key} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-[11px] text-muted-foreground">{item.label}</Label>
                <span className="tabular-timecode text-xs text-muted-foreground">
                  {Math.round(item.val)}
                </span>
              </div>
              <Slider
                aria-label={item.label}
                min={-100}
                max={100}
                step={1}
                value={[item.val]}
                onValueChange={([v]) =>
                  updateClipProps(clipId, { videoProps: { [item.key]: v } }, false)
                }
                onValueCommit={([v]) =>
                  updateClipProps(clipId, { videoProps: { [item.key]: v } }, true)
                }
              />
            </div>
          ))}
        </div>

        <div className="flex justify-end px-3 py-3">
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={() => setSubView("basic")}
            className="h-8 px-4 text-xs font-semibold"
          >
            Done
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      {/* Mask */}
      <div className="border-b border-border px-3 py-3">
        <span className="mb-2 block text-xs font-semibold text-foreground">Mask</span>
        <button
          type="button"
          onClick={() => setSubView("mask")}
          className="flex w-full items-center justify-between rounded-lg px-1 py-1 text-left transition-colors hover:bg-muted/60 cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-md border border-border bg-muted/60 text-foreground">
              <MaskShapeIcon type={maskType} />
            </span>
            <span className="text-xs text-muted-foreground">{activeMaskLabel}</span>
          </span>
          <ChevronRightIcon className="size-4 text-muted-foreground" />
        </button>
      </div>

      {/* Color adjustment */}
      <div className="border-b border-border px-3 py-3">
        <button
          type="button"
          onClick={() => setSubView("color")}
          className="flex w-full items-center justify-between rounded-lg px-1 py-1 text-left transition-colors hover:bg-muted/60 cursor-pointer"
        >
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-semibold text-foreground">Color adjustment</span>
            <span className="text-[11px] text-muted-foreground">Basic, HSL, Curves</span>
          </div>
          <ChevronRightIcon className="size-4 text-muted-foreground" />
        </button>
      </div>

      {/* Blend */}
      <div className="flex flex-col gap-3 border-b border-border px-3 py-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-foreground">Blend</span>
          <button
            type="button"
            aria-label="Reset blend"
            onClick={() =>
              updateClipProps(clipId, {
                videoProps: { blendMode: "normal", opacity: 100 },
              })
            }
            className="text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <RotateCcwIcon className="size-3.5" />
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label className="text-[11px] text-muted-foreground">Mode</Label>
          <Select
            value={blendMode}
            onValueChange={(v) => updateClipProps(clipId, { videoProps: { blendMode: v } })}
          >
            <SelectTrigger className="h-8 w-full text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {BLEND_MODES.map((m) => (
                  <SelectItem key={m.value} value={m.value}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label className="text-[11px] text-muted-foreground">Opacity</Label>
          <div className="flex items-center gap-2">
            <Slider
              aria-label="Video opacity"
              min={0}
              max={100}
              step={1}
              value={[vp.opacity]}
              onValueChange={([v]) =>
                updateClipProps(clipId, { videoProps: { opacity: v } }, false)
              }
              onValueCommit={([v]) =>
                updateClipProps(clipId, { videoProps: { opacity: v } }, true)
              }
              className="flex-1"
            />
            <div className="flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2 py-1 text-xs tabular-timecode">
              <span>{Math.round(vp.opacity)}</span>
              <span className="text-muted-foreground">%</span>
            </div>
          </div>
        </div>
      </div>

      {/* Stabilize / Reduce image noise / Remove flicker */}
      <div className="flex flex-col divide-y divide-border border-b border-border px-3">
        {!isImage && (
          <div className="flex items-center justify-between py-2.5">
            <Label htmlFor="video-stabilize" className="text-xs font-semibold text-foreground">
              Stabilize
            </Label>
            <Switch
              id="video-stabilize"
              checked={Boolean(vp.stabilize)}
              onCheckedChange={(checked) =>
                updateClipProps(clipId, { videoProps: { stabilize: checked } })
              }
            />
          </div>
        )}

        <div className="flex items-center justify-between py-2.5">
          <Label htmlFor="video-noise" className="text-xs font-semibold text-foreground">
            Reduce image noise
          </Label>
          <Switch
            id="video-noise"
            checked={Boolean(vp.reduceNoise)}
            onCheckedChange={(checked) =>
              updateClipProps(clipId, { videoProps: { reduceNoise: checked } })
            }
          />
        </div>

        {!isImage && (
          <div className="flex items-center justify-between py-2.5">
            <Label htmlFor="video-flicker" className="text-xs font-semibold text-foreground">
              Remove flicker
            </Label>
            <Switch
              id="video-flicker"
              checked={Boolean(vp.removeFlicker)}
              onCheckedChange={(checked) =>
                updateClipProps(clipId, { videoProps: { removeFlicker: checked } })
              }
            />
          </div>
        )}
      </div>

      {/* Existing Transform section */}
      <InspectorSection title="Transform">
        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="pos-x">Position X</Label>
            <Input
              id="pos-x"
              type="number"
              value={vp.positionX}
              onChange={(e) =>
                updateClipProps(clipId, {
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
              value={vp.positionY}
              onChange={(e) =>
                updateClipProps(clipId, {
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
              {Math.round(vp.scale)}%
            </span>
          </div>
          <Slider
            aria-label="Video scale"
            min={10}
            max={300}
            step={1}
            value={[vp.scale]}
            onValueChange={([v]) =>
              updateClipProps(clipId, { videoProps: { scale: v } }, false)
            }
            onValueCommit={([v]) =>
              updateClipProps(clipId, { videoProps: { scale: v } }, true)
            }
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <Label>Rotation</Label>
            <span className="tabular-timecode text-xs text-muted-foreground">
              {Math.round(vp.rotation)}°
            </span>
          </div>
          <Slider
            aria-label="Video rotation"
            min={-180}
            max={180}
            step={1}
            value={[vp.rotation]}
            onValueChange={([v]) =>
              updateClipProps(clipId, { videoProps: { rotation: v } }, false)
            }
            onValueCommit={([v]) =>
              updateClipProps(clipId, { videoProps: { rotation: v } }, true)
            }
          />
        </div>
      </InspectorSection>

      {/* Effects */}
      <div className="flex flex-col gap-3 border-t border-border px-3 py-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-foreground">Effects</span>
          <button
            type="button"
            aria-label="Reset blur"
            onClick={() =>
              updateClipProps(clipId, {
                videoProps: { blur: 0 },
              })
            }
            className="text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <RotateCcwIcon className="size-3.5" />
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <Label>Blur</Label>
            <span className="tabular-timecode text-xs text-muted-foreground">
              {Math.round(vp.blur ?? 0)}
            </span>
          </div>
          <Slider
            aria-label="Clip blur"
            min={0}
            max={100}
            step={1}
            value={[vp.blur ?? 0]}
            onValueChange={([v]) =>
              updateClipProps(clipId, { videoProps: { blur: v } }, false)
            }
            onValueCommit={([v]) =>
              updateClipProps(clipId, { videoProps: { blur: v } }, true)
            }
          />
        </div>
      </div>
    </div>
  );
}

function MaskSubView({
  maskType,
  maskFeather,
  maskSize,
  maskPosX,
  maskPosY,
  maskRotation,
  maskInvert,
  onPatch,
  onReset,
  onDone,
}: {
  maskType: string;
  maskFeather: number;
  maskSize: number;
  maskPosX: number;
  maskPosY: number;
  maskRotation: number;
  maskInvert: boolean;
  onPatch: (patch: Record<string, unknown>, commit?: boolean) => void;
  onReset: () => void;
  onDone: () => void;
}) {
  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
        <button
          type="button"
          onClick={onDone}
          className="flex items-center gap-1.5 text-xs font-semibold text-foreground hover:text-primary cursor-pointer"
        >
          <ChevronLeftIcon className="size-4" />
          <span>Mask</span>
        </button>
      </div>

      <div className="border-b border-border px-3 py-3">
        <div className="grid grid-cols-4 gap-2">
          {MASK_OPTIONS.map((item) => {
            const active = maskType === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onPatch({ maskType: item.id })}
                className="flex flex-col items-center gap-1 cursor-pointer"
              >
                <div
                  className={cn(
                    "flex size-12 items-center justify-center rounded-lg border bg-muted/60 text-foreground transition-colors hover:bg-muted",
                    active
                      ? "border-ring bg-accent text-accent-foreground ring-1 ring-ring"
                      : "border-border"
                  )}
                >
                  <MaskShapeIcon type={item.id} />
                </div>
                <span className="max-w-full truncate text-[10px] text-muted-foreground">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-3 border-b border-border px-3 py-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-foreground">Adjust</span>
          <button
            type="button"
            aria-label="Reset mask adjust"
            onClick={onReset}
            className="text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <RotateCcwIcon className="size-3.5" />
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label className="text-[11px] text-muted-foreground">Feather</Label>
          <div className="flex items-center gap-2">
            <Slider
              aria-label="Mask feather"
              min={0}
              max={100}
              step={1}
              value={[maskFeather]}
              onValueChange={([v]) => onPatch({ maskFeather: v }, false)}
              onValueCommit={([v]) => onPatch({ maskFeather: v }, true)}
              className="flex-1"
            />
            <Input
              type="number"
              min={0}
              max={100}
              value={Math.round(maskFeather)}
              onChange={(e) =>
                onPatch({
                  maskFeather: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                })
              }
              className="h-7 w-16 text-xs tabular-timecode"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label className="text-[11px] text-muted-foreground">Size</Label>
          <div className="flex items-center gap-2">
            <Slider
              aria-label="Mask size"
              min={10}
              max={300}
              step={1}
              value={[maskSize]}
              onValueChange={([v]) => onPatch({ maskSize: v }, false)}
              onValueCommit={([v]) => onPatch({ maskSize: v }, true)}
              className="flex-1"
            />
            <Input
              type="number"
              min={10}
              max={300}
              value={Math.round(maskSize)}
              onChange={(e) =>
                onPatch({
                  maskSize: Math.max(10, Math.min(300, Number(e.target.value) || 100)),
                })
              }
              className="h-7 w-16 text-xs tabular-timecode"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label className="text-[11px] text-muted-foreground">Position</Label>
          <div className="grid grid-cols-2 gap-2">
            <div className="relative">
              <Input
                aria-label="Mask position X"
                type="number"
                value={Math.round(maskPosX)}
                onChange={(e) =>
                  onPatch({ maskPositionX: Number(e.target.value) || 0 })
                }
                className="h-7 pr-5 text-xs tabular-timecode"
              />
              <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[10px] text-muted-foreground">
                X
              </span>
            </div>
            <div className="relative">
              <Input
                aria-label="Mask position Y"
                type="number"
                value={Math.round(maskPosY)}
                onChange={(e) =>
                  onPatch({ maskPositionY: Number(e.target.value) || 0 })
                }
                className="h-7 pr-5 text-xs tabular-timecode"
              />
              <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[10px] text-muted-foreground">
                Y
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label className="text-[11px] text-muted-foreground">Rotation</Label>
          <div className="flex items-center gap-2">
            <Slider
              aria-label="Mask rotation"
              min={-180}
              max={180}
              step={1}
              value={[maskRotation]}
              onValueChange={([v]) => onPatch({ maskRotation: v }, false)}
              onValueCommit={([v]) => onPatch({ maskRotation: v }, true)}
              className="flex-1"
            />
            <Input
              type="number"
              min={-180}
              max={180}
              value={Math.round(maskRotation)}
              onChange={(e) =>
                onPatch({
                  maskRotation: Math.max(-180, Math.min(180, Number(e.target.value) || 0)),
                })
              }
              className="h-7 w-16 text-xs tabular-timecode"
            />
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between px-3 py-3">
        <button
          type="button"
          aria-pressed={maskInvert}
          onClick={() => onPatch({ maskInvert: !maskInvert })}
          className={cn(
            "flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer",
            maskInvert
              ? "border-ring bg-accent text-accent-foreground"
              : "border-border bg-muted/40 text-muted-foreground hover:text-foreground"
          )}
        >
          <span>Invert</span>
        </button>

        <Button
          type="button"
          variant="default"
          size="sm"
          onClick={onDone}
          className="h-8 px-4 text-xs font-semibold"
        >
          Done
        </Button>
      </div>
    </div>
  );
}

function EffectInspector({
  clipId,
  ep,
  onClose,
}: {
  clipId: string;
  ep: EffectClipProps;
  onClose: () => void;
}) {
  const { updateClipProps } = useEditor();
  const [subView, setSubView] = useState<"basic" | "mask">("basic");
  const isFilter = ep.effectType === "filter";
  const intensityVal = Math.round(ep.intensity ?? 100);
  const blurVal = Math.round(ep.blur ?? 50);
  const maskType = ep.maskType ?? "none";
  const maskFeather = ep.maskFeather ?? 0;
  const maskSize = ep.maskSize ?? 100;
  const maskPosX = ep.maskPositionX ?? 0;
  const maskPosY = ep.maskPositionY ?? 0;
  const maskRotation = ep.maskRotation ?? 0;
  const maskInvert = Boolean(ep.maskInvert);
  const activeMaskLabel = MASK_OPTIONS.find((m) => m.id === maskType)?.label ?? "None";

  if (subView === "mask") {
    return (
      <MaskSubView
        maskType={maskType}
        maskFeather={maskFeather}
        maskSize={maskSize}
        maskPosX={maskPosX}
        maskPosY={maskPosY}
        maskRotation={maskRotation}
        maskInvert={maskInvert}
        onPatch={(patch, commit = true) =>
          updateClipProps(
            clipId,
            {
              effectProps:
                "maskSize" in patch
                  ? { ...patch, maskWidth: undefined, maskHeight: undefined }
                  : patch,
            },
            commit
          )
        }
        onReset={() =>
          updateClipProps(clipId, {
            effectProps: {
              maskFeather: 0,
              maskSize: 100,
              maskWidth: undefined,
              maskHeight: undefined,
              maskPositionX: 0,
              maskPositionY: 0,
              maskRotation: 0,
              maskInvert: false,
            },
          })
        }
        onDone={() => setSubView("basic")}
      />
    );
  }

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
        <span className="text-xs font-semibold text-foreground">Basic</span>
        <button
          type="button"
          aria-label="Close effect inspector"
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground cursor-pointer"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>

      <div className="flex flex-col gap-3 px-3 py-3">
        {isFilter ? (
          <>
            <div className="flex items-center justify-between">
              <Label className="text-xs font-medium text-foreground">Intensity</Label>
              <button
                type="button"
                aria-label="Reset filter intensity"
                onClick={() =>
                  updateClipProps(clipId, {
                    effectProps: { intensity: 100 },
                  })
                }
                className="text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <RotateCcwIcon className="size-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-3">
              <Slider
                aria-label="Filter intensity"
                className="flex-1"
                min={0}
                max={100}
                step={1}
                value={[intensityVal]}
                onValueChange={([v]) =>
                  updateClipProps(clipId, { effectProps: { intensity: v } }, false)
                }
                onValueCommit={([v]) =>
                  updateClipProps(clipId, { effectProps: { intensity: v } }, true)
                }
              />
              <Input
                aria-label="Filter intensity value"
                type="number"
                min={0}
                max={100}
                value={intensityVal}
                onChange={(e) => {
                  const raw = Number(e.target.value);
                  const clamped = Number.isFinite(raw) ? Math.max(0, Math.min(100, Math.round(raw))) : 0;
                  updateClipProps(clipId, { effectProps: { intensity: clamped } });
                }}
                className="h-8 w-16 bg-muted/70 text-center tabular-timecode text-xs"
              />
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">Adjustments</span>
              <button
                type="button"
                aria-label="Reset effect adjustments"
                onClick={() =>
                  updateClipProps(clipId, {
                    effectProps: { blur: 50 },
                  })
                }
                className="text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <RotateCcwIcon className="size-3.5" />
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <Label className="text-xs text-muted-foreground capitalize">
                {ep.effectType || "Intensity"}
              </Label>
              <div className="flex items-center gap-3">
                <Slider
                  aria-label="Effect blur"
                  className="flex-1"
                  min={0}
                  max={100}
                  step={1}
                  value={[blurVal]}
                  onValueChange={([v]) =>
                    updateClipProps(clipId, { effectProps: { blur: v } }, false)
                  }
                  onValueCommit={([v]) =>
                    updateClipProps(clipId, { effectProps: { blur: v } }, true)
                  }
                />
                <Input
                  aria-label="Effect blur value"
                  type="number"
                  min={0}
                  max={100}
                  value={blurVal}
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    const clamped = Number.isFinite(raw) ? Math.max(0, Math.min(100, Math.round(raw))) : 0;
                    updateClipProps(clipId, { effectProps: { blur: clamped } });
                  }}
                  className="h-8 w-16 bg-muted/70 text-center tabular-timecode text-xs"
                />
              </div>
            </div>
          </>
        )}
      </div>

      {/* Mask */}
      <div className="border-t border-border px-3 py-3">
        <span className="mb-2 block text-xs font-semibold text-foreground">Mask</span>
        <button
          type="button"
          onClick={() => setSubView("mask")}
          className="flex w-full items-center justify-between rounded-lg px-1 py-1 text-left transition-colors hover:bg-muted/60 cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-md border border-border bg-muted/60 text-foreground">
              <MaskShapeIcon type={maskType} />
            </span>
            <span className="text-xs text-muted-foreground">{activeMaskLabel}</span>
          </span>
          <ChevronRightIcon className="size-4 text-muted-foreground" />
        </button>
      </div>
    </div>
  );
}

export function InspectorPanel({ width, collapsed, onToggleCollapse }: InspectorPanelProps) {
  const {
    project,
    selectedClip,
    selectedClipIds,
    selectClip,
    updateClipProps,
    updateClipsProps,
    isolateVocalFromClip,
    restoreOriginalAudioClip,
    canRestoreOriginalAudio,
    isolatingClipId,
    isolateProgress,
  } = useEditor();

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
              {selectedClip.kind === "captions"
                ? selectedClip.captionProps?.isText
                  ? "Text"
                  : "Captions"
                : selectedClip.kind}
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

      <ScrollArea className="flex-1 min-w-0 [&_[data-radix-scroll-area-viewport]>div]:!block">
        {!selectedClip ? (
          <div className="flex h-48 items-center justify-center px-5 text-center">
            <p className="text-xs text-muted-foreground">Select a clip to edit its properties.</p>
          </div>
        ) : (
          <div className="flex w-full min-w-0 flex-col">
            {selectedClip.kind === "video" && selectedClip.videoProps && (
              <VideoInspector
                key={selectedClip.id}
                clipId={selectedClip.id}
                vp={selectedClip.videoProps}
                isImage={
                  project.assets.find((a) => a.id === selectedClip.assetId)?.kind === "image"
                }
              />
            )}

            {selectedClip.kind === "captions" && selectedClip.captionProps && (
              <CaptionInspector clipId={selectedClip.id} cp={selectedClip.captionProps} />
            )}

            {selectedClip.kind === "effects" && selectedClip.effectProps && (
              <EffectInspector
                clipId={selectedClip.id}
                ep={selectedClip.effectProps}
                onClose={() => selectClip(null)}
              />
            )}

            {selectedClip.kind === "audio" && selectedClip.audioProps && (
              <Tabs defaultValue="basic" className="flex flex-col">
                <div className="border-b border-border px-3 py-2">
                  <TabsList className="grid w-full grid-cols-3">
                    <TabsTrigger value="basic" className="text-[11px] px-1">
                      Basic
                    </TabsTrigger>
                    <TabsTrigger value="voice-changer" className="text-[11px] px-1">
                      Voice changer
                    </TabsTrigger>
                    <TabsTrigger value="speed" className="text-[11px] px-1">
                      Speed
                    </TabsTrigger>
                  </TabsList>
                </div>

                <TabsContent value="basic" className="mt-0 flex flex-col">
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

                  <InspectorSection title="Isolate vocal (htdemucs)">
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={Boolean(isolatingClipId)}
                        onClick={() => void isolateVocalFromClip(selectedClip.id, "keep")}
                        className="h-8 gap-1.5 text-xs"
                      >
                        <MicIcon className="size-3.5" />
                        Keep vocal
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={Boolean(isolatingClipId)}
                        onClick={() => void isolateVocalFromClip(selectedClip.id, "remove")}
                        className="h-8 gap-1.5 text-xs"
                      >
                        <MusicIcon className="size-3.5" />
                        Remove vocal
                      </Button>
                    </div>

                    {isolatingClipId === selectedClip.id && isolateProgress && (
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                          <span className="flex items-center gap-1.5">
                            <Loader2Icon className="size-3 animate-spin" />
                            Running htdemucs...
                          </span>
                          <span className="tabular-timecode">
                            {Math.round(isolateProgress.percent)}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full bg-primary transition-all duration-200"
                            style={{
                              width: `${Math.min(100, Math.max(0, isolateProgress.percent))}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {canRestoreOriginalAudio(selectedClip.id) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={Boolean(isolatingClipId)}
                        onClick={() => restoreOriginalAudioClip(selectedClip.id)}
                        className="h-8 w-full gap-1.5 text-xs"
                      >
                        <RotateCcwIcon className="size-3.5" />
                        Restore original audio
                      </Button>
                    )}
                  </InspectorSection>
                </TabsContent>

                <TabsContent value="voice-changer" className="mt-0 flex flex-col">
                  {(() => {
                    const selectedAudioIds = selectedClipIds.filter((id) => {
                      const c = project.clips.find((x) => x.id === id);
                      return Boolean(c && (c.kind === "audio" || (c.kind === "video" && c.audioProps)));
                    });
                    const targetIds =
                      selectedAudioIds.length > 1 ? selectedAudioIds : [selectedClip.id];
                    const allAudioIds = project.clips
                      .filter((c) => c.kind === "audio")
                      .map((c) => c.id);

                    return (
                      <>
                        <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-foreground">
                              Voice changer
                            </span>
                            {targetIds.length > 1 && (
                              <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                                {targetIds.length} selected
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            {allAudioIds.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateClipsProps(allAudioIds, {
                                    audioProps: {
                                      voiceChanger: selectedClip.audioProps?.voiceChanger ?? null,
                                    },
                                  })
                                }
                                className="text-[11px] font-medium text-primary hover:underline cursor-pointer"
                              >
                                Apply to all
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label="Reset voice changer"
                              onClick={() =>
                                updateClipsProps(targetIds, {
                                  audioProps: { voiceChanger: null },
                                })
                              }
                              className="text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              <XIcon className="size-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-col gap-1.5 p-3">
                          <button
                            type="button"
                            onClick={() =>
                              updateClipsProps(targetIds, {
                                audioProps: { voiceChanger: null },
                              })
                            }
                            className={cn(
                              "flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors cursor-pointer",
                              !selectedClip.audioProps?.voiceChanger
                                ? "border-primary bg-primary/10 text-foreground"
                                : "border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground"
                            )}
                          >
                            <BanIcon className="size-4 shrink-0" />
                            <span>None</span>
                          </button>

                          <div className="mt-1 flex flex-col gap-1">
                            {VOICE_CHANGER_PRESETS.map((preset) => {
                              const isActive =
                                selectedClip.audioProps?.voiceChanger === preset.id;
                              return (
                                <div
                                  key={preset.id}
                                  onClick={() =>
                                    updateClipsProps(targetIds, {
                                      audioProps: { voiceChanger: preset.id },
                                    })
                                  }
                                  className={cn(
                                    "flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors cursor-pointer",
                                    isActive
                                      ? "border-primary/70 bg-muted font-medium text-foreground"
                                      : "border-transparent bg-transparent text-foreground/90 hover:bg-muted/60"
                                  )}
                                >
                                  <span className="truncate">{preset.label}</span>
                                  <button
                                    type="button"
                                    aria-label={`Apply and preview ${preset.label}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      updateClipsProps(targetIds, {
                                        audioProps: { voiceChanger: preset.id },
                                      });
                                    }}
                                    className={cn(
                                      "flex size-6 shrink-0 items-center justify-center rounded-full border transition-colors cursor-pointer",
                                      isActive
                                        ? "border-primary/60 bg-primary/15 text-primary"
                                        : "border-border/70 bg-muted/70 text-muted-foreground hover:text-foreground"
                                    )}
                                  >
                                    <HeadphonesIcon className="size-3.5" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </TabsContent>

                <TabsContent value="speed" className="mt-0 flex flex-col">
                  {(() => {
                    const ap = selectedClip.audioProps;
                    const currentSpeed = ap.speed || 1;
                    const baseDurationSec = (selectedClip.durationMs * currentSpeed) / 1000;
                    const targetDurationSec = selectedClip.durationMs / 1000;

                    return (
                      <>
                        <InspectorSection
                          title="Basic"
                          onReset={() =>
                            updateClipProps(selectedClip.id, {
                              audioProps: { speed: 1, preservePitch: false },
                            })
                          }
                        >
                          <div className="flex flex-col gap-1.5">
                            <Label>Speed</Label>
                            <div className="flex items-center gap-2.5">
                              <Slider
                                aria-label="Audio speed"
                                min={0.2}
                                max={4.0}
                                step={0.1}
                                value={[currentSpeed]}
                                onValueChange={([v]) =>
                                  updateClipProps(
                                    selectedClip.id,
                                    { audioProps: { speed: Math.round(v * 10) / 10 } },
                                    false
                                  )
                                }
                                onValueCommit={([v]) =>
                                  updateClipProps(
                                    selectedClip.id,
                                    { audioProps: { speed: Math.round(v * 10) / 10 } },
                                    true
                                  )
                                }
                              />
                              <div className="flex h-7 w-16 shrink-0 items-center justify-between rounded-md bg-muted px-2">
                                <input
                                  aria-label="Audio speed value"
                                  type="number"
                                  min={0.2}
                                  max={4.0}
                                  step={0.1}
                                  value={Number(currentSpeed.toFixed(1))}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    if (Number.isFinite(val) && val >= 0.2 && val <= 4.0) {
                                      updateClipProps(selectedClip.id, {
                                        audioProps: { speed: Math.round(val * 10) / 10 },
                                      });
                                    }
                                  }}
                                  className="tabular-timecode w-9 bg-transparent text-xs font-medium text-foreground outline-none"
                                />
                                <span className="text-xs text-muted-foreground">x</span>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-col gap-1.5">
                            <Label>Duration</Label>
                            <div className="flex items-center justify-between gap-2">
                              <span className="tabular-timecode text-xs font-medium text-foreground">
                                {baseDurationSec.toFixed(1)}s
                              </span>
                              <div className="flex flex-1 items-center justify-center gap-[3px] overflow-hidden px-1">
                                {Array.from({ length: 12 }).map((_, i) => (
                                  <span
                                    key={i}
                                    className="h-2.5 w-[1.5px] rounded-full bg-border"
                                  />
                                ))}
                                <span className="text-[10px] text-muted-foreground">▸</span>
                              </div>
                              <div className="flex h-7 w-18 shrink-0 items-center justify-between rounded-md bg-muted px-2">
                                <input
                                  aria-label="Target audio duration seconds"
                                  type="number"
                                  min={0.2}
                                  step={0.1}
                                  value={Number(targetDurationSec.toFixed(1))}
                                  onChange={(e) => {
                                    const sec = Number(e.target.value);
                                    if (Number.isFinite(sec) && sec >= 0.2) {
                                      const nextSpeed = Math.min(
                                        4.0,
                                        Math.max(0.2, Math.round((baseDurationSec / sec) * 10) / 10)
                                      );
                                      updateClipProps(selectedClip.id, {
                                        audioProps: { speed: nextSpeed },
                                      });
                                    }
                                  }}
                                  className="tabular-timecode w-10 bg-transparent text-xs font-medium text-foreground outline-none"
                                />
                                <span className="text-xs text-muted-foreground">s</span>
                              </div>
                            </div>
                          </div>
                        </InspectorSection>

                        <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
                          <span className="text-xs font-semibold text-foreground">Pitch</span>
                          <Switch
                            aria-label="Preserve audio pitch"
                            checked={ap.preservePitch}
                            onCheckedChange={(checked) =>
                              updateClipProps(selectedClip.id, {
                                audioProps: { preservePitch: checked },
                              })
                            }
                          />
                        </div>
                      </>
                    );
                  })()}
                </TabsContent>
              </Tabs>
            )}
          </div>
        )}
      </ScrollArea>
    </aside>
  );
}
