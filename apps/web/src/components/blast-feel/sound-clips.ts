/**
 * Every sound on Blast, all of it one cash drawer and its bells: where each clip sits in its file, as
 * `[start, length]` in seconds.
 *
 * Generated with the files by `web_files.py`; docs/social/audio.md says where the masters are. A file starts
 * with one click at `SOUND_MARKER_S`, so the player can measure the silence a browser's MP3 decoder puts first.
 * A file whose clips move gets a new name: an open page would cut the new file with its old table.
 */
export const SOUND_MARKER_S = 0.1;

export const SOUND_FILES = {
  /** Trades, results and alerts. */
  trades: { url: "/audio/blast-kaching.mp3", clips: {
    buySmall: [0.2, 0.55], sellSmall: [0.8, 0.48], buy: [1.33, 1.5], sell: [2.88, 1.15],
    buyHuge: [4.08, 2.4], sellHuge: [6.53, 1.8], alert: [8.38, 0.6], error: [9.03, 0.42],
  } },
  /** Taps, pages, panels and switches. */
  taps: { url: "/audio/blast-drawer.mp3", clips: {
    tap0: [0.2, 0.13], tap1: [0.38, 0.13], tap2: [0.56, 0.13], tap3: [0.74, 0.13],
    nav: [0.92, 0.16], open: [1.13, 0.2], close: [1.38, 0.26], on: [1.69, 0.15], off: [1.89, 0.16],
  } },
} as const;

export type SoundFile = keyof typeof SOUND_FILES;
export type TradeClip = keyof typeof SOUND_FILES.trades.clips;
export type TapClip = keyof typeof SOUND_FILES.taps.clips;
export type SoundClip = TradeClip | TapClip;
