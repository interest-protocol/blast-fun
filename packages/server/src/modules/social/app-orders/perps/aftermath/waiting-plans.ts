import type { WaitingMode } from "./waiting-orders.ts";

/**
 * What a limit order, a cancel and a new leverage do, in whole numbers and before anything is built. Prices and sizes
 * count billionths, money counts USDC atoms. Nothing here reads the chain or a clock.
 */

/** A price times a size, in atoms. */
const ATOM = 10n ** 12n;
const MILLION = 1_000_000n;
const HUNDRED = 100n;
const CENT = 10_000n;
const DAY = 86_400;

/** The contract takes no order under a dollar, also not one that only reduces. */
const LEAST_ORDER = MILLION;
/** The contract stops at 80. Fewer keep "cancel all" of many markets in one signature. */
export const MOST_WAITING = 20;
export const EXPIRY_SECONDS: readonly number[] = [DAY, 7 * DAY, 30 * DAY];
/** In hundredths. The price moves while the person reads, and the contract asks for margin at the price of that moment. */
const ROOM = 1n;
/** How far past the market a limit may be, in hundredths: further is a typing mistake that would fill at once. */
const PAST_MARKET = 5n;
/** How many times above or below the market a limit may wait. */
const FAR = 10n;

const floor = (value: bigint, step: bigint) => value - (value % step);
const ceiling = (value: bigint, by: bigint) => (value + by - 1n) / by;
const size = (value: bigint) => (value < 0n ? -value : value);
const larger = (a: bigint, b: bigint) => (a > b ? a : b);
const smaller = (a: bigint, b: bigint) => (a < b ? a : b);
const withRoom = (atoms: bigint) => ceiling(atoms * (HUNDRED + ROOM), HUNDRED);

export type Direction = "long" | "short";
export type PlanMarket = Readonly<{
  tick: bigint; lot: bigint; mostLeverage: number;
  /** The price that the contract counts margin with. */
  mark: bigint;
  /** Best price first. */
  bids: readonly Level[]; asks: readonly Level[];
  /** Millionths of the size. `waited` is below zero when the venue pays; `blast` comes on top of both. */
  fees: Readonly<{ taken: bigint; waited: bigint; blast: bigint }>;
}>;
type Level = Readonly<{ price: bigint; size: bigint }>;
export type PlanOrder = Readonly<{
  number: bigint; side: "buy" | "sell"; reduceOnly: boolean; left: bigint; full: bigint;
  /** Atoms in the bytes that placed it. Null when the app didn't place it. */
  margin: bigint | null;
}>;
/** What the account has in one market. */
export type PlanHolding = Readonly<{
  /** Below zero for a short, 0 without a position. */
  base: bigint;
  /** All the margin in the market, rounded down. */
  margin: bigint;
  /** Profit or loss at `mark`, with the funding that isn't settled yet. */
  profit: bigint;
  leverage: number;
  /** Every order that waits, also an expired one. */
  orders: readonly PlanOrder[];
  /** Stops of a position that is open, or left by one that isn't. */
  tickets: readonly string[];
}>;

export type PlanRefusal = Readonly<{
  refused: "limit_fills_now" | "limit_too_far" | "other_direction_open" | "too_small" | "too_many_waiting" | "stop_is_set" | "expiry_wrong" | "perps_leverage" | "margin_too_low"
    | "position_open" | "already_gone";
  /** For `too_small`: the least money or size that works, in atoms. */
  least?: bigint;
  most?: number;
}>;
export type LimitTerms = Readonly<{ limit: bigint; mode: WaitingMode; expiresInSeconds: number }>;
/** Fees in atoms, below zero when the person gets money. */
type LimitPlan = Readonly<{ limit: bigint; size: bigint; value: bigint; fillsNow: bigint; feeIfTaken: bigint; feeIfWaited: bigint }>;

const sum = (orders: readonly PlanOrder[], side: PlanOrder["side"]) => orders.reduce((all, order) => (order.side === side ? all + order.left : all), 0n);

/** The margin that the contract asks for: the larger of what all buys or all sells would leave, at the market's price. */
export function marginNeed(base: bigint, orders: readonly PlanOrder[], mark: bigint, leverage: number): bigint {
  const most = larger(size(base + sum(orders, "buy")), size(base - sum(orders, "sell")));
  return ceiling(most * mark, ATOM * BigInt(leverage));
}

