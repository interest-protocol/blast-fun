import { SOUND_FILES, SOUND_MARKER_S, type SoundClip, type SoundFile } from "./sound-clips.ts";

/** Plays clips out of the two sound files. Nothing is downloaded and no audio context exists before `wake`. */

export type PlayOptions = Readonly<{
  /** When to start, on the player's own clock; now when absent. */
  at?: number;
  gain?: number;
  /** How fast it plays: 2 is an octave up. */
  rate?: number;
}>;

/** One clip on its way out. `stop` cuts it short, or drops it when it has not started. */
export type Playing = Readonly<{ stop: () => void }>;

export type SoundPlayerDependencies = Readonly<{
  /** The browser's audio context, or null where there is none. */
  context: () => AudioContext | null;
  load: (url: string) => Promise<ArrayBuffer>;
  onState?: () => void;
}>;

type Bank = Readonly<{ buffer: AudioBuffer; skew: number }>;

/** Set by ear on the listening board: 70 is the level the set was mixed at. */
const outputGain = (volume: number) => (volume / 70) ** 2 * 1.25;
const CUT_S = 0.02;

const fileOf = (clip: SoundClip): SoundFile => (clip in SOUND_FILES.trades.clips ? "trades" : "taps");

/** How late the file's click came out of the decoder: 0 in Chrome, about 25 ms in Safari. */
export function decoderSkew(samples: Float32Array, sampleRate: number): number {
  const lead = samples.subarray(0, Math.floor(2 * SOUND_MARKER_S * sampleRate));
  let peak = 0;
  for (const sample of lead) peak = Math.max(peak, Math.abs(sample));
  const click = peak > 0 ? lead.findIndex((sample) => Math.abs(sample) >= peak / 2) : -1;
  return click < 0 ? 0 : click / sampleRate - SOUND_MARKER_S;
}

export class SoundPlayer {
  readonly #deps: SoundPlayerDependencies;
  readonly #banks = new Map<SoundFile, Bank>();
  readonly #loading = new Map<SoundFile, Promise<void>>();
  readonly #playing = new Map<Playing, SoundFile>();
  #context: AudioContext | null = null;
  #output: GainNode | null = null;
  #volume = 70;
  readonly #failed = new Set<SoundFile>();
  #disposed = false;

  constructor(deps: SoundPlayerDependencies) {
    this.#deps = deps;
  }

  /** Sound can come out now. False before a press, and while a phone call or another app holds the speaker. */
  get running(): boolean {
    return this.#context?.state === "running";
  }

  get loaded(): readonly SoundFile[] {
    return [...this.#banks.keys()];
  }

  /** The files that did not load. The next press tries them again. */
  get failed(): readonly SoundFile[] {
    return [...this.#failed];
  }

  get now(): number {
    return this.#context?.currentTime ?? 0;
  }

  setVolume(volume: number): void {
    this.#volume = volume;
    if (this.#output) this.#output.gain.value = outputGain(volume);
  }

  /** Called inside a press: opens or resumes the audio context, and starts the downloads that are missing. */
  wake(files: readonly SoundFile[]): Promise<void> {
    const context = this.#open();
    if (!context) return Promise.resolve();
    // Read before any await: Safari only honours a resume made inside the press.
    const resumed = context.state === "running" ? undefined : context.resume().catch(() => undefined);
    return Promise.all([resumed, ...files.map((file) => this.#load(context, file))]).then(() => undefined);
  }

  play(clip: SoundClip, { at = 0, gain = 1, rate = 1 }: PlayOptions = {}): Playing | null {
    const file = fileOf(clip);
    const bank = this.#banks.get(file);
    const context = this.#context;
    if (!bank || !context || !this.#output || context.state !== "running") return null;
    const [start, length] = (SOUND_FILES[file].clips as Record<string, readonly [number, number]>)[clip]!;
    const source = context.createBufferSource();
    const level = context.createGain();
    source.buffer = bank.buffer;
    source.playbackRate.value = rate;
    level.gain.value = gain;
    source.connect(level);
    level.connect(this.#output);
    const playing: Playing = {
      stop: () => {
        if (!this.#playing.delete(playing)) return;
        // Not started yet, or held back with the context: it must never come out.
        if (at > context.currentTime || context.state !== "running") return source.stop();
        level.gain.setTargetAtTime(0, context.currentTime, CUT_S / 4);
        source.stop(context.currentTime + CUT_S);
      },
    };
    source.onended = () => {
      this.#playing.delete(playing);
      level.disconnect();
    };
    this.#playing.set(playing, file);
    source.start(at, Math.max(0, start + bank.skew), length);
    return playing;
  }

  /** Cuts what plays, or only what comes out of `file`. */
  stop(file?: SoundFile): void {
    for (const [playing, from] of [...this.#playing]) if (!file || from === file) playing.stop();
  }

  /** Lets the speaker go while nothing may sound. The next `wake` takes it back. */
  rest(): void {
    void this.#context?.suspend().catch(() => undefined);
  }

  dispose(): void {
    this.#disposed = true;
    this.stop();
    const context = this.#context;
    this.#context = null;
    this.#output = null;
    this.#banks.clear();
    void context?.close().catch(() => undefined);
  }

  #open(): AudioContext | null {
    if (this.#context || this.#disposed) return this.#context;
    const context = this.#deps.context();
    if (!context) return null;
    const output = context.createGain();
    // Two loud hits at once stay under full scale instead of crackling.
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -1.5;
    limiter.knee.value = 1;
    limiter.ratio.value = 14;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    output.gain.value = outputGain(this.#volume);
    output.connect(limiter);
    limiter.connect(context.destination);
    context.onstatechange = () => {
      // A phone call or another app took the speaker: what was playing does not carry on afterwards.
      if (context.state !== "running") this.stop();
      this.#deps.onState?.();
    };
    this.#context = context;
    this.#output = output;
    return context;
  }

  #load(context: AudioContext, file: SoundFile): Promise<void> {
    if (this.#banks.has(file)) return Promise.resolve();
    const loading = this.#loading.get(file) ?? this.#deps.load(SOUND_FILES[file].url)
      .then((bytes) => context.decodeAudioData(bytes))
      .then((buffer) => {
        if (this.#disposed) return;
        this.#failed.delete(file);
        this.#banks.set(file, { buffer, skew: decoderSkew(buffer.getChannelData(0), buffer.sampleRate) });
      }, () => {
        this.#failed.add(file);
      })
      .finally(() => {
        this.#loading.delete(file);
        this.#deps.onState?.();
      });
    this.#loading.set(file, loading);
    return loading;
  }
}

/** The browser's context. `ambient` lets an iPhone's silent switch mute it, and leaves the reader's own music playing. */
export function browserAudioContext(): AudioContext | null {
  if (typeof window.AudioContext !== "function") return null;
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  try {
    if (session) session.type = "ambient";
    return new AudioContext({ latencyHint: "interactive" });
  } catch {
    return null;
  }
}

export async function fetchSound(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url, { priority: "low" });
  if (!response.ok) throw new Error(`Sound file answered ${response.status}`);
  return response.arrayBuffer();
}
