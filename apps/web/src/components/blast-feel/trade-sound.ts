import type { TradeClip } from "./sound-clips.ts";
import type { Playing, PlayOptions } from "./sound-player.ts";

/**
 * Turns the open coin's trades into sound: a ka-ching for a buy, its reverse for a sell, as short or as rich
 * in coins as the trade is big, and one sound a second however many trades arrive.
 */

export type HeardTrade = Readonly<{
  coin: string;
  digest: string;
  /** The event on chain, however the stream names it: two sources of one trade share it. */
  event: string;
  side: "buy" | "sell";
  /** Null when the trade's size in dollars is not known: it sounds small. */
  usd: number | null;
}>;

type Size = 0 | 1 | 2 | 3;
/** Under a dollar no list or chart marks a trade either. */
export function tradeSize(usd: number | null): Size {
  if (usd === null) return 1;
  if (usd < 1) return 0;
  if (usd < 100) return 1;
  return usd < 1_000 ? 2 : 3;
}

/** The semitones a coin's call is made of: D major pentatonic, the key of every sound here. */
const NOTES = [0, 2, 4, 7, 9, 12, 14, 16] as const;
const CALL_RHYTHMS = [[0, 1, 2], [0, 1, 3], [0, 2, 3], [0, 0.5, 2], [0, 1.5, 2]] as const;
const CALL_STEP_S = 0.11;

/** The three notes that are always this coin's, drawn from its address, as playing speeds of the `coin` clip. Neighbours are two notes apart or more. */
export function coinCall(coin: string): Readonly<{ rates: readonly number[]; at: readonly number[] }> {
  let hash = 2_166_136_261;
  for (const char of coin) hash = Math.imul(hash ^ char.charCodeAt(0), 16_777_619) >>> 0;
  const pick = (count: number) => {
    hash = Math.imul(hash ^ (hash >>> 13), 1_540_483_477) >>> 0;
    return (hash >>> 8) % count;
  };
  const leap = (from: number) => {
    const far = [...NOTES.keys()].filter((note) => Math.abs(note - from) >= 2);
    return far[pick(far.length)]!;
  };
  const first = pick(NOTES.length);
  const second = leap(first);
  const third = leap(second);
  return { rates: [first, second, third].map((note) => 2 ** (NOTES[note]! / 12)), at: CALL_RHYTHMS[pick(CALL_RHYTHMS.length)]! };
}

/** Half a beat of Cozy Vinyl Groove. */
const HALF_BEAT_S = 60 / 136.105 / 2;
/** The recording drifts a little: where its beat stands, measured every 31 s from 15.5 s in. */
const BEAT_OFFSETS = [0.229, 0.311, 0.352, 0.344, 0.289, 0.223] as const;

/** The first half beat at or after `at`, with the track `music` seconds in at `now`. */
export function onBeat(at: number, now: number, music: number): number {
  const place = Math.max(0, Math.min(BEAT_OFFSETS.length - 1.001, (music - 15.5) / 31));
  const index = Math.floor(place);
  const offset = BEAT_OFFSETS[index]! + (BEAT_OFFSETS[index + 1]! - BEAT_OFFSETS[index]!) * (place - index);
  const beat = now - music + offset;
  return beat + Math.ceil((at - beat) / HALF_BEAT_S - 0.02) * HALF_BEAT_S;
}

/** Long enough for the rest of one checkpoint's trades to arrive, so the biggest of them is the one heard. */
const LEAD_S = 0.08;
/** From one hit until the next may sound. */
const QUIET_S = 1;
/** More than can sound at once: the longest clip is 2.4 s. */
const RECENT_KEPT = 16;
/** Transactions remembered as heard: far more than play before a filled order's toast. */
const PLAYED_KEPT = 200;

export type TradeVoice = Readonly<{
  now: number;
  play: (clip: TradeClip, options?: PlayOptions) => Playing | null;
}>;

const CLIPS = {
  buy: { 1: "buySmall", 2: "buy", 3: "buyHuge" },
  sell: { 1: "sellSmall", 2: "sell", 3: "sellHuge" },
} as const satisfies Record<HeardTrade["side"], Record<Exclude<Size, 0>, TradeClip>>;

