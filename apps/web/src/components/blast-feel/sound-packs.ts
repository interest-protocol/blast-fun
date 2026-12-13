import { voicesFor, type FeelSignal, type FeelSignalKind, type FeelVoice } from "./feel-cues.ts";

export const PACKS = ["Classic", "Velvet", "Arcade", "Turbo", "Anime", "8-Bit"] as const;
export type Pack = typeof PACKS[number];

const GROUP = {
  buy: "buy", sell: "sell",
  "curve-buy": "market", "curve-big-buy": "market", "curve-sell": "market",
  tap: "click", toggle: "click", follow: "click",
  open: "move", close: "move", expand: "move", collapse: "move", navigate: "move",
  notification: "alerts", error: "alerts",
  tick: "rewards", fire: "rewards", land: "rewards", claim: "rewards", chord: "rewards",
} as const satisfies Record<FeelSignalKind, string>;
export type Channel = typeof GROUP[FeelSignalKind];
export type Mix = Readonly<{ pack: Pack; channels: Partial<Record<Channel, boolean>> }>;
export const DEFAULT_MIX: Mix = { pack: "Classic", channels: {} };

export function enabledInMix(mix: Mix, channel: Channel, touch: boolean) {
  return mix.channels[channel] ?? (!touch || channel === "buy" || channel === "sell" || channel === "market");
}

export function accepts(mix: Mix, signal: FeelSignal, touch: boolean) {
  return enabledInMix(mix, GROUP[signal.kind], touch);
}

/** Keep the short phone confirmation separate from the public market tick permission. */
export function performanceSignal(signal: FeelSignal, touch: boolean, pack: Pack): FeelSignal {
  if (pack === "Anime" || pack === "8-Bit") return signal;
  if (touch && signal.kind === "buy") return { kind: "curve-buy" };
  if (touch && signal.kind === "sell") return { kind: "curve-sell" };
  return signal;
}

function tone(hz: number, gain: number, durationMs: number, atMs = 0, glide = 1, wave: OscillatorType = "sine"): FeelVoice {
  return { hz, gain, durationMs, atMs, glide, wave };
}

/** A rounded mallet with a short, inharmonic strike and a warmer ringing body. */
function velvet(v: FeelVoice): FeelVoice[] {
  const hz = v.hz * 0.63;
  return [
    tone(hz, v.gain * 0.87, v.durationMs * 1.36, v.atMs, v.glide),
    tone(hz * 2.71, v.gain * 0.16, v.durationMs * 0.46, v.atMs, 0.98),
  ];
}

/** Short triangle steps with a quieter octave flick at the end. */
function arcade(v: FeelVoice): FeelVoice[] {
  const at = (v.atMs ?? 0) * 0.79;
  return [
    tone(v.hz, v.gain * 0.98, v.durationMs * 0.78, at, v.glide, "triangle"),
    tone(v.hz * 2, v.gain * 0.24, v.durationMs * 0.44, at + 27, v.glide, "triangle"),
  ];
}

/** A low pitch envelope under a bright attack, with a tighter gap between hits. */
function turbo(v: FeelVoice): FeelVoice[] {
  const at = (v.atMs ?? 0) * 0.68;
  return [
    tone(v.hz * 0.74, v.gain, v.durationMs, at, v.glide ?? 0.76, "triangle"),
    tone(v.hz * 0.4, v.gain * 0.61, v.durationMs * 1.14, at, v.glide ?? 0.48),
  ];
}

const instruments = { Velvet: velvet, Arcade: arcade, Turbo: turbo };
const taps = {
  Velvet: [tone(420, 0.105, 63, 0, 0.54), tone(1070, 0.033, 26)],
  Arcade: [tone(1175, 0.096, 42, 0, 1, "triangle"), tone(1568, 0.045, 31, 19)],
  Turbo: [tone(760, 0.14, 62, 0, 0.28, "triangle"), tone(212, 0.11, 77, 0, 0.41)],
};

/** Short transpositions of public-domain melodies. Sources and CC0 references in docs/social/audio.md. */
function melody(notes: readonly number[], beat: number, bell = false) {
  return notes.flatMap((hz, index) => {
    const end = index === notes.length - 1;
    const at = index * beat;
    const length = end ? 355 : beat * 1.8;
    if (bell) return [tone(hz, 0.145, length, at), tone(hz * 2.01, 0.042, length * 0.65, at)];
    return [tone(hz, 0.122, length, at, 1, "triangle"), tone(hz / 2, 0.043, length, at, 1, "square")];
  });
}

const anime = {
  // Ode to Joy, the two halves of the opening line.
  buy: melody([659, 659, 698, 784, 784], 106, true),
  sell: melody([784, 698, 659, 587, 523], 98, true),
  // Kenney click_001's low knock and high attack, then a short slide whistle.
  tap: [tone(450, 0.15, 47, 0, 0.61), tone(2694, 0.031, 19)],
  navigate: [tone(659, 0.098, 136, 0, 1.78), tone(1175, 0.052, 103, 44)],
  // Westminster school chime.
  notification: melody([659, 523, 587, 392], 155, true),
  claim: melody([659, 659, 698, 784, 784, 698, 659, 587], 105, true),
};

const eightBit = {
  // Coin pickup, descending score counter and the first run from Grieg's Mountain King.
  buy: melody([988, 1319], 68),
  sell: melody([784, 659, 523, 392], 55),
  // Partial frequencies from Kenney tick_002 and the pitch sweep of maximize_008.
  tap: [tone(800, 0.096, 36, 0, 1, "square"), tone(5600, 0.025, 18)],
  navigate: [tone(266, 0.076, 176, 0, 1.52, "square")],
  notification: melody([494, 554, 587, 659, 740, 587, 740], 82),
  claim: melody([523, 659, 784, 1047, 1319, 1568], 64),
};

export function packVoices(pack: Pack, signal: FeelSignal): readonly FeelVoice[] {
  const phrase = voicesFor(signal);
  if (pack === "Classic") return phrase;
  if (pack === "Anime" || pack === "8-Bit") {
    const cues: Partial<Record<FeelSignalKind, FeelVoice[]>> = pack === "Anime" ? anime : eightBit;
    return cues[signal.kind] ?? phrase.flatMap(pack === "Anime" ? velvet : arcade);
  }
  if (signal.kind === "tap") return taps[pack];
  if (pack === "Arcade" && signal.kind === "buy") {
    return [tone(523, 0.18, 96, 0, 1, "triangle"), tone(659, 0.16, 110, 50, 1, "triangle"), tone(988, 0.15, 145, 96, 1, "triangle")];
  }
  if (pack === "Turbo" && signal.kind === "sell") {
    return [tone(587, 0.19, 110, 0, 0.78, "triangle"), tone(392, 0.19, 175, 51, 0.56), tone(196, 0.13, 184, 51, 0.45)];
  }
  return phrase.flatMap(instruments[pack]);
}
