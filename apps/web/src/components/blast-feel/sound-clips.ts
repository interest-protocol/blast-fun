/**
 * The Blast sound set: where each clip sits in its file, as `[start, length]` in seconds.
 *
 * Generated with the files by `web_files.py`; docs/social/audio.md says where the masters are. A file starts
 * with one click at `SOUND_MARKER_S`, so the player can measure the silence a browser's MP3 decoder puts first.
 */
export const SOUND_MARKER_S = 0.1;

export const SOUND_FILES = {
  /** Trades, results and alerts. */
  trades: { url: "/audio/blast-trades.mp3", clips: {
    buy0: [0.2, 0.6844], sell0: [0.9344, 0.615], buy1: [1.5995, 0.6307], sell1: [2.2801, 0.6014],
    buy2: [2.9315, 0.6288], sell2: [3.6102, 0.6538], buy3: [4.3141, 0.678], sell3: [5.0421, 0.6179],
    buy4: [5.7099, 0.6554], sell4: [6.4154, 0.6105], buy5: [7.0759, 0.6814], sell5: [7.8073, 0.6021],
    buy6: [8.4594, 0.5801], sell6: [9.0895, 0.6019], buy7: [9.7414, 0.5462], sell7: [10.3376, 0.6021],
    big0: [10.9897, 0.8986], big1: [11.9383, 0.8744], big2: [12.8627, 0.888], bigsell: [13.8007, 0.8969],
    whale: [14.7476, 2.5309], bought: [17.3285, 0.9098], sold: [18.2883, 1.0933], alert: [19.4316, 1.3297],
    error: [20.8113, 0.7007], graduate: [21.5621, 4.7534],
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
