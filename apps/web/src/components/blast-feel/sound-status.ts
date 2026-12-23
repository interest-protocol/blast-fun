import { createStore } from "zustand/vanilla";
import type { SoundFile } from "./sound-clips.ts";

export type SoundStatus = Readonly<{
  /** `waiting`: sound is on, and the browser holds it back until the reader presses something on the page. */
  state: "off" | "waiting" | "ready";
  /** The files that can play. */
  loaded: readonly SoundFile[];
  /** The switches whose file did not load. */
  failed: readonly SoundFile[];
}>;

export const SOUND_OFF: SoundStatus = { state: "off", loaded: [], failed: [] };

/** What the Sound button and menu say. The player writes it. */
export const soundStatus = createStore<SoundStatus>()(() => SOUND_OFF);
