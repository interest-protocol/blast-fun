import { createStore } from "zustand/vanilla";

export type SoundStatus = Readonly<{
  /** `waiting`: sound is on, and the browser holds it back until the reader presses something on the page. */
  state: "off" | "waiting" | "ready";
  /** The sound file can play. */
  loaded: boolean;
  /** It did not load. The next press tries it again. */
  failed: boolean;
}>;

export const SOUND_OFF: SoundStatus = { state: "off", loaded: false, failed: false };

/** What the Sound button and menu say. The player writes it. */
export const soundStatus = createStore<SoundStatus>()(() => SOUND_OFF);
