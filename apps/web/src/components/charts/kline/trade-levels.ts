import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { PoolTrade } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { numberDecimal, readableUsdWhole } from "#web/lib/market-format.ts";
import { poolPrices } from "../candle-data.ts";
import { chartNumber } from "../chart-price.ts";

export type Trade = Pick<PoolTrade, "kind" | "price" | "cursor" | "side" | "quoteAmount" | "memeAmount" | "coinSwapAlternate" | "whale" | "topTrader"> & Partial<Pick<PoolTrade, "timestampMs" | "trader">>;
export const LEVEL_WINDOW = 100;
type Side = "buy" | "sell";
/** Blast's indexer labels each trade; the chart follows its labels (docs/design-system/BLAST-DESIGN-SYSTEM.md#one-concept-one-icon-one-name). */
const GROUPS = [["Whale", "whale"], ["Smart Money", "topTrader"]] as const;
type Group = (typeof GROUPS)[number][0];
export type TradeLevel = Readonly<{
  side: Side; count: number; value: number; label: string;
  group?: Group;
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

/** One group's volume-weighted average on one side; a lone labelled fill still gets its level. */
function average(side: Side, group: Group, trades: readonly Trade[], market: LevelMarket): TradeLevel[] {
  const quote = trades.reduce((total, row) => total + row.quoteAmount, 0n);
  const tokens = trades.reduce((total, row) => total + row.memeAmount, 0n);
  const average = scaledLevel(side, trades.length, quote, tokens, market).map(level => ({ ...level, group }));
  if (!market.showMarks) return average;
  const marks = trades.flatMap(({ timestampMs, trader, quoteAmount, memeAmount }) =>
    timestampMs === undefined ? [] : scaledLevel(side, 1, quoteAmount, memeAmount, market)
      .map(({ value }) => ({ timestampMs, value, quote: quoteAmount, meme: memeAmount, ...(trader && { trader }) })));
  return average.map(level => ({ ...level, marks }));
}

export function canPriceLevels(market: LevelMarket): market is LevelMarket & { memeDecimals: number; quoteDecimals: number } {
  return market.memeDecimals !== null && market.quoteDecimals !== null && (!market.marketCap || !!market.quoteUsd);
}

function scaledLevel(side: Side, count: number, quote: bigint, tokens: bigint, market: LevelMarket): TradeLevel[] {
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

/**
 * The chart's newest-first tape, independent of candle zoom, marker visibility and Trades filters. Each group averages
 * the fills the indexer labelled for it, so a trade carrying both labels counts in both.
 */
export function tradeLevels(rows: readonly Trade[], market: LevelMarket) {
  const tape: Trade[] = [];
  const seen = new Set<string>();
  if (!canPriceLevels(market)) {
    return { sample: 0, levels: [] };
  }
  for (const row of rows) {
    if (!eligible(row) || seen.has(row.cursor)) continue;
    seen.add(row.cursor);
    tape.push(row);
    if (seen.size === LEVEL_WINDOW) break;
  }
  const levels = GROUPS.flatMap(([group, label]) => (["buy", "sell"] as const).flatMap(side =>
    average(side, group, tape.filter(row => row.side === side && row[label]), market)));
  return { sample: seen.size, levels };
}
