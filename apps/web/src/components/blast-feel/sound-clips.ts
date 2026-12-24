/**
 * Every sound on Blast: one cash drawer and its bells for trades and alerts, and drops in still water for moving
 * around. Where each clip sits in the file, as `[start, length]` in seconds.
 *
 * Generated with the file by `web_files.py`; docs/social/audio.md says where the masters are. The file starts
 * with one click at `SOUND_MARKER_S`, so the player can measure the silence a browser's MP3 decoder puts first.
 * When clips move the file gets a new name: an open page would cut the new file with its old table.
 */
export const SOUND_MARKER_S = 0.1;

export const SOUND_FILE = "/audio/blast-sounds.mp3";

export const SOUND_CLIPS = {
  buySmall: [0.2, 0.55], sellSmall: [0.8, 0.48], buy: [1.33, 1.5], sell: [2.88, 1.15],
  buyHuge: [4.08, 2.4], sellHuge: [6.53, 1.8], alert: [8.38, 0.6], error: [9.03, 0.42],
  open: [9.5, 0.2], close: [9.75, 0.2], page: [10, 0.2], tab0: [10.25, 0.1], tab1: [10.4, 0.1], tab2: [10.55, 0.1],
} as const;

/** The drops are stored this much louder than they play, because MP3 drops detail as quiet as they are. */
export const DROP_GAIN = 0.1;

export type SoundClip = keyof typeof SOUND_CLIPS;