/** What counts as margin. A profit doesn't here: it is not money yet, and can be gone before the person signs. */
const counted = ({ margin, profit }: PlanHolding) => margin + smaller(profit, 0n);

/** On the market's step, in the person's favour. */
const onTick = (limit: bigint, tick: bigint, buys: boolean) => (buys ? floor(limit, tick) : ceiling(limit, tick) * tick);

function limitPlan(market: PlanMarket, buys: boolean, limit: bigint, mode: WaitingMode, amount: bigint): LimitPlan {
  const value = (amount * limit) / ATOM;
  const there = (buys ? market.asks : market.bids).reduce((all, level) => ((buys ? level.price <= limit : level.price >= limit) ? all + level.size : all), 0n);
  const fee = (part: bigint) => (value * (part + market.fees.blast)) / MILLION;
  return { limit, size: amount, value, fillsNow: mode === "post_only" ? 0n : smaller(amount, there), feeIfTaken: fee(market.fees.taken), feeIfWaited: fee(market.fees.waited) };
}

function wrongTerms(market: PlanMarket, buys: boolean, limit: bigint, { mode, expiresInSeconds }: LimitTerms): PlanRefusal | null {
  if (!EXPIRY_SECONDS.includes(expiresInSeconds)) return { refused: "expiry_wrong" };
  const past = buys ? limit * HUNDRED > market.mark * (HUNDRED + PAST_MARKET) : limit * HUNDRED < market.mark * (HUNDRED - PAST_MARKET);
  if (past || limit * FAR < market.mark || limit > market.mark * FAR) return { refused: "limit_too_far" };
  const best = (buys ? market.asks : market.bids)[0];
  if (mode === "post_only" && best && (buys ? limit >= best.price : limit <= best.price)) return { refused: "limit_fills_now" };
  return null;
}

export type LimitOpenPlan = LimitPlan & Readonly<{
  leverage: number; spend: bigint;
  /** All the margin in the market afterwards: the most that can be lost. */
  margin: bigint;
  /** What an earlier position left, and would act on the new one. */
  cancelTickets: readonly string[]; cancelOrders: readonly bigint[];
}>;

/** An order that opens a position or adds to one. `leverage` is null when the market already has one. */
export function planLimitOpen(market: PlanMarket, holding: PlanHolding | null, ask: LimitTerms & Readonly<{ direction: Direction; spend: bigint; leverage: number | null }>): LimitOpenPlan | PlanRefusal {
  const buys = ask.direction === "long";
  const orders = holding?.orders ?? [];
  const base = holding?.base ?? 0n;
  // Orders that only reduce have nothing to reduce without a position, but would act on the next one.
  const left = base === 0n ? orders.filter(({ reduceOnly }) => reduceOnly) : [];
  const stay = orders.filter((order) => !left.includes(order));
  const opening = stay.filter(({ reduceOnly }) => !reduceOnly);
  if (base !== 0n && base > 0n !== buys || opening.some(({ side }) => (side === "buy") !== buys)) return { refused: "other_direction_open" };
  if (base !== 0n && holding!.tickets.length > 0) return { refused: "stop_is_set" };
  if (stay.length >= MOST_WAITING) return { refused: "too_many_waiting", most: MOST_WAITING };

  // The leverage is the market's, so a new order can't have its own.
  const fixed = base !== 0n || opening.length > 0 ? holding!.leverage : null;
  const leverage = fixed ?? ask.leverage;
  if (leverage === null || !Number.isInteger(leverage) || leverage < 1 || leverage > market.mostLeverage || (fixed !== null && ask.leverage !== null && ask.leverage !== fixed)) return { refused: "perps_leverage" };
  const limit = onTick(ask.limit, market.tick, buys);
  const wrong = wrongTerms(market, buys, limit, ask);
  if (wrong) return wrong;

  // Money that the market already lacks is filled up first, or the contract would refuse the order.
  const lacks = holding ? larger(0n, marginNeed(base, stay, market.mark, leverage) - counted(holding)) : 0n;
  const price = larger(market.mark, limit);
  // One billionth of size costs `price * (1 / leverage + fee)`; both sides are times leverage and a million to stay whole.
  const cost = price * (MILLION + BigInt(leverage) * (market.fees.taken + market.fees.blast));
  const scale = BigInt(leverage) * MILLION * ATOM;
  const least = ceiling(LEAST_ORDER * ATOM, limit * market.lot) * market.lot;
  const amount = floor((larger(0n, ask.spend - lacks) * scale * (HUNDRED - ROOM)) / (cost * HUNDRED), market.lot);
  if (amount < least) return { refused: "too_small", least: ceiling(lacks + ceiling(least * cost * HUNDRED, scale * (HUNDRED - ROOM)), CENT) * CENT };
  return {
    ...limitPlan(market, buys, limit, ask.mode, amount), leverage, spend: ask.spend, margin: (holding?.margin ?? 0n) + ask.spend,
    cancelTickets: base === 0n ? holding?.tickets ?? [] : [], cancelOrders: left.map(({ number }) => number),
  };
}

