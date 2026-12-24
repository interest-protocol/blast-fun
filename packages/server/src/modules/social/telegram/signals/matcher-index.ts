import { compareExact, exactDecimal, type Exact } from "@blast/core/lib/exact-amount.ts";
import type { MarketEvent } from "./types.ts";

export const minute = 60_000;
export const retention = 120 * minute;
type Point = { at: number; volume: bigint; price?: Exact; liquidity?: Exact };
type Buyer = { before: bigint; after: bigint };

export function decimal(value: string | undefined) {
  return typeof value === "string" && value.length <= 96 ? exactDecimal(value) : null;
}

function mist(value: string | undefined) {
  return value !== undefined && /^(?:0|[1-9]\d{0,19})$/.test(value) ? BigInt(value) : null;
}

function firstIndex(size: number, predicate: (index: number) => boolean) {
  let left = 0;
  let right = size;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    if (predicate(mid)) {
      right = mid;
    } else {
      left = mid + 1;
    }
  }
  return left;
}

// One sorted total per distinct buyer. Any minimum can be queried by rank,
// including rules first seen long after the market opened.
class Buyers {
  private totals = new Map<string, bigint>();
  private sorted: bigint[] = [];

  get size() {
    return this.sorted.length;
  }

  private rank(amount: bigint) {
    return firstIndex(this.size, (index) => this.sorted[index]! >= amount);
  }

  remove(wallet: string) {
    const prior = this.totals.get(wallet);
    if (prior === undefined) {
      return 0n;
    }
    this.totals.delete(wallet);
    this.sorted.splice(this.rank(prior), 1);
    return prior;
  }

  add(wallet: string, amount: bigint): Buyer {
    const before = this.remove(wallet);
    const after = before + amount;
    this.totals.set(wallet, after);
    this.sorted.splice(this.rank(after), 0, after);
    return { before, after };
  }

  count(minimum: bigint) {
    return this.size - this.rank(minimum);
  }
}

type Opening = { at: number; volume: bigint; buyers?: Buyers };
type Change = { baseline: Exact; before: Exact; after: Exact };
type Window = { price?: Change; liquidity?: Change; volume?: Change };

export class MarketIndex {
  private points: Point[] = [];
  private opening?: Opening;
  private since: number;
  private creator?: string;
  private last?: Point;
  private lastPrice?: Exact;

  constructor(since: number) {
    this.since = since;
  }

  get size() {
    return 1 + this.points.length + (this.opening?.buyers?.size ?? 0);
  }

  get lastAt() {
    return this.last?.at;
  }

  observe(event: MarketEvent) {
    const { at, kind, wallet } = event;
    const trade = kind === "buy" || kind === "sell";
    const amount = trade ? mist(event.mist) : null;
    const price = decimal(event.price);
    const liquidity = mist(event.liquidityMist);
    const previous = this.last;
    const priorPrice = this.lastPrice;
    if (price?.n) {
      this.lastPrice = price;
    }
    const updatesReserves = trade && (event.mist !== undefined || !!wallet);
    const current: Point = {
      at,
      volume: (previous?.volume ?? 0n) + (amount ?? 0n),
      price:
        !updatesReserves && event.price === undefined
          ? previous?.price
          : price?.n
            ? price
            : undefined,
      liquidity:
        !updatesReserves && event.liquidityMist === undefined
          ? previous?.liquidity
          : liquidity === null
            ? undefined
            : { n: liquidity, scale: 9 },
    };
    this.append(current);
    const buyer = this.recordOpening(event, amount);
    const windows = new Map<number, Window>();
    return {
      amount,
      price: price?.n ? price : null,
      priorPrice,
      creator: !!wallet && wallet === this.creator,
      buyer,
      opening: this.opening,
      current: () => this.last === current,
      window: (minutes: number) => {
        let value = windows.get(minutes);
        if (!value) {
          value = this.window(current, previous, minutes * minute);
          windows.set(minutes, value);
        }
        return value;
      },
    };
  }

  private recordOpening(event: MarketEvent, amount: bigint | null) {
    if (event.creator && !this.creator) {
      this.creator = event.creator;
      this.opening?.buyers?.remove(this.creator);
    }
    if (event.kind === "open" && !this.opening) {
      this.opening = { at: event.at, volume: 0n, buyers: new Buyers() };
    }
    if (this.opening && event.at - this.opening.at >= 60 * minute) {
      this.opening = undefined;
    }
    // A price-only observation is not a trade. A malformed supplied trade amount
    // invalidates both volume windows until they have fresh, complete coverage.
    if (amount === null) {
      if (
        (event.kind === "buy" || event.kind === "sell") &&
        (event.mist !== undefined || event.wallet)
      ) {
        this.since = event.at;
        this.opening = undefined;
      }
      return;
    }
    if (!this.opening) {
      return;
    }
    this.opening.volume += amount;
    if (event.kind !== "buy" || !amount) {
      return;
    }
    if (!event.wallet) {
      this.opening.buyers = undefined;
    } else if (event.wallet !== this.creator) {
      return this.opening.buyers?.add(event.wallet, amount);
    }
  }

  private end(at: number) {
    return firstIndex(this.points.length, (index) => this.points[index]!.at > at);
  }

  private append(point: Point) {
    if (this.last?.at === point.at) {
      this.points.pop();
    }
    this.last = point;
    this.points.push(point);
    // Retain one observation at or before the oldest boundary. Compact in batches.
    const expired = this.end(point.at - retention) - 1;
    if (expired > 0 && expired * 2 >= this.points.length) {
      this.points.splice(0, expired);
    }
  }

  private window(now: Point, before: Point | undefined, width: number): Window {
    const start = now.at - width;
    const prior = start - width;
    const middle = this.points[this.end(start) - 1];
    const change = (field: "price" | "liquidity") => {
      const baseline = middle?.[field];
      const old = before?.[field];
      const value = now[field];
      return baseline?.n && old && value && compareExact(old, value) !== 0
        ? { baseline, before: old, after: value }
        : undefined;
    };
    const price = change("price");
    const liquidity = change("liquidity");
    if (prior < this.since || !middle || !before || now.volume === before.volume) {
      return { price, liquidity };
    }
    // Adjacent (start, end] windows. Compare before and after the triggering
    // trade at the same chain time so expiry alone cannot fire an alert.
    const base = middle.volume - (this.points[this.end(prior) - 1]?.volume ?? 0n);
    return {
      price,
      liquidity,
      volume:
        base > 0n
          ? {
              baseline: { n: base, scale: 9 },
              before: { n: before.volume - middle.volume, scale: 9 },
              after: { n: now.volume - middle.volume, scale: 9 },
            }
          : undefined,
    };
  }
}

export type Observation = ReturnType<MarketIndex["observe"]>;
