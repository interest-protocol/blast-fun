import { voicesFor, type FeelSignal, type FeelSignalKind, type FeelVoice } from "./feel-cues.ts";

export const PACKS = ["Classic", "Velvet", "Arcade", "Turbo"] as const;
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
export function performanceSignal(signal: FeelSignal, touch: boolean): FeelSignal {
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

export function packVoices(pack: Pack, signal: FeelSignal): readonly FeelVoice[] {
  const phrase = voicesFor(signal);
  if (pack === "Classic") return phrase;
  if (signal.kind === "tap") return taps[pack];
  if (pack === "Arcade" && signal.kind === "buy") {
    return [tone(523, 0.18, 96, 0, 1, "triangle"), tone(659, 0.16, 110, 50, 1, "triangle"), tone(988, 0.15, 145, 96, 1, "triangle")];
  }
  if (pack === "Turbo" && signal.kind === "sell") {
    return [tone(587, 0.19, 110, 0, 0.78, "triangle"), tone(392, 0.19, 175, 51, 0.56), tone(196, 0.13, 184, 51, 0.45)];
  }
  return phrase.flatMap(instruments[pack]);
}
