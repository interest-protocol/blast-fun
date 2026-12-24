/**
 * The rules for **when** the page's own cues may sound, as pure bookkeeping
 * over an injected clock:
 *
 *  1. **Nothing before the first gesture.** A browser refuses sound until then.
 *  2. **Nothing while the document is hidden.** Only the open coin's big trades
 *     sound in another tab, and `trade-sound.ts` decides those.
 *  3. **One money sound per event.** Two paths reporting the same result sound
 *     it once: by the transaction's digest where they name it (`id`), and
 *     within 300 ms where they do not.
 */

import type { FeelSignal, FeelSignalKind } from "./feel-cues.ts";

/** The same money sound twice inside this window is one event, sounded once. */
export const FEEL_MONEY_EVENT_MS = 300;

/** The sounds that follow money. */
const MONEY_KINDS: ReadonlySet<FeelSignalKind> = new Set<FeelSignalKind>(["buy", "sell", "land", "claim", "error"]);
/** Results remembered by id: far more than one page reports before the oldest can no longer repeat. */
const IDS_KEPT = 50;

export type FeelPlayOptions = Readonly<{
  /** What happened, such as a transaction's digest: it sounds once, however many times it is reported. */
  id?: string;
}>;

export type FeelRefusal = "no-gesture" | "hidden" | "money-event" | "repeat";

export class FeelGate {
  readonly #now: () => number;
  readonly #visible: () => boolean;
  #pressed = false;
  readonly #lastMoney = new Map<FeelSignalKind, number>();
  readonly #ids = new Set<string>();

  constructor(now: () => number, visible: () => boolean = () => true) {
    this.#now = now;
    this.#visible = visible;
  }

  /** A real gesture: a primary-button press or a key, seen in the capture phase before the page's own handler. */
  gesture(): void {
    this.#pressed = true;
  }

  /** The reader has pressed something, and is looking at the page. */
  get open(): boolean {
    return this.#pressed && this.#visible();
  }

  /** Whether a result with this id sounded already. */
  sounded(id: string): boolean {
    return this.#ids.has(id);
  }

  /** Why `signal` may not sound now, or null when it may. Does not record anything. */
  refusal(signal: FeelSignal, options: FeelPlayOptions = {}): FeelRefusal | null {
    if (!this.#pressed) return "no-gesture";
    if (!this.#visible()) return "hidden";
    if (options.id !== undefined && this.#ids.has(options.id)) return "repeat";
    if (options.id === undefined && MONEY_KINDS.has(signal.kind)) {
      const last = this.#lastMoney.get(signal.kind);
      if (last !== undefined && this.#now() - last < FEEL_MONEY_EVENT_MS) return "money-event";
    }
    return null;
  }

  /**
   * Asks to sound `signal`: true when it may, and then it counts against the
   * caps. A refused cue is simply dropped — it is never queued for later.
   */
  admit(signal: FeelSignal, options: FeelPlayOptions = {}): boolean {
    if (this.refusal(signal, options) !== null) return false;
    if (MONEY_KINDS.has(signal.kind)) this.#lastMoney.set(signal.kind, this.#now());
    if (options.id !== undefined) {
      this.#ids.add(options.id);
      if (this.#ids.size > IDS_KEPT) this.#ids.delete(this.#ids.values().next().value!);
    }
    return true;
  }
}

/** The browser's visibility, read at the moment of the cue. True where there is no document (a test). */
export function documentVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}
