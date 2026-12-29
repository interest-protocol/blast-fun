import { WAD, type MarketOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { marginRatio } from "@blast/core/modules/perps/aftermath/calls.ts";
import {
  abs, BILLIONTH, ceilTo, costOf, floorTo, freeMargin, larger, leverageOf, liquidationPrice, markPrice, MILLIONTH, needAt, over, pricesFresh, profitAt, smaller, times, traded, type Holding, type Level,
} from "@blast/core/modules/perps/aftermath/numbers.ts";

/**
 * What an open, a close, a flip and a change of margin do, worked out before anything is built. Money in and out counts
 * USDC atoms, sizes and prices in the bytes count billionths, everything else 10^18ths. Nothing here reads the chain or a clock.
 */

const CENT = 10_000n;
const BPS = 10_000n;
export const LEAST_SLIPPAGE_BPS = 10;
export const MOST_SLIPPAGE_BPS = 500;
/** While a transaction can still land, the price may move this far against the person and the margin must still do. */
const DRIFT_BPS = 50n;

export type Direction = "long" | "short";
export type Now = Readonly<{
  market: MarketOnChain;
  /**
   * Best price first, from Aftermath's service. Only the expected price comes from it, never a number in the bytes. Null
   * when it doesn't answer: a close then shows the best price on chain, and everything else waits.
   */
  book: Readonly<{ bids: readonly Level[]; asks: readonly Level[] }> | null;
  /** What the account has here, or null when it never used this market. */
  holding: Holding | null;
  /** Blast's part of the size, in 10^18ths. */
  blastFee: bigint;
  nowMs: number;
}>;
export type Refusal = Readonly<{
  refused: "market_closed" | "market_full" | "price_stale" | "perps_leverage" | "too_small" | "no_liquidity" | "already_gone" | "other_direction_open" | "margin_too_low";
  /** The least dollars that work, or the most, in atoms. */
  least?: bigint; most?: bigint;
}>;
/** Fees of the size, in dollars. */
type Fees = Readonly<{ blast: bigint; venue: bigint }>;
type Fill = Readonly<{
  /** For the bytes. */
  size: bigint; worstPrice: bigint;
  /** What the size costs now, in dollars, and its average price. */
  cost: bigint; price: bigint; fees: Fees;
}>;
export type OpenPlan = Fill & Readonly<{ spend: bigint; leverage: number; after: Holding; liquidation: bigint | null }>;
export type ClosePlan = Fill & Readonly<{
  /** The most is what comes now, the least what comes at the worst price. The same number for a part. */
  returns: bigint; least: bigint;
  /** In USDC, after fees. */
  profit: bigint;
  after: Holding | null; liquidation: bigint | null;
  /** Margin that waiting orders keep in the market after a full close, in USDC atoms. */
  stays: bigint;
}>;
export type FlipPlan = Fill & Readonly<{ leverage: number; add: bigint; /** Margin that goes on, in USDC. */ stays: bigint; profit: bigint; opening: Fees; closing: Fees; after: Holding; liquidation: bigint | null }>;
export type MarginPlan = Readonly<{ atoms: bigint; after: Holding; liquidation: bigint | null }>;

const isRefusal = <Plan extends object>(plan: Plan | Refusal): plan is Refusal => "refused" in plan;
const buysFor = (direction: Direction, opens: boolean) => (direction === "long") === opens;
/** USDC as a position counts it, from atoms, and back. Rounded down, so never more than there is. */
const toWad = (atoms: bigint) => atoms * MILLIONTH;
export const toAtoms = (wad: bigint) => larger(0n, wad) / MILLIONTH;
export const directionOf = ({ base }: Holding): Direction => (base < 0n ? "short" : "long");

/** A price that the contract would refuse gives no numbers. */
export function unusable({ market }: Now, nowMs: number): Refusal | null {
  if (market.paused !== 0) return { refused: "market_closed" };
  return pricesFresh(market, nowMs) ? null : { refused: "price_stale" };
}

/** Without the order book nobody can say what an order would fill at. */
export const noBook = ({ book }: Now): Refusal | null => (book ? null : { refused: "price_stale" });

/** The worst price a trade may fill at, on the market's step and from the best offer on chain. */
function worstPriceOf(market: MarketOnChain, buys: boolean, slippageBps: number): bigint | null {
  const best = buys ? market.bestAsk : market.bestBid;
  if (best === null) return null;
  const slippage = BigInt(slippageBps);
  return buys ? floorTo((best * (BPS + slippage)) / BPS, market.tick) : ceilTo(ceilTo(best * (BPS - slippage), BPS) / BPS, market.tick);
}

function fill({ market, book, blastFee }: Now, buys: boolean, size: bigint, worstPrice: bigint): Fill | Refusal {
  const levels = book ? (buys ? book.asks : book.bids) : [{ price: buys ? market.bestAsk! : market.bestBid!, size }];
  const cost = costOf(levels, size, worstPrice, buys);
  if (cost === null) return { refused: "no_liquidity" };
  return { size, worstPrice, cost, price: (cost * BILLIONTH) / size, fees: { blast: times(cost, blastFee), venue: times(cost, market.takerFee) } };
}

const signed = (size: bigint, buys: boolean) => (buys ? size : -size) * BILLIONTH;
const trade = ({ size, cost, fees }: Fill, buys: boolean) => ({ base: signed(size, buys), quote: buys ? cost : -cost, fee: fees.blast + fees.venue });
/** The same trade at its worst price. */
const atWorst = (now: Now, { size, worstPrice }: Fill): Fill => {
  const cost = size * worstPrice;
  return { size, worstPrice, cost, price: worstPrice * BILLIONTH, fees: { blast: times(cost, now.blastFee), venue: times(cost, now.market.takerFee) } };
};

/** What the margin lacks when the price has moved against the holding, in dollars. Zero when it has enough. */
function lacking(holding: Holding, mark: bigint, money: bigint): bigint {
  const against = holding.base < 0n ? times(mark, WAD + (DRIFT_BPS * WAD) / BPS) : times(mark, WAD - (DRIFT_BPS * WAD) / BPS);
  return larger(0n, needAt(holding, larger(mark, against)) - times(holding.margin, money) - profitAt(holding, against));
}

export function roomInMarket({ openInterest, mostOpenInterest, openInterestThreshold, mostShareOfOpenInterest }: MarketOnChain, before: bigint, after: bigint): boolean {
  const total = openInterest + larger(0n, abs(after) - abs(before));
  return total <= mostOpenInterest && (total <= openInterestThreshold || abs(after) <= times(total, mostShareOfOpenInterest));
}

/** The largest size, in billionths, that a holding of `held` can still grow by. What the leverage or the order book allows is another matter. */
export function largestNew(market: MarketOnChain, held: bigint): bigint {
  const { openInterest, mostOpenInterest, openInterestThreshold, mostShareOfOpenInterest: share, lot } = market;
  const total = mostOpenInterest - openInterest;
  // Above the threshold one holding may only be a part of everything, which its own growth makes larger.
  const shared = share >= WAD ? total : over(times(openInterest, share) - abs(held) - 1n, WAD - share) - 1n;
  return floorTo(larger(0n, smaller(total, larger(openInterestThreshold - openInterest, shared))) / BILLIONTH, lot);
}

/** The same in dollars at today's order book, when it may fill at `slippageBps` from the best price. Null without the book. */
export function largestOpen({ market, book, holding }: Now, direction: Direction, slippageBps: number): bigint | null {
  const buys = buysFor(direction, true);
  const worstPrice = worstPriceOf(market, buys, slippageBps);
  if (!book || worstPrice === null) return null;
  const offered = (buys ? book.asks : book.bids).reduce((sum, { price, size }) => ((buys ? price <= worstPrice : price >= worstPrice) ? sum + size : sum), 0n);
  return costOf(buys ? book.asks : book.bids, floorTo(smaller(offered, largestNew(market, holding?.base ?? 0n)), market.lot), worstPrice, buys);
}

type Budget = Readonly<{ buys: boolean; /** For the new part. */ dollars: bigint; lacks: bigint; ratio: bigint; mark: bigint; worstPrice: bigint }>;

/** The largest size whose margin, fees and distance from the mark price fit in `dollars`. */
function largestFill(now: Now, { buys, dollars, lacks, ratio, mark, worstPrice }: Budget): Fill | Refusal {
  const { market } = now;
  /** Dollars of margin that one coin needs when it fills at `price`, in a market that moved up a little. */
  const each = (price: bigint) => {
    const high = (larger(mark, price) * (BPS + DRIFT_BPS)) / BPS;
    return times(high, ratio) + larger(0n, buys ? price - mark : mark - price) + times(high, market.takerFee + now.blastFee);
  };
  const sizeAt = (price: bigint) => floorTo(over(larger(0n, dollars), each(price)) / BILLIONTH, market.lot);
  const best = (buys ? market.bestAsk! : market.bestBid!) * BILLIONTH;
  const leastSize = ceilTo(over(market.leastOrderUsd, smaller(best, worstPrice * BILLIONTH)) / BILLIONTH + 1n, market.lot);
  const tooSmall = (): Refusal => ({ refused: "too_small", least: ceilTo(over(times(leastSize * BILLIONTH, each(best)) + lacks, market.money.price) / MILLIONTH + 1n, CENT) });

  const first = sizeAt(best);
  if (first < leastSize) return tooSmall();
  const tried = fill(now, buys, first, worstPrice);
  if (isRefusal(tried)) return tried;
  // A larger order goes deeper into the book. The smaller size costs no more for each coin than the first one did.
  const size = sizeAt(tried.price);
  if (size < leastSize) return tooSmall();
  return fill(now, buys, size, worstPrice);
}

/** The leverage of the position that grows, or the one asked for. Null when it can't be. */
function leverageFor(market: MarketOnChain, held: Holding | null, asked: number | null): number | null {
  const leverage = held ? leverageOf(held.ratio) : asked;
  if (leverage === null || !Number.isInteger(leverage) || leverage < 1 || leverage > leverageOf(market.initialRatio)) return null;
  return asked === null || asked === leverage ? leverage : null;
}

/** Opens a position, or adds to one with the same direction. `leverage` null keeps the position's. */
export function planOpen(now: Now, ask: Readonly<{ direction: Direction; spend: bigint; leverage: number | null; slippageBps: number }>): OpenPlan | Refusal {
  const { market, holding } = now;
  const stopped = unusable(now, now.nowMs) ?? noBook(now);
  if (stopped) return stopped;
  const held = holding && holding.base !== 0n ? holding : null;
  if (held && directionOf(held) !== ask.direction) return { refused: "other_direction_open" };
  const leverage = leverageFor(market, held, ask.leverage);
  if (leverage === null) return { refused: "perps_leverage" };

  const buys = buysFor(ask.direction, true);
  const worstPrice = worstPriceOf(market, buys, ask.slippageBps);
  if (worstPrice === null) return { refused: "no_liquidity" };
  const mark = markPrice(market, now.nowMs);
  const ratio = marginRatio(leverage);
  // What an earlier position left stays in the market. Its waiting orders go first, so they count for nothing here.
  const start: Holding = { margin: holding?.margin ?? 0n, base: held?.base ?? 0n, quote: held?.quote ?? 0n, ratio, bids: held?.bids ?? 0n, asks: held?.asks ?? 0n };
  const lacks = held ? lacking({ ...held, ratio }, mark, market.money.price) : 0n;
  const dollars = times(toWad(ask.spend), market.money.price) - lacks;

  const filled = largestFill(now, { buys, dollars, lacks, ratio, mark, worstPrice });
  if (isRefusal(filled)) return filled;
  const after = traded({ ...start, margin: start.margin + toWad(ask.spend) }, trade(filled, buys), market.money.price);
  if (!roomInMarket(market, start.base, after.base)) return { refused: "market_full" };
  return { ...filled, spend: ask.spend, leverage, after, liquidation: liquidationPrice(after, market) };
}

/** Closes a position or a part of it. A full close brings everything that is free in the account, a part one exact amount. */
export function planClose(now: Now, ask: Readonly<{ shareBps: number; slippageBps: number; /** USDC atoms in the account, outside of every market. */ free: bigint; /** Its waiting orders stay, and keep the margin that they need. */ ordersStay?: boolean }>): ClosePlan | Refusal {
  const { market, holding } = now;
  if (!holding || holding.base === 0n) return { refused: "already_gone" };
  const stopped = unusable(now, now.nowMs);
  if (stopped) return stopped;
  const buys = buysFor(directionOf(holding), false);
  const worstPrice = worstPriceOf(market, buys, ask.slippageBps);
  if (worstPrice === null) return { refused: "no_liquidity" };
  const whole = abs(holding.base) / BILLIONTH;
  const all = ask.shareBps === 10_000;
  const size = all ? whole : floorTo((whole * BigInt(ask.shareBps)) / BPS, market.lot);
  if (size === 0n) return { refused: "too_small" };
  const filled = fill(now, buys, size, worstPrice);
  if (isRefusal(filled)) return filled;
  const money = market.money.price;
  const expected = traded(holding, trade(filled, buys), money);
  const worst = traded(holding, trade(atWorst(now, filled), buys), money);
  const profit = expected.margin - holding.margin;
  const mark = markPrice(market, now.nowMs);
  if (all && ask.ordersStay) {
    // Without a position the orders need more margin the higher the price is.
    const [comes, leastComes] = [toAtoms(freeMargin(expected, mark, money)), toAtoms(freeMargin(worst, (mark * (BPS + DRIFT_BPS)) / BPS, money))];
    return { ...filled, returns: ask.free + comes, least: floorTo(ask.free + leastComes, CENT), profit, after: null, liquidation: null, stays: toAtoms(expected.margin) - comes };
  }
  if (all) {
    // Everything leaves the market here, its waiting orders with it.
    return { ...filled, returns: ask.free + toAtoms(expected.margin), least: floorTo(ask.free + toAtoms(worst.margin), CENT), profit, after: null, liquidation: null, stays: 0n };
  }
  // The part's margin and its result, but no more than the rest can miss after a move against it.
  const part = (holding.margin * size) / whole + worst.margin - holding.margin;
  const spare = freeMargin(worst, moved(worst, mark), money);
  const returns = floorTo(toAtoms(smaller(part, spare)), CENT);
  const after = { ...expected, margin: expected.margin - toWad(returns) };
  return { ...filled, returns, least: returns, profit, after, liquidation: liquidationPrice(after, market), stays: 0n };
}

/** The mark price after a move against the holding. For a long both ends count: a higher price asks for more margin. */
const moved = ({ base }: Holding, mark: bigint) => (mark * (base < 0n ? BPS + DRIFT_BPS : BPS - DRIFT_BPS)) / BPS;

/** Closes a position and opens one of the same size the other way. Its margin goes on, and `add` comes from the wallet when that is too little. */
export function planFlip(now: Now, ask: Readonly<{ leverage: number | null; slippageBps: number }>): FlipPlan | Refusal {
  const { market, holding } = now;
  if (!holding || holding.base === 0n) return { refused: "already_gone" };
  const stopped = unusable(now, now.nowMs) ?? noBook(now);
  if (stopped) return stopped;
  const leverage = ask.leverage ?? leverageOf(holding.ratio);
  if (!Number.isInteger(leverage) || leverage < 1 || leverage > leverageOf(market.initialRatio)) return { refused: "perps_leverage" };
  const buys = buysFor(directionOf(holding), false);
  const worstPrice = worstPriceOf(market, buys, ask.slippageBps);
  if (worstPrice === null) return { refused: "no_liquidity" };
  const size = abs(holding.base) / BILLIONTH;
  const closing = fill(now, buys, size, worstPrice);
  if (isRefusal(closing)) return closing;
  const both = fill(now, buys, size * 2n, worstPrice);
  if (isRefusal(both)) return both;
  const opening: Fill = { ...closing, cost: both.cost - closing.cost, fees: { blast: both.fees.blast - closing.fees.blast, venue: both.fees.venue - closing.fees.venue } };
  if (opening.cost < market.leastOrderUsd) return { refused: "too_small" };

  const money = market.money.price;
  const closed = traded({ ...holding, bids: 0n, asks: 0n }, trade(closing, buys), money);
  const opened = traded({ ...closed, ratio: marginRatio(leverage) }, trade(opening, buys), money);
  const lacks = lacking(opened, markPrice(market, now.nowMs), money);
  const add = lacks === 0n ? 0n : ceilTo(over(lacks, money) / MILLIONTH + 1n, CENT);
  const after = { ...opened, margin: opened.margin + toWad(add) };
  return {
    ...closing, price: (opening.cost * BILLIONTH) / size, cost: opening.cost, leverage, add, stays: closed.margin, profit: closed.margin - holding.margin,
    opening: opening.fees, closing: closing.fees, after, liquidation: liquidationPrice(after, market),
  };
}

/** The most margin that can leave, in USDC atoms and whole cents, when the price moves against the person first. */
export function removable({ market, holding, nowMs }: Now): bigint {
  if (!holding) return 0n;
  const mark = markPrice(market, nowMs);
  const money = market.money.price;
  return floorTo(toAtoms(smaller(freeMargin(holding, mark, money), freeMargin(holding, moved(holding, mark), money))), CENT);
}

/** Puts margin in (above zero) or takes it out (below zero). */
export function planMargin(now: Now, atoms: bigint): MarginPlan | Refusal {
  const { market, holding } = now;
  if (!holding || holding.base === 0n) return { refused: "already_gone" };
  const stopped = unusable(now, now.nowMs);
  if (stopped) return stopped;
  if (atoms < 0n && -atoms > removable(now)) return { refused: "margin_too_low", most: removable(now) };
  const after = { ...holding, margin: holding.margin + toWad(atoms) };
  return { atoms: abs(atoms), after, liquidation: liquidationPrice(after, market) };
}

/** Leaves a market that Aftermath closed for good, at its last prices. The contract takes no fee; one part in a hundred is kept as room, because nobody could try it yet. */
export function planSettled(holding: Holding, free: bigint, last: Readonly<{ price: bigint; money: bigint }>): Readonly<{ returns: bigint; least: bigint; profit: bigint }> {
  const profit = profitAt(holding, last.price);
  const returns = free + toAtoms(holding.margin + over(profit, last.money));
  return { returns, least: floorTo((returns * 99n) / 100n, CENT), profit };
}
