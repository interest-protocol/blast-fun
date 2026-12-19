import type { DisplayPrice, DisplayPriceClock, DisplayPriceFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";

// Match the reader's lag limit. Both times are supplied by the relay.
const MAX_PRICE_LAG_MS = 30_000;

type Stamp = Pick<DisplayPriceFrame, "checkpoint" | "checkpoint_ms">;

/** Cache one answer per held coin, including confirmed absences so a late listener cannot revive a snapshot. */
export class StreamPrices {
  private readonly answers = new Map<string, DisplayPriceFrame>();
  private stamp: Stamp = { checkpoint: -1 };
  private frozen = false;

  replay(coin: string): DisplayPriceFrame | undefined {
    const answer = this.answers.get(coin);
    return answer && this.frozen ? { ...this.stamp, prices: [], removed: [coin] } : answer;
  }

  private expired(price: DisplayPrice): boolean {
    return price.fresh_until_ms !== undefined &&
      (this.stamp.checkpoint_ms === undefined || this.stamp.checkpoint_ms > price.fresh_until_ms);
  }

  /** A clock can advance without a price event. A freeze hides still-valid answers only until the reader catches up. */
  advance({ checkpoint, checkpoint_ms, sent_ms }: DisplayPriceClock): DisplayPriceFrame | undefined {
    if (checkpoint < this.stamp.checkpoint) return;
    this.stamp = { checkpoint, checkpoint_ms };
    const wasFrozen = this.frozen;
    this.frozen = sent_ms - checkpoint_ms > MAX_PRICE_LAG_MS;
    const prices: DisplayPrice[] = [];
    const removed: string[] = [];
    for (const [coin, answer] of this.answers) {
      const price = answer.prices[0];
      if (!price) continue;
      const expired = this.expired(price);
      if (expired) this.answers.set(coin, { ...this.stamp, prices: [], removed: [coin] });
      if (!wasFrozen && (expired || this.frozen)) removed.push(coin);
      if (wasFrozen && !this.frozen && !expired) prices.push(price);
    }
    if (prices.length || removed.length) return { ...this.stamp, prices, ...(removed.length && { removed }) };
  }

  receive(frame: DisplayPriceFrame, held: ReadonlySet<string>): DisplayPriceFrame | undefined {
    if (frame.checkpoint < this.stamp.checkpoint) return;
    const { checkpoint, checkpoint_ms } = frame;
    this.stamp = { checkpoint, ...(checkpoint_ms !== undefined && { checkpoint_ms }) };
    const removed = new Set(frame.removed?.filter(coin => held.has(coin)));
    const prices: DisplayPrice[] = [];
    for (const price of frame.prices) {
      const coin = price.coin_type;
      if (!held.has(coin) || removed.has(coin)) continue;
      if (this.expired(price)) removed.add(coin);
      else {
        this.answers.set(coin, { ...this.stamp, prices: [price] });
        prices.push(price);
      }
    }
    this.clearMissing(removed);
    if (this.frozen) prices.forEach(price => removed.add(price.coin_type));
    if (prices.length || removed.size) return {
      ...this.stamp, prices: this.frozen ? [] : prices, ...(removed.size && { removed: [...removed] }),
    };
  }

  // Other held coins may have crossed a deadline at the checkpoint of this update.
  private clearMissing(removed: Set<string>): void {
    for (const [coin, answer] of this.answers) {
      const price = answer.prices[0];
      if (price && this.expired(price)) removed.add(coin);
    }
    for (const coin of removed) this.answers.set(coin, { ...this.stamp, prices: [], removed: [coin] });
  }

  /** A dropped topic no longer gets heartbeat expiry, even if a screen still wants it. */
  release(held?: ReadonlySet<string>): DisplayPriceFrame | undefined {
    const removed: string[] = [];
    for (const [coin, answer] of this.answers) {
      if (held?.has(coin)) continue;
      this.answers.delete(coin);
      if (this.stamp.checkpoint_ms !== undefined && answer.prices.length) removed.push(coin);
    }
    if (removed.length) return { ...this.stamp, prices: [], removed };
  }
}
