/**
 * The Feel layer's voice: short, quiet tones generated in the browser, no audio
 * files (FEEL-LAYER.md §1).
 *
 * One `AudioContext`, created on the first enabled cue or explicit preview.
 * Previews use a separate gain so they can be interrupted without cutting off
 * a real confirmation. Every note is an oscillator plus a
 * gain with a 6 ms linear attack and an exponential decay, stopped 30 ms after
 * the decay so the tail is not clipped.
 *
 * The context factory is injected, so the synth is testable under `node --test`
 * with no Web Audio at all.
 */

import { FEEL_ATTACK_MS, FEEL_MASTER_GAIN, FEEL_RELEASE_TAIL_MS, type FeelSignal, type FeelVoice } from "./feel-cues.ts";
import { packVoices, type Pack } from "./sound-packs.ts";

/** The slice of Web Audio the synth uses. The real `AudioContext` satisfies it. */
export type FeelAudioParam = {
  value: number;
  setValueAtTime(value: number, startTime: number): unknown;
  linearRampToValueAtTime(value: number, endTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
};

export type FeelAudioNode = {
  connect(destination: FeelAudioNode): unknown;
  disconnect(): unknown;
};

export type FeelGainNode = FeelAudioNode & { gain: FeelAudioParam };

export type FeelOscillatorNode = FeelAudioNode & {
  type: OscillatorType;
  frequency: FeelAudioParam;
  start(when: number): unknown;
  stop(when: number): unknown;
  onended?: ((event: Event) => void) | null;
};

export type FeelAudioContext = {
  readonly currentTime: number;
  readonly state: string;
  readonly destination: FeelAudioNode;
  createGain(): FeelGainNode;
  createOscillator(): FeelOscillatorNode;
  resume(): unknown;
  close(): unknown;
};

/** Makes a context, or null where Web Audio is missing or refuses. */
export type FeelAudioContextFactory = () => FeelAudioContext | null;

/** The browser's factory; null on the server or where `AudioContext` is absent. */
export const browserAudioContext: FeelAudioContextFactory = () => {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext;
  if (typeof Ctor !== "function") return null;
  const session = (window.navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  try {
    if (session) session.type = "ambient";
  } catch {
    // A browser may expose the API but decline to change its session.
  }
  try {
    return new Ctor();
  } catch {
    return null;
  }
};

export class FeelSynth {
  readonly #factory: FeelAudioContextFactory;
  #context: FeelAudioContext | null = null;
  #master: FeelGainNode | null = null;
  #audition: { output: FeelGainNode; playing?: (active: boolean) => void } | null = null;
  #enabled: boolean;
  #disposed = false;

  constructor(factory: FeelAudioContextFactory, enabled = false) {
    this.#factory = factory;
    this.#enabled = enabled;
  }

  get enabled(): boolean {
    return this.#enabled;
  }

  /** Whether a context exists yet — the proof that nothing was created before a cue. */
  get started(): boolean {
    return this.#context !== null;
  }

  /**
   * Silence the current phrase and suppress new notes while muted.
   * Keep the context available for the next gesture.
   */
  setEnabled(enabled: boolean): void {
    this.#enabled = enabled;
    if (!enabled) this.stopPreview();
    if (this.#master) this.#master.gain.value = enabled ? FEEL_MASTER_GAIN : 0;
  }

  /** Reuse the same context on each gesture, including after an iOS interruption. */
  wake(preview = false): Promise<unknown> | undefined {
    if ((!this.#enabled && !preview) || this.#disposed) return;
    const context = this.#open();
    if (context && context.state !== "running") {
      try {
        return Promise.resolve(context.resume()).catch(() => undefined);
      } catch {
        // A later gesture can retry.
      }
    }
  }

  get running(): boolean {
    return this.#context?.state === "running";
  }

  /** Plays one signal. A no-op while sound is off, after `dispose`, or with no audio available. */
  play(signal: FeelSignal, pack: Pack = "Classic"): void {
    if (!this.#enabled || this.#disposed) return;
    const context = this.#open();
    if (!context || !this.#master) return;
    const start = context.currentTime;
    for (const voice of packVoices(pack, signal)) this.#note(context, this.#master, voice, start);
  }

  stopPreview(): void {
    const preview = this.#audition;
    this.#audition = null;
    preview?.output.disconnect();
    preview?.playing?.(false);
  }

  /** A direct Play press can audition a muted channel without unmuting live events. */
  audition(pack: Pack, signals: readonly FeelSignal[], playing?: (active: boolean) => void): void {
    this.stopPreview();
    if (this.#disposed || !signals.length) return;
    const waking = this.wake(true);
    const context = this.#context;
    if (!context || (!this.running && !waking)) return;
    const output = context.createGain();
    output.gain.value = FEEL_MASTER_GAIN;
    output.connect(context.destination);
    this.#audition = { output };
    const start = () => {
      if (this.#audition?.output !== output) return;
      if (!this.running) return this.stopPreview();
      const last = this.#phrase(context, output, pack, signals);
      if (!last) return this.stopPreview();
      last.onended = () => {
        if (this.#audition?.output === output) this.stopPreview();
      };
      this.#audition.playing = playing;
      playing?.(true);
    };
    if (waking) void waking.then(start);
    else start();
  }

  /** A long voice may outlast one that starts later. Follow the actual tail. */
  #phrase(context: FeelAudioContext, output: FeelGainNode, pack: Pack, signals: readonly FeelSignal[]) {
    let last: FeelOscillatorNode | undefined;
    let end = 0;
    let at = context.currentTime;
    for (const signal of signals) {
      let spacing = 360;
      for (const voice of packVoices(pack, signal)) {
        const oscillator = this.#note(context, output, voice, at);
        const length = (voice.atMs ?? 0) + voice.durationMs;
        spacing = Math.max(spacing, length);
        if (oscillator && at + length / 1000 > end) {
          last = oscillator;
          end = at + length / 1000;
        }
      }
      at += spacing / 1000;
    }
    return last;
  }

  /** Closes the context and drops every node. Safe to call twice. */
  dispose(): void {
    this.stopPreview();
    this.#disposed = true;
    this.#enabled = false;
    const master = this.#master;
    const context = this.#context;
    this.#master = null;
    this.#context = null;
    try {
      master?.disconnect();
    } catch {
      // A context already closed by the browser: nothing to disconnect.
    }
    try {
      context?.close();
    } catch {
      // Closing twice, or a context the browser already discarded.
    }
  }

  #open(): FeelAudioContext | null {
    if (this.#context) return this.#context;
    let context: FeelAudioContext | null = null;
    try {
      context = this.#factory();
    } catch {
      // No audio on this device, or a policy refusing it: the page stays quiet.
      return null;
    }
    if (!context) return null;
    try {
      const master = context.createGain();
      master.gain.value = this.#enabled ? FEEL_MASTER_GAIN : 0;
      master.connect(context.destination);
      this.#context = context;
      this.#master = master;
    } catch {
      try {
        context.close();
      } catch {
        // Nothing usable was built; drop it.
      }
      return null;
    }
    return this.#context;
  }

  #note(context: FeelAudioContext, master: FeelGainNode, voice: FeelVoice, phraseStart: number): FeelOscillatorNode | undefined {
    const at = phraseStart + (voice.atMs ?? 0) / 1000;
    const duration = voice.durationMs / 1000;
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = voice.wave;
      oscillator.frequency.setValueAtTime(voice.hz, at);
      if (voice.glide !== undefined) oscillator.frequency.exponentialRampToValueAtTime(voice.hz * voice.glide, at + duration);
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(voice.gain, at + FEEL_ATTACK_MS / 1000);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
      oscillator.connect(gain);
      gain.connect(master);
      oscillator.start(at);
      oscillator.stop(at + duration + FEEL_RELEASE_TAIL_MS / 1000);
      return oscillator;
    } catch {
      // Sound never breaks the action it followed.
    }
  }
}