/** An order that only makes the position smaller. */
export function planLimitClose(market: PlanMarket, holding: PlanHolding, ask: LimitTerms & Readonly<{ shareBps: number }>): LimitPlan | PlanRefusal {
  if (holding.base === 0n) return { refused: "already_gone" };
  const buys = holding.base < 0n;
  if (holding.orders.length >= MOST_WAITING) return { refused: "too_many_waiting", most: MOST_WAITING };
  const limit = onTick(ask.limit, market.tick, buys);
  const wrong = wrongTerms(market, buys, limit, ask);
  if (wrong) return wrong;
  const amount = floor((size(holding.base) * BigInt(ask.shareBps)) / 10_000n, market.lot);
  const least = ceiling(LEAST_ORDER * ATOM, limit * market.lot) * market.lot;
  if (amount < least) return { refused: "too_small", least: ceiling(least * limit, ATOM) };
  return limitPlan(market, buys, limit, ask.mode, amount);
}

export type RemovalPlan = Readonly<{ orders: readonly bigint[]; returns: bigint }>;

/** Cancels some orders of one market. What comes back is never more than they hold, nor what the rest needs. */
export function planRemoval(mark: bigint, holding: PlanHolding, numbers: readonly bigint[]): RemovalPlan | PlanRefusal {
  const chosen = holding.orders.filter(({ number }) => numbers.includes(number));
  if (numbers.length === 0 || new Set(numbers).size !== numbers.length || chosen.length !== numbers.length) return { refused: "already_gone" };
  const stay = holding.orders.filter((order) => !chosen.includes(order));
  if (holding.base === 0n && stay.length === 0) return { orders: numbers, returns: holding.margin };
  const need = marginNeed(holding.base, stay, mark, holding.leverage);
  const free = counted(holding) - (need === 0n ? 0n : withRoom(need));
  // An order from somewhere else holds what the market needs less without it.
  const eased = marginNeed(holding.base, holding.orders, mark, holding.leverage) - need;
  const own = chosen.reduce((all, { margin, left, full }) => all + (margin === null ? 0n : (margin * left) / full), 0n);
  const most = chosen.some(({ margin, reduceOnly }) => margin === null && !reduceOnly) ? larger(own, eased) : own;
  return { orders: numbers, returns: larger(0n, smaller(smaller(free, most), holding.margin)) };
}

/** Everything out of a market without a position, with every order that still waits there. */
export function planTakeBack(holding: PlanHolding): RemovalPlan | PlanRefusal {
  if (holding.base !== 0n) return { refused: "position_open" };
  const orders = holding.orders.map(({ number }) => number);
  return orders.length === 0 && holding.margin === 0n ? { refused: "already_gone" } : { orders, returns: holding.margin };
}

export type LeveragePlan = Readonly<{ leverage: number; spend: bigint; returns: bigint; mostReturns: bigint; margin: bigint }>;

/** The contract lets a lower leverage through without money, so what it needs is added here. */
export function planLeverage(market: Pick<PlanMarket, "mark" | "mostLeverage">, holding: PlanHolding, ask: Readonly<{ leverage: number; takeOut: bigint }>): LeveragePlan | PlanRefusal {
  if (holding.base === 0n) return { refused: "already_gone" };
  const { leverage, takeOut } = ask;
  if (!Number.isInteger(leverage) || leverage < 1 || leverage > market.mostLeverage) return { refused: "perps_leverage" };
  const spare = counted(holding) - withRoom(marginNeed(holding.base, holding.orders, market.mark, leverage));
  const mostReturns = leverage > holding.leverage ? floor(larger(0n, smaller(spare, holding.margin)), CENT) : 0n;
  if (takeOut > mostReturns) return { refused: "margin_too_low" };
  const spend = spare < 0n ? ceiling(-spare, CENT) * CENT : 0n;
  return { leverage, spend, returns: takeOut, mostReturns, margin: holding.margin + spend - takeOut };
}
