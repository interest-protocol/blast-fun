import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { PoolTrade } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { numberDecimal, readableUsdWhole } from "#web/lib/market-format.ts";
import { poolPrices } from "../candle-data.ts";
import { chartNumber } from "../chart-price.ts";

export type Trade = Pick<PoolTrade, "kind" | "price" | "cursor" | "side" | "quoteAmount" | "memeAmount" | "coinSwapAlternate"> & Partial<Pick<PoolTrade, "timestampMs" | "trader">>;
export const LEVEL_WINDOW = 100;
type Side = "buy" | "sell";
export type TradeLevel = Readonly<{
  side: Side; count: number; value: number; label: string;
  group?: "Smart" | "Top 10%";
  hideLine?: boolean;
  dim?: boolean;
  marks?: readonly {
    timestampMs: number; value: number; trader?: string | null;
    /** The fill's atoms of the quote coin and of the coin. */
    quote?: bigint; meme?: bigint;
    /** The fill's figures as its card prints them (`trade-detail.ts`). */
    detail?: Readonly<{ usd: number | null; quote: string | null; cap: string | null }>;
  }[];
}>;
export type LevelMarket = Readonly<{
  memeDecimals: number | null;
  quoteDecimals: number | null;
  quoteUsd?: string | null;
  marketCap: boolean;
  showMarks?: boolean;
}>;

function average(side: Side, trades: Trade[], market: LevelMarket): TradeLevel[] {
  if (trades.length < 2) return [];
  // Stable sort breaks ties in favour of the newer fill. Rank in the pool's quote coin.
  const count = Math.max(2, Math.ceil(trades.length / 10));
  const top = trades.sort((a, b) => {
    const diff = b.quoteAmount - a.quoteAmount;
    return diff === 0n ? 0 : diff > 0n ? 1 : -1;
  }).slice(0, count);
  const quote = top.reduce((total, row) => total + row.quoteAmount, 0n);
  const tokens = top.reduce((total, row) => total + row.memeAmount, 0n);
  const average = scaledLevel(side, count, quote, tokens, market);
  if (!market.showMarks) return average;
  const marks = top.flatMap(({ timestampMs, trader, quoteAmount, memeAmount }) =>
    timestampMs === undefined ? [] : scaledLevel(side, 1, quoteAmount, memeAmount, market)
      .map(({ value }) => ({ timestampMs, value, quote: quoteAmount, meme: memeAmount, ...(trader && { trader }) })));
  return average.map(level => ({ ...level, marks }));
}

export function canPriceLevels(market: LevelMarket): market is LevelMarket & { memeDecimals: number; quoteDecimals: number } {
  return market.memeDecimals !== null && market.quoteDecimals !== null && (!market.marketCap || !!market.quoteUsd);
}

export function scaledLevel(side: Side, count: number, quote: bigint, tokens: bigint, market: LevelMarket): TradeLevel[] {
  if (!tokens || !quote || !canPriceLevels(market)) return [];
  // Sum atoms before conversion. Apply exactly the candle scale, including the current supply for market cap.
  const units = poolPrices(market.memeDecimals, market.quoteDecimals, market.quoteUsd);
  const value = Number(units.price(quote.toString())) / Number(tokens);
  if (!Number.isFinite(value) || value <= 0) return [];
  const label = market.marketCap ? readableUsdWhole(numberDecimal(value)) : (units.usd ? "$" : "") + chartNumber(value, 4);
  return [{ side, count, value, label }];
}

function eligible(row: Trade) {
  return row.kind !== "opening_round_fill" && row.price !== null && !row.coinSwapAlternate && row.quoteAmount > 0n && row.memeAmount > 0n;
}

/** Bounded even during a long uninterrupted stream. A replay never consumes two places. */
export function levelTape(history: readonly Trade[], trade: Trade): readonly Trade[] {
  if (!eligible(trade) || history.some(row => row.cursor === trade.cursor)) return history;
  return [trade, ...history].sort((a, b) => compareEventCursors(b.cursor, a.cursor)).slice(0, LEVEL_WINDOW);
}

export function withLevelHistory(history: readonly Trade[], checkpoint: number, live: readonly Trade[]) {
  return [...live.filter(row => Number(row.cursor.split(":")[0]) > checkpoint), ...history];
}

/** The chart's newest-first tape, independent of candle zoom, marker visibility and Trades filters. */
export function tradeLevels(rows: readonly Trade[], market: LevelMarket) {
  const sides: Record<Side, Trade[]> = { buy: [], sell: [] };
  const seen = new Set<string>();
  if (!canPriceLevels(market)) {
    return { sample: 0, levels: [] };
  }
  for (const row of rows) {
    if (!eligible(row) || seen.has(row.cursor)) continue;
    seen.add(row.cursor);
    sides[row.side].push(row);
    if (seen.size === LEVEL_WINDOW) break;
  }
  return { sample: seen.size, levels: [...average("buy", sides.buy, market), ...average("sell", sides.sell, market)] };
}
