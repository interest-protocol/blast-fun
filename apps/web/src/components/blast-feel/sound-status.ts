import { createStore } from "zustand/vanilla";

/** `waiting`: sound is on, and the browser holds it back until the reader presses something on the page. */
export type SoundStatus = "off" | "waiting" | "ready" | "failed";

/** What the Sound button says. The player writes it. */
export const soundStatus = createStore<SoundStatus>()(() => "off");
