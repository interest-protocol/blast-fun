/**
 * What the page can say with a sound, and the clip that says it. The open coin's market is not here:
 * `trade-sound.ts` turns its trades into sound.
 */

import type { SoundClip } from "./sound-clips.ts";

/** `buy`, `sell`, `land`, `claim` and `error` answer the reader's own transactions. */
export type FeelSignal = Readonly<{ kind: "buy" | "sell" | "land" | "claim" | "error" | "notification" | "graduation" }>;

export type FeelSignalKind = FeelSignal["kind"];

export const SIGNAL_CLIPS = {
  buy: "buy", land: "buy", claim: "buy", sell: "sell", error: "error", notification: "alert", graduation: "buyHuge",
} as const satisfies Record<FeelSignalKind, SoundClip>;
