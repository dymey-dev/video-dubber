import { useCallback, useEffect, useRef } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/lib/commands";
import { clamp } from "@/lib/timecode";
import { useEditor } from "@/store/editorStore";

interface AudioNodeEntry {
  el: HTMLAudioElement;
  gain: GainNode;
  filter: BiquadFilterNode;
  delay: DelayNode;
  delayGain: GainNode;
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
        entry.gain.disconnect();
        entry.filter.disconnect();
        entry.delay.disconnect();
        entry.delayGain.disconnect();
        nodesRef.current.delete(id);
      }
    }

    const assetMap = new Map(project.assets.map((a) => [a.id, a]));
    for (const clip of audioClips) {
      const asset = clip.assetId ? assetMap.get(clip.assetId) : undefined;
      if (!asset) continue;
      const existing = nodesRef.current.get(clip.id);
      if (existing && existing.assetPath === asset.path) continue;

      if (existing) {
        existing.el.pause();
        existing.el.src = "";
        existing.gain.disconnect();
        existing.filter.disconnect();
        existing.delay.disconnect();
        existing.delayGain.disconnect();
        nodesRef.current.delete(clip.id);
      }

      const el = new Audio();
      el.preload = "metadata";
      el.crossOrigin = "anonymous";
      el.src = isTauriRuntime() ? convertFileSrc(asset.path) : asset.path;

      const ctx = ensureContext();
      const source = ctx.createMediaElementSource(el);
      const filter = ctx.createBiquadFilter();
      filter.type = "allpass";
      const delay = ctx.createDelay(1.0);
      delay.delayTime.value = 0.12;
      const delayGain = ctx.createGain();
      delayGain.gain.value = 0;
      const gain = ctx.createGain();

      source.connect(filter);
      filter.connect(gain);
      filter.connect(delay);
      delay.connect(delayGain);
      delayGain.connect(gain);
      gain.connect(ctx.destination);

      nodesRef.current.set(clip.id, {
        el,
        gain,
        filter,
        delay,
        delayGain,
        assetPath: asset.path,
      });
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

        const vc = clip.audioProps?.voiceChanger ?? null;
        if (vc === "deep" || vc === "low") {
          entry.filter.type = "lowshelf";
          entry.filter.frequency.value = 280;
          entry.filter.gain.value = vc === "deep" ? 10 : 6;
          entry.delayGain.gain.value = 0;
        } else if (vc === "high" || vc === "elf" || vc === "teenager" || vc === "sweet" || vc === "energetic") {
          entry.filter.type = "highshelf";
          entry.filter.frequency.value = 1800;
          entry.filter.gain.value = vc === "elf" ? 10 : 6;
          entry.delayGain.gain.value = 0;
        } else if (vc === "valley" || vc === "echo" || vc === "3d-surround" || vc === "autotune") {
          entry.filter.type = vc === "valley" ? "lowpass" : "allpass";
          entry.filter.frequency.value = vc === "valley" ? 3200 : 1000;
          entry.filter.gain.value = 0;
          entry.delay.delayTime.value = vc === "valley" ? 0.16 : vc === "3d-surround" ? 0.035 : vc === "autotune" ? 0.02 : 0.11;
          entry.delayGain.gain.value = vc === "autotune" ? 0.35 : 0.4;
        } else if (vc === "robot") {
          entry.filter.type = "bandpass";
          entry.filter.frequency.value = 1100;
          entry.filter.Q.value = 4.5;
          entry.delay.delayTime.value = 0.015;
          entry.delayGain.gain.value = 0.45;
        } else if (vc === "telephone" || vc === "megaphone") {
          entry.filter.type = "bandpass";
          entry.filter.frequency.value = vc === "megaphone" ? 1600 : 1450;
          entry.filter.Q.value = vc === "megaphone" ? 1.9 : 1.6;
          entry.delayGain.gain.value = 0;
        } else {
          entry.filter.type = "allpass";
          entry.filter.gain.value = 0;
          entry.delayGain.gain.value = 0;
        }

        if (isPlaying) {
          const driftTolerance = 0.35;
          if (!entry.el.seeking && Math.abs(entry.el.currentTime - desiredSec) > driftTolerance) {
            entry.el.currentTime = desiredSec;
          }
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
