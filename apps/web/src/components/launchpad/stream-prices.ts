import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
import type { DisplayPrice, DisplayPriceClock, DisplayPriceFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";

/**
 * `removed`: the server says the coin has no price. `lapsed`: the tab went too long without live data, so
 * the last price may be old, and a read made later stands in for it. `carried`: a lost socket's answer, told to a new listener.
 */
export type StreamPriceFrame = DisplayPriceFrame & Readonly<{ lapsed?: readonly string[]; carried?: true }>;

// Match the reader's lag limit. Both times are supplied by the relay.
export const MAX_PRICE_LAG_MS = 30_000;
/**
 * A tab shown again keeps its prices at least this long while the socket returns, unless they are older than the
 * app's price limit. One still inside its own 30 seconds keeps those.
 */
export const RETURN_MS = 5_000;

type Stamp = Pick<DisplayPriceFrame, "checkpoint" | "checkpoint_ms">;
/** What the screens were last told of a coin, and the checkpoint the server said it at. */
type Answer = { frame: DisplayPriceFrame; at: number };
/** `answered`: this socket has answered for the coin too, from before the checkpoint of the answer it carries. */
type Carried = Answer & { provenAt: number; until: number; answered?: true };

/**
 * Cache one answer per held coin, including confirmed absences so a late listener cannot revive a snapshot.
 * A lost socket's answers are carried: they stand, each to its limit, until the next socket answers. That
 * socket's server can be a little behind the last one: an older answer waits for the server to catch up, and
 * its frames carry the newest stamp told so far, as a screen ignores one older than its last.
 */
export class StreamPrices {
  private readonly answers = new Map<string, Answer>();
  private readonly carried = new Map<string, Carried>();
  /** This socket's newest checkpoint. */
  private stamp: Stamp = { checkpoint: -1 };
  /** The newest checkpoint of any socket. */
  private told: Stamp = { checkpoint: -1 };
  private frozen = false;
  /** The tab's clock at the moment the newest checkpoint was current. */
  private provenAt?: number;

  replay(coin: string): StreamPriceFrame | undefined {
    const answer = this.answers.get(coin);
    if (!answer) {
      const frame = this.carried.get(coin)?.frame;
      return frame && { ...frame, carried: true };
    }
    return this.frozen ? { ...this.told, prices: [], removed: [coin] } : answer.frame;
  }

  /** Whether this socket itself gave the coin a usable price. */
  confirmed(coin: string): boolean {
    return !this.frozen && !!this.answers.get(coin)?.frame.prices.length;
  }

  private reach(stamp: Stamp): void {
    this.stamp = stamp;
    if (stamp.checkpoint >= this.told.checkpoint) this.told = stamp;
  }

  private remove(coin: string): void {
    this.answers.set(coin, { frame: { ...this.told, prices: [], removed: [coin] }, at: this.stamp.checkpoint });
    this.carried.delete(coin);
  }

  /** The coin's carried answer comes from a later checkpoint than this socket has reached. */
  private ahead(coin: string): boolean {
    const known = this.carried.get(coin);
    if (!known || known.at <= this.stamp.checkpoint) return false;
    known.answered = true;
    return true;
  }

  /** This socket reached the checkpoint of answers it was behind: without newer ones, they are its own. */
  private catchUp(): ReadonlySet<string> {
    const own = new Set<string>();
    if (this.frozen) return own;
    for (const [coin, { frame, at, answered }] of this.carried) {
      if (!answered || at > this.stamp.checkpoint) continue;
      this.answers.set(coin, { frame, at });
      this.carried.delete(coin);
      own.add(coin);
    }
    return own;
  }

  private expired(price: DisplayPrice): boolean {
    return price.fresh_until_ms !== undefined &&
      (this.stamp.checkpoint_ms === undefined || this.stamp.checkpoint_ms > price.fresh_until_ms);
  }

  /** A clock can advance without a price event. A freeze hides still-valid answers only until the reader catches up. */
  advance({ checkpoint, checkpoint_ms, sent_ms }: DisplayPriceClock, now: number): DisplayPriceFrame | undefined {
    if (checkpoint < this.stamp.checkpoint) return;
    this.reach({ checkpoint, checkpoint_ms });
    this.provenAt = now - Math.max(0, sent_ms - checkpoint_ms);
    const wasFrozen = this.frozen;
    this.frozen = sent_ms - checkpoint_ms > MAX_PRICE_LAG_MS;
    const caughtUp = this.catchUp();
    const prices: DisplayPrice[] = [];
    const removed: string[] = [];
    for (const [coin, { frame }] of this.answers) {
      const price = frame.prices[0];
      if (!price) continue;
      const expired = this.expired(price);
      if (expired) this.remove(coin);
      if (!wasFrozen && (expired || this.frozen)) removed.push(coin);
      if ((wasFrozen || caughtUp.has(coin)) && !this.frozen && !expired) prices.push(price);
    }
    if (prices.length || removed.length) return { ...this.told, prices, ...(removed.length && { removed }) };
  }

  receive(frame: DisplayPriceFrame, held: ReadonlySet<string>, now: number): DisplayPriceFrame | undefined {
    if (frame.checkpoint < this.stamp.checkpoint) return;
    this.provenAt ??= now;
    const { checkpoint, checkpoint_ms } = frame;
    this.reach({ checkpoint, ...(checkpoint_ms !== undefined && { checkpoint_ms }) });
    const removed = new Set(frame.removed?.filter(coin => held.has(coin) && !this.ahead(coin)));
    const prices: DisplayPrice[] = [];
    for (const price of frame.prices) {
      const coin = price.coin_type;
      if (!held.has(coin) || removed.has(coin) || this.ahead(coin)) continue;
      if (this.expired(price)) removed.add(coin);
      else {
        this.answers.set(coin, { frame: { ...this.told, prices: [price] }, at: checkpoint });
        this.carried.delete(coin);
        prices.push(price);
      }
    }
    this.clearMissing(removed);
    if (this.frozen) prices.forEach(price => removed.add(price.coin_type));
    if (prices.length || removed.size) return {
      ...this.told, prices: this.frozen ? [] : prices, ...(removed.size && { removed: [...removed] }),
    };
  }

  // Other held coins may have crossed a deadline at the checkpoint of this update.
  private clearMissing(removed: Set<string>): void {
    for (const [coin, { frame }] of this.answers) {
      const price = frame.prices[0];
      if (price && this.expired(price)) removed.add(coin);
    }
    for (const coin of removed) this.remove(coin);
  }

  /**
   * The socket, or its topics outside `held`, ended. Keep those answers until their data is `MAX_PRICE_LAG_MS`
   * old or past its own deadline. A relay without checkpoint times names no limit, so its screens keep their own.
   */
  carry(now: number, held?: ReadonlySet<string>): void {
    const { stamp, provenAt = now } = this;
    for (const [coin, answer] of this.answers) {
      if (held?.has(coin)) continue;
      this.answers.delete(coin);
      if (stamp.checkpoint_ms === undefined) continue;
      const left = Math.min(MAX_PRICE_LAG_MS, (answer.frame.prices[0]?.fresh_until_ms ?? Infinity) - stamp.checkpoint_ms);
      this.carried.set(coin, { ...answer, provenAt, until: provenAt + left });
    }
    if (held) return;
    for (const carried of this.carried.values()) delete carried.answered;
    this.stamp = { checkpoint: -1 };
    this.frozen = false;
    this.provenAt = undefined;
  }

  /** The tab is shown again: nobody read a price while it was hidden, so give the socket a moment to confirm each one. */
  shown(now: number): void {
    for (const price of this.carried.values()) {
      if (now - price.provenAt <= PORTFOLIO_PRICE_MAX_AGE_MS) price.until = Math.max(price.until, now + RETURN_MS);
    }
  }

  /** Forgets the carried prices past their limit, one frame each. */
  lapse(now: number): StreamPriceFrame[] {
    const frames: StreamPriceFrame[] = [];
    for (const [coin, { until }] of this.carried) {
      if (until > now) continue;
      this.carried.delete(coin);
      frames.push({ ...this.told, prices: [], lapsed: [coin] });
    }
    return frames;
  }

  /** When the next carried price reaches its limit; `Infinity` with none. */
  nextLapse(): number {
    return Math.min(Infinity, ...[...this.carried.values()].map(({ until }) => until));
  }
}
