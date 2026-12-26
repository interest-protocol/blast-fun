import type { FeelSignal } from "./feel-cues.ts";
import type { FeelPlayOptions } from "./feel-gate.ts";

type Play = (signal: FeelSignal, options?: FeelPlayOptions) => void;

let page: Play | null = null;

/** The mounted layer answers `playFeel` until the returned function runs. */
export function answerFeel(play: Play): () => void {
  page = play;
  return () => {
    if (page === play) page = null;
  };
}

/** Plays one cue from code outside React, such as a toast; nothing where no layer is mounted. */
export const playFeel: Play = (signal, options) => page?.(signal, options);
