import { useCallback, useEffect, useRef } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/lib/commands";
import { clamp } from "@/lib/timecode";
import { useEditor } from "@/store/editorStore";

interface AudioNodeEntry {
  el: HTMLAudioElement;
  gain: GainNode;
  assetPath: string;
}

export function useAudioSync() {
  const { project, getCurrentTimeMs, subscribeCurrentTime, isPlaying } = useEditor();
  const ctxRef = useRef<AudioContext | null>(null);
  const nodesRef = useRef<Map<string, AudioNodeEntry>>(new Map());

  const ensureContext = useCallback(() => {
    if (!ctxRef.current) {
      ctxRef.current = new AudioContext();
    }
    if (ctxRef.current.state === "suspended") {
      ctxRef.current.resume().catch(() => {});
    }
    return ctxRef.current;
  }, []);

  // Sync audio elements with current audio clips
  useEffect(() => {
    const audioClips = project.clips.filter((c) => c.kind === "audio");
    const activeIds = new Set(audioClips.map((c) => c.id));

    for (const [id, entry] of nodesRef.current.entries()) {
      if (!activeIds.has(id)) {
        entry.el.pause();
        entry.el.src = "";
        nodesRef.current.delete(id);
      }
    }

    for (const clip of audioClips) {
      const asset = project.assets.find((a) => a.id === clip.assetId);
      if (!asset) continue;
      const existing = nodesRef.current.get(clip.id);
      if (existing && existing.assetPath === asset.path) continue;

      if (existing) {
        existing.el.pause();
        existing.el.src = "";
        nodesRef.current.delete(clip.id);
      }

      const el = new Audio();
      el.preload = "auto";
      el.crossOrigin = "anonymous";
      el.src = isTauriRuntime() ? convertFileSrc(asset.path) : asset.path;

      const ctx = ensureContext();
      const source = ctx.createMediaElementSource(el);
      const gain = ctx.createGain();
      source.connect(gain);
      gain.connect(ctx.destination);

      nodesRef.current.set(clip.id, { el, gain, assetPath: asset.path });
    }
  }, [project.clips, project.assets, ensureContext]);

  // Synchronize playback, seeking, track mute/solo/volume, and clip volume/fades
  useEffect(() => {
    if (isPlaying) {
      ensureContext();
    }

    const audioTracks = project.tracks.filter((t) => t.kind === "audio");
    const anySolo = project.tracks.some((t) => t.solo);

    const syncAtTime = (ms: number) => {
      for (const clip of project.clips) {
        if (clip.kind !== "audio") continue;
        const entry = nodesRef.current.get(clip.id);
        if (!entry) continue;

        const track = audioTracks.find((t) => t.id === clip.trackId);
        const trackAudible = track
          ? anySolo
            ? track.solo && !track.muted
            : !track.muted
          : false;

        const inRange = ms >= clip.startMs && ms < clip.startMs + clip.durationMs;

        if (!inRange || !trackAudible) {
          if (!entry.el.paused) {
            entry.el.pause();
          }
          continue;
        }

        const elapsedInClip = ms - clip.startMs;
        const remainingInClip = clip.startMs + clip.durationMs - ms;
        const speed = clamp(clip.audioProps?.speed ?? 1, 0.2, 4.0);
        const desiredSec = (clip.sourceStartMs + elapsedInClip * speed) / 1000;
        const preservePitch = Boolean(clip.audioProps?.preservePitch);

        if (entry.el.playbackRate !== speed) {
          entry.el.playbackRate = speed;
        }
        if (entry.el.preservesPitch !== preservePitch) {
          entry.el.preservesPitch = preservePitch;
        }

        const trackVol = (track?.volume ?? 100) / 100;
        const clipVol = (clip.audioProps?.volume ?? 100) / 100;
        const fadeInMs = clip.audioProps?.fadeInMs ?? 0;
        const fadeOutMs = clip.audioProps?.fadeOutMs ?? 0;

        let fadeGain = 1;
        if (fadeInMs > 0 && elapsedInClip < fadeInMs) {
          fadeGain = Math.min(fadeGain, elapsedInClip / fadeInMs);
        }
        if (fadeOutMs > 0 && remainingInClip < fadeOutMs) {
          fadeGain = Math.min(fadeGain, remainingInClip / fadeOutMs);
        }

        const effectiveGain = clamp(trackVol * clipVol * fadeGain, 0, 2);
        entry.gain.gain.value = effectiveGain;

        const driftTolerance = isPlaying ? 0.35 : 0.05;
        if (Math.abs(entry.el.currentTime - desiredSec) > driftTolerance) {
          entry.el.currentTime = desiredSec;
        }

        if (isPlaying) {
          if (entry.el.paused) {
            entry.el.play().catch(() => {});
          }
        } else if (!entry.el.paused) {
          entry.el.pause();
        }
      }
    };

    syncAtTime(getCurrentTimeMs());
    return subscribeCurrentTime(syncAtTime);
  }, [project.clips, project.tracks, isPlaying, getCurrentTimeMs, subscribeCurrentTime, ensureContext]);

  useEffect(() => {
    return () => {
      for (const entry of nodesRef.current.values()) {
        entry.el.pause();
        entry.el.src = "";
      }
      nodesRef.current.clear();
      ctxRef.current?.close().catch(() => {});
    };
  }, []);
}