const smallGain = (usd: number | null) => Math.min(1.15, 0.55 + ((usd ?? 25) / 75) * 0.6);

type Heard = Readonly<{ digest: string; size: Size; usd: number; away: boolean; startsAt: number; hit: Playing; call: readonly Playing[] }>;

export class TradeSounds {
  readonly #voice: TradeVoice;
  /** How far into the track the background music is, or null while it does not play. */
  readonly #music: () => number | null;
  #coin = "";
  #heard: Heard | null = null;
  /** The last sounds handed to the player: a huge buy rings on after the next one starts. */
  #recent: readonly Playing[] = [];
  readonly #played = new Set<string>();

  constructor(voice: TradeVoice, music: () => number | null) {
    this.#voice = voice;
    this.#music = music;
  }

  /** `away`: the page is behind another tab. Only trades of $100 or more sound, after the coin's own call. */
  hear(trade: HeardTrade, away: boolean): void {
    if (trade.coin !== this.#coin) {
      this.silence();
      this.#coin = trade.coin;
    }
    const size = tradeSize(trade.usd);
    if (size === 0 || (away && size === 1)) return;
    const { now } = this.#voice;
    const usd = trade.usd ?? 0;
    const heard = this.#heard && now < this.#heard.startsAt + QUIET_S ? this.#heard : null;
    // One sound per moment, and it is the biggest trade's: that one takes over from a smaller one.
    const pending = heard !== null && now < heard.startsAt;
    if (heard && size <= heard.size && !(pending && usd > heard.usd)) return;
    const { startsAt, call } = pending ? heard : this.#start(trade.coin, away && !heard?.away);
    const hit = this.#voice.play(CLIPS[trade.side][size], { at: startsAt, gain: size === 1 ? smallGain(trade.usd) : 1 });
    if (!hit) return;
    if (pending) this.#played.delete(heard.digest);
    this.#remember(trade.digest);
    heard?.hit.stop();
    this.#heard = { digest: trade.digest, size, usd, away, startsAt, hit, call };
    const ringing = this.#recent.filter((sound) => sound !== heard?.hit);
    this.#recent = [...ringing, ...(pending ? [] : call), hit].slice(-RECENT_KEPT);
  }

  /** Whether a trade of this transaction was heard: an order a keeper filled is not heard again with its toast. */
  played(digest: string): boolean {
    return this.#played.has(digest);
  }

  /** The trader's own toast says it now: a hit still to come is dropped, since a bigger trade could yet replace it. */
  giveWay(digest: string): void {
    if (this.#heard?.digest === digest) this.moved();
  }

  #remember(digest: string): void {
    this.#played.add(digest);
    if (this.#played.size > PLAYED_KEPT) this.#played.delete(this.#played.values().next().value!);
  }

  /** The reader left or came back: a sound still to come was timed for where they were. */
  moved(): void {
    if (this.#heard && this.#voice.now < this.#heard.startsAt) this.silence();
  }

  /** Drops what is playing or still to come. */
  silence(): void {
    if (this.#heard && this.#voice.now < this.#heard.startsAt) this.#played.delete(this.#heard.digest);
    for (const sound of this.#recent) sound.stop();
    this.#recent = [];
    this.#heard = null;
  }

  /** When a new sound's hit lands: after the coin's call, on the music's beat, or almost at once. */
  #start(coin: string, called: boolean): Pick<Heard, "startsAt" | "call"> {
    const { now } = this.#voice;
    const soon = now + LEAD_S;
    if (called) {
      const { rates, at } = coinCall(coin);
      const call = rates.map((rate, index) => this.#voice.play("coin", { at: soon + at[index]! * CALL_STEP_S, rate }));
      return { startsAt: soon + at[2]! * CALL_STEP_S + 0.24, call: call.filter((sound) => sound !== null) };
    }
    const music = this.#music();
    return { startsAt: music === null ? soon : onBeat(soon, now, music), call: [] };
  }
}
