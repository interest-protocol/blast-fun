/**
 * The Blast sound set: where each clip sits in its file, as `[start, length]` in seconds.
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
    buyHuge: [4.08, 2.4], sellHuge: [6.53, 1.8], coin: [8.38, 0.32],
    alert: [8.75, 1.3297], error: [10.1297, 0.7007], graduate: [10.8805, 4.7534],
  } },
  /** Taps, pages, panels and switches. */
  taps: { url: "/audio/blast-taps.mp3", clips: {
    tap0: [0.2, 0.133], tap1: [0.383, 0.133], tap2: [0.566, 0.1373], tap3: [0.7533, 0.1331],
    nav: [0.9365, 0.5973], open: [1.5838, 0.5959], close: [2.2297, 0.6686], on: [2.9483, 0.53],
    off: [3.5283, 0.5845],
  } },
} as const;

export type SoundFile = keyof typeof SOUND_FILES;
export type TradeClip = keyof typeof SOUND_FILES.trades.clips;
export type TapClip = keyof typeof SOUND_FILES.taps.clips;
export type SoundClip = TradeClip | TapClip;
