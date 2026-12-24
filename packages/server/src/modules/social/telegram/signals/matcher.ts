import {
  compareExact,
  exactText,
  multiplyExact,
  unitsAt,
  type Exact,
} from "@blast/core/lib/exact-amount.ts";

import { decimal, MarketIndex, minute, retention, type Observation } from "./matcher-index.ts";
import type { Condition, MarketEvent } from "./types.ts";

type Match = { key: string; reason: string };
type Evaluate = (condition: Condition) => Match | null;

function sui(mist: bigint) {
  return exactText({ n: mist, scale: 9 }) + " SUI";
}

function crossed(before: Exact | undefined, after: Exact, target: Exact, up: boolean) {
  const sign = up ? 1 : -1;
  return (
    compareExact(after, target) * sign >= 0 && (!before || compareExact(before, target) * sign < 0)
  );
}

function trend(condition: Extract<Condition, { bps: number }>, state: Observation) {
  const { minutes, bps, kind } = condition;
  const up = kind === "rise" || kind === "volumeRise";
  if (!Number.isSafeInteger(bps) || bps <= 0 || (!up && bps > 10000)) {
    return null;
  }
  const window = state.window(minutes);
  const metric = {
    drop: "price",
    rise: "price",
    volumeRise: "volume",
    liquidityDrop: "liquidity",
  } as const;
  const name = metric[kind];
  const change = window[name];
  if (!change) {
    return null;
  }
  const { before, after, baseline } = change;
  const factor = { n: 10000n + BigInt(up ? bps : -bps), scale: 4 };
  if (!crossed(before, after, multiplyExact(baseline, factor), up)) {
    return null;
  }
  const label = { price: "Price", volume: "Volume", liquidity: "Liquidity" }[name];
  const horizon = minutes + "m" + (name === "volume" ? " vs prior window" : "");
  return label + " " + horizon + " · " + exactText(baseline) + " → " + exactText(after) + " SUI";
}

function tradeAmount(side: "buy" | "sell", amount: bigint) {
  return (side === "buy" ? "Buy " : "Sell ") + sui(amount);
}

function amountMatch(
  event: MarketEvent,
  condition: Extract<Condition, { minSui: string }>,
  state: Observation,
) {
  const { amount, opening, buyer } = state;
  const value = decimal(condition.minSui);
  if (!value || value.scale > 9 || !amount) {
    return null;
  }
  const min = unitsAt(value, 9, "floor");
  if (!("minutes" in condition)) {
    return event.kind === condition.kind && amount >= min
      ? tradeAmount(condition.kind, amount)
      : null;
  }
  if (!opening || event.at - opening.at >= condition.minutes * minute) {
    return null;
  }
  const horizon = " in the first " + condition.minutes + "m";
  if (condition.kind === "volume") {
    return opening.volume > min && opening.volume - amount <= min
      ? "Volume " + sui(opening.volume) + horizon
      : null;
  }
  const minimum = min || 1n;
  if (
    !buyer ||
    buyer.before >= minimum ||
    buyer.after < minimum ||
    opening.buyers?.count(minimum) !== condition.count
  ) {
    return null;
  }
  return (
    condition.count +
    (condition.count === 1 ? " buyer" : " distinct buyers") +
    (min ? " ≥ " + sui(min) + " each" : "") +
    horizon
  );
}

function level(
  condition: Extract<Condition, { price: string }>,
  price: Exact | null,
  prior?: Exact,
) {
  const target = decimal(condition.price);
  return target?.n && price?.n && crossed(prior, price, target, condition.kind === "above")
    ? "Price " + exactText(price) + " SUI per token"
    : null;
}

// A newly approved paper limit may already be in range. Storage enforces
// one initial tick per rule, independent of how long the price stays there.
export function evaluatePaperPrice(event: MarketEvent, condition: Condition): Match | null {
  if (!("price" in condition)) {
    return null;
  }
  const message = level(condition, decimal(event.price));
  return message
    ? {
        key: event.venue + ":" + event.launchId + ":" + condition.kind + ":" + event.id,
        reason: message,
      }
    : null;
}

function reason(event: MarketEvent, condition: Condition, state: Observation) {
  if (
    "minutes" in condition &&
    (!Number.isInteger(condition.minutes) || condition.minutes < 1 || condition.minutes > 60)
  ) {
    return null;
  }
  if ("minSui" in condition) {
    return amountMatch(event, condition, state);
  }
  if ("bps" in condition) {
    return trend(condition, state);
  }
  if ("price" in condition) {
    return level(condition, state.price, state.priorPrice);
  }
  return singleEvent(event, condition.kind, state);
}

function singleEvent(event: MarketEvent, kind: Condition["kind"], state: Observation) {
  const lifecycle = {
    created: "Launch created",
    open: "Trading opened",
    bonded: "Bonding target reached",
    migrated: "Migration confirmed",
  };
  if (event.kind !== "buy" && event.kind !== "sell") {
    return event.kind === kind ? lifecycle[event.kind] : null;
  }
  if (!state.amount) {
    return null;
  }
  if (kind === "everyTrade") {
    return tradeAmount(event.kind, state.amount);
  }
  const amount = sui(state.amount);
  const buy = event.kind === "buy";
  if (state.creator && kind === (buy ? "creatorBuy" : "creatorSell")) {
    return (buy ? "Creator bought for " : "Creator sold for ") + amount;
  }
  if (kind === "smartBuy" && buy && event.wallet && event.smart === true) {
    return "Curated wallet bought for " + amount;
  }
  return null;
}

// Feed every verified market event once, in chain order, even with no subscribers.
// Consume the evaluator before observing the next event for that market.
export function createMatcher() {
  const markets = new Map<string, MarketIndex>();
  let size = 0;
  let since: number | undefined;

  function reset(at: number) {
    markets.clear();
    since = at;
    size = 0;
  }

  function trim(at: number) {
    for (const [id, market] of markets) {
      const idle = market.lastAt! < at - retention;
      if (!idle && size <= 200_000 && markets.size <= 8192) {
        break;
      }
      size -= market.size;
      markets.delete(id);
      // A discarded market may reappear. Never infer zero volume for its lost history.
      if (!idle) {
        since = at;
      }
    }
  }

  function observe(event: MarketEvent): Evaluate {
    const id = event.venue + ":" + event.launchId;
    if (
      !Number.isSafeInteger(event.at) ||
      event.at < (since ?? 0) ||
      !event.id ||
      !event.launchId
    ) {
      return () => null;
    }
    since ??= event.at;
    trim(event.at);
    const market = markets.get(id) ?? new MarketIndex(since);
    if (market.lastAt !== undefined && event.at < market.lastAt) {
      return () => null;
    }
    if (markets.delete(id)) {
      size -= market.size;
    }
    const state = market.observe(event);
    markets.set(id, market);
    size += market.size;
    trim(event.at);
    return (condition) => {
      if (markets.get(id) !== market || !state.current()) {
        return null;
      }
      const message = reason(event, condition, state);
      if (!message) {
        return null;
      }
      // Opening counts may be corrected when the creator becomes known.
      // An opening rule can still enqueue only once per launch.
      const trigger =
        condition.kind === "buyers" || condition.kind === "volume" ? "opening" : event.id;
      return { key: id + ":" + condition.kind + ":" + trigger, reason: message };
    };
  }

  return { reset, observe };
}
