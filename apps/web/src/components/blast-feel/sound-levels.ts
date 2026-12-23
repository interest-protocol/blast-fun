import { useSyncExternalStore } from "react";
import { deviceStore } from "#web/components/ui-libraries/device-store.ts";

/** This device's volume, and whether taps and pages sound. Trades and alerts follow `blast.sound`. */
export type SoundLevels = Readonly<{ volume: number; taps: boolean }>;

export const SOUND_LEVELS_KEY = "blast.soundLevels";
export const DEFAULT_LEVELS: SoundLevels = Object.freeze({ volume: 70, taps: false });

export function parseLevels(raw: string | null): SoundLevels {
  try {
    const data = JSON.parse(raw ?? "null");
    const volume = Number.isFinite(data?.volume) ? Math.min(100, Math.max(0, data.volume)) : DEFAULT_LEVELS.volume;
    return { volume, taps: data?.taps === true };
  } catch {
    return DEFAULT_LEVELS;
  }
}

function read(): SoundLevels {
  try {
    return parseLevels(window.localStorage.getItem(SOUND_LEVELS_KEY));
  } catch {
    return DEFAULT_LEVELS;
  }
}

export const soundLevels = deviceStore<SoundLevels>(read);

export function saveLevels(change: Partial<SoundLevels>): void {
  const levels = { ...soundLevels.get(), ...change };
  try {
    window.localStorage.setItem(SOUND_LEVELS_KEY, JSON.stringify(levels));
  } catch {
    // Private browsing can deny storage: the choice holds for this page.
  }
  soundLevels.set(levels);
}

function subscribe(listener: () => void): () => void {
  const off = soundLevels.subscribe(listener);
  const otherTab = (event: StorageEvent) => {
    if (event.key === SOUND_LEVELS_KEY || event.key === null) soundLevels.set(read());
  };
  window.addEventListener("storage", otherTab);
  return () => {
    off();
    window.removeEventListener("storage", otherTab);
  };
}

export function useSoundLevels(): SoundLevels {
  return useSyncExternalStore(subscribe, soundLevels.get, () => DEFAULT_LEVELS);
}

/** Calls `follow` now and on every change, here or in another tab. */
export function followLevels(follow: (levels: SoundLevels) => void): () => void {
  follow(soundLevels.get());
  return subscribe(() => follow(soundLevels.get()));
}
