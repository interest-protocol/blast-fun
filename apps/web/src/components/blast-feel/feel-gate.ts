/**
 * The rules for **when** the page's own cues may sound, as pure bookkeeping
 * over an injected clock:
 *
 *  1. **Nothing before the first gesture.** A browser refuses sound until then.
 *  2. **Nothing while the document is hidden.** Only the open coin's big trades
 *     sound in another tab, and `trade-sound.ts` decides those.
 *  3. **A press is one voice per 60 ms**, so a finger dragged over a list
 *     cannot stack taps into noise.
 *  4. **One money sound per event.** Two paths reporting the same result sound
 *     it once: by the transaction's digest where they name it (`id`), and
 *     within 300 ms where they do not.
 *
 * And one rule a caller opts into: a **fresh** cue (`open`/`close` from a
 * sheet) sounds only within a second of a gesture, so a sheet that opens on
 * its own is silent.
 */

import type { FeelSignal, FeelSignalKind } from "./feel-cues.ts";

/** At most one press tap in this window. */
export const FEEL_TAP_MIN_GAP_MS = 60;
/** The same money sound twice inside this window is one event, sounded once. */
export const FEEL_MONEY_EVENT_MS = 300;
/** A fresh cue needs a gesture this recent. */
export const FEEL_FRESH_GESTURE_MS = 1000;

/** The sounds that follow money rather than a press. */
const MONEY_KINDS: ReadonlySet<FeelSignalKind> = new Set<FeelSignalKind>(["buy", "sell", "land", "claim", "error"]);
/** Sounds remembered by id: far more than one page plays before the oldest can no longer repeat. */
const IDS_KEPT = 200;

function keep(ids: Set<string>, id: string): void {
  ids.add(id);
  if (ids.size > IDS_KEPT) ids.delete(ids.values().next().value!);
}

export type FeelPlayOptions = Readonly<{
  /**
   * Only sound if a gesture happened within `FEEL_FRESH_GESTURE_MS`: for a cue
   * a component plays on its own state change (a sheet opening), which may or
   * may not be the reader's doing.
   */
  fresh?: boolean;
  /** What happened, such as a transaction's digest: it sounds once, however many times it is reported. */
  id?: string;
}>;

export type FeelRefusal = "no-gesture" | "hidden" | "tap-rate" | "money-event" | "stale" | "repeat";

export class FeelGate {
  readonly #now: () => number;
  readonly #visible: () => boolean;
  #lastGesture: number | null = null;
  #lastTap = Number.NEGATIVE_INFINITY;
  readonly #lastMoney = new Map<FeelSignalKind, number>();
  readonly #ids = new Set<string>();
  /** Transactions the open coin's market already played. */
  readonly #market = new Set<string>();

  constructor(now: () => number, visible: () => boolean = () => true) {
    this.#now = now;
    this.#visible = visible;
  }

  /** A real gesture: a primary-button press or a key, seen in the capture phase before the page's own handler. */
  gesture(): void {
    this.#lastGesture = this.#now();
  }

  /** Whether a result with this id sounded already. */
  sounded(id: string): boolean {
    return this.#ids.has(id);
  }

  /** The market played this transaction: the reader's order that a keeper filled is not heard again with its toast. */
  traded(digest: string): void {
    keep(this.#market, digest);
  }

  /** Why `signal` may not sound now, or null when it may. Does not record anything. */
  refusal(signal: FeelSignal, options: FeelPlayOptions = {}): FeelRefusal | null {
    if (this.#lastGesture === null) return "no-gesture";
    if (!this.#visible()) return "hidden";
    const now = this.#now();
    if (options.fresh === true && now - this.#lastGesture > FEEL_FRESH_GESTURE_MS) return "stale";
    if (options.id !== undefined && (this.#ids.has(options.id) || this.#market.has(options.id))) return "repeat";
    if (signal.kind === "tap" && now - this.#lastTap < FEEL_TAP_MIN_GAP_MS) return "tap-rate";
    if (options.id === undefined && MONEY_KINDS.has(signal.kind)) {
      const last = this.#lastMoney.get(signal.kind);
      if (last !== undefined && now - last < FEEL_MONEY_EVENT_MS) return "money-event";
    }
    return null;
  }

  /**
   * Asks to sound `signal`: true when it may, and then it counts against the
   * caps. A refused cue is simply dropped — it is never queued for later.
   */
  admit(signal: FeelSignal, options: FeelPlayOptions = {}): boolean {
    if (this.refusal(signal, options) !== null) return false;
    const now = this.#now();
    if (signal.kind === "tap") this.#lastTap = now;
    if (MONEY_KINDS.has(signal.kind)) this.#lastMoney.set(signal.kind, now);
    if (options.id !== undefined) keep(this.#ids, options.id);
    return true;
  }
}

/** The browser's visibility, read at the moment of the cue. True where there is no document (a test). */
export function documentVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}
