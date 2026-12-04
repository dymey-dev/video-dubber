import React, { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  BanIcon,
  BoldIcon,
  CaseSensitiveIcon,
  ChevronDownIcon,
  HeadphonesIcon,
  ItalicIcon,
  Loader2Icon,
  MoreHorizontalIcon,
  PanelRightCloseIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
  UnderlineIcon,
  Volume2Icon,
} from "lucide-react";
import type { CaptionAlignment } from "@/bindings/CaptionAlignment";
import type { CaptionClipProps } from "@/bindings/CaptionClipProps";
import type { TtsVoice } from "@/bindings/TtsVoice";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CAPTION_STYLE_PRESETS, type CaptionStylePreset } from "@/lib/captionPresets";
import { commands, isTauriRuntime } from "@/lib/commands";
import { cn } from "@/lib/utils";
import { useEditor } from "@/store/editorStore";

interface InspectorPanelProps {
  width: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

const FONT_FAMILIES = [
  { value: "Inter", label: "Default (Inter)" },
  { value: "Georgia", label: "Georgia" },
  { value: "Courier New", label: "Courier New" },
  { value: "Impact", label: "Impact" },
  { value: "Arial Black", label: "Arial Black" },
  { value: "Trebuchet MS", label: "Trebuchet MS" },
];

const FONT_SIZES = [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 42, 48, 56, 64, 72];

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
      const sampleText = captionText.trim() || "Hello, this is an Edge TTS voice preview.";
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

function CaptionInspector({
  clipId,
  cp,
}: {
  clipId: string;
  cp: CaptionClipProps;
}) {
  const { updateClipProps } = useEditor();
  const [captionTab, setCaptionTab] = useState<"basic" | "presets" | "tts">("basic");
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
      onValueChange={(v) => setCaptionTab(v as "basic" | "presets" | "tts")}
      className="flex flex-col"
    >
      <div className="border-b border-border px-3 py-2">
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="basic">Basic</TabsTrigger>
          <TabsTrigger value="presets">Presets</TabsTrigger>
          <TabsTrigger value="tts">Speech</TabsTrigger>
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
          <Label>Format</Label>
          <div className="flex flex-wrap items-center gap-1.5">
            <Select
              value={String(cp.fontSize)}
              onValueChange={(val) =>
                updateClipProps(clipId, { captionProps: { fontSize: Number(val) } })
              }
            >
              <SelectTrigger aria-label="Font size" className="h-8 w-16 px-2">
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

            <Button
              type="button"
              variant={cp.bold ? "secondary" : "ghost"}
              size="icon-sm"
              aria-label="Bold"
              aria-pressed={cp.bold}
              onClick={() => updateClipProps(clipId, { captionProps: { bold: !cp.bold } })}
              className={cn(cp.bold && "ring-1 ring-ring/40")}
            >
              <BoldIcon className="size-3.5" />
            </Button>

            <Button
              type="button"
              variant={cp.italic ? "secondary" : "ghost"}
              size="icon-sm"
              aria-label="Italic"
              aria-pressed={cp.italic}
              onClick={() => updateClipProps(clipId, { captionProps: { italic: !cp.italic } })}
              className={cn(cp.italic && "ring-1 ring-ring/40")}
            >
              <ItalicIcon className="size-3.5" />
            </Button>

            <Button
              type="button"
              variant={cp.underline ? "secondary" : "ghost"}
              size="icon-sm"
              aria-label="Underline"
              aria-pressed={cp.underline}
              onClick={() =>
                updateClipProps(clipId, { captionProps: { underline: !cp.underline } })
              }
              className={cn(cp.underline && "ring-1 ring-ring/40")}
            >
              <UnderlineIcon className="size-3.5" />
            </Button>

            <Button
              type="button"
              variant={cp.uppercase ? "secondary" : "ghost"}
              size="icon-sm"
              aria-label="Uppercase"
              aria-pressed={cp.uppercase}
              onClick={() =>
                updateClipProps(clipId, { captionProps: { uppercase: !cp.uppercase } })
              }
              className={cn(cp.uppercase && "ring-1 ring-ring/40")}
            >
              <CaseSensitiveIcon className="size-3.5" />
            </Button>
          </div>

          <ToggleGroup
            type="single"
            value={cp.alignment}
            onValueChange={(val) => {
              if (!val) return;
              updateClipProps(clipId, { captionProps: { alignment: val as CaptionAlignment } });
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

        {/* Style */}
        <InspectorSection
          title="Style"
          onReset={() =>
            updateClipProps(clipId, {
              captionProps: {
                fillColor: "#FFFFFF",
                strokeColor: null,
                strokeWidth: 2,
                backgroundColor: "#172033",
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
    </Tabs>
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
              <CaptionInspector clipId={selectedClip.id} cp={selectedClip.captionProps} />
            )}

            {selectedClip.kind === "audio" && selectedClip.audioProps && (
              <Tabs defaultValue="basic" className="flex flex-col">
                <div className="border-b border-border px-3 py-2">
                  <TabsList className="grid w-full grid-cols-2">
                    <TabsTrigger value="basic">Basic</TabsTrigger>
                    <TabsTrigger value="speed">Speed</TabsTrigger>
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
