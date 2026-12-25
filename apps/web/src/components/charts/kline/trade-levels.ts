import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { PoolTrade } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { numberDecimal, readableUsdWhole } from "#web/lib/market-format.ts";
import { poolPrices } from "../candle-data.ts";
import { chartNumber } from "../chart-price.ts";

export type Trade = Pick<PoolTrade, "kind" | "price" | "cursor" | "side" | "quoteAmount" | "memeAmount" | "coinSwapAlternate" | "whale"> & Partial<Pick<PoolTrade, "timestampMs" | "trader" | "volumeUsd">> & Readonly<{
  /** Its pool is not one of the chart's, so it may be paid in another coin than the chart's quote. */
  otherPool?: true;
}>;
export const LEVEL_WINDOW = 100;
type Side = "buy" | "sell";
const GROUPS = ["Whale", "Smart Money"] as const;
type Group = (typeof GROUPS)[number];
/** A whale is the indexer's label on the trade. Smart Money is a wallet, so its trades are the ones by a wallet on the site's list. */
function inGroup(group: Group, { whale, trader }: Trade, smart: ReadonlySet<string>) {
  return group === "Whale" ? !!whale : !!trader && smart.has(trader);
}
export type TradeLevel = Readonly<{
  side: Side; count: number; value: number; label: string;
  group?: Group;
  hideLine?: boolean;
  dim?: boolean;
  marks?: readonly {
    timestampMs: number; value: number; trader?: string | null;
    /** The fill's atoms of the quote coin and of the coin. */
    quote?: bigint; meme?: bigint;
    /** Its dollar size as it traded, when the indexer had the quote coin's price. */
    usd?: number;
    /** The fill's figures as its card prints them (`trade-detail.ts`). */
    detail?: Readonly<{ usd: number | null; quote: string | null; cap: string | null }>;
  }[];
}>;
export type LevelMarket = Readonly<{
  memeDecimals: number | null;
  quoteDecimals: number | null;
  quoteUsd?: string | null;
  /** The coins a level counts, as `dollarBars`: 1 for a price, those in circulation for a market cap. */
  coins?: number | null;
  marketCap: boolean;
  showMarks?: boolean;
}>;

/** One group's volume-weighted average on one side; a lone fill still gets its level. */
function average(side: Side, group: Group, trades: readonly Trade[], market: LevelMarket): TradeLevel[] {
  const average = scaledLevel(side, trades, market).map(level => ({ ...level, group }));
  if (!market.showMarks) return average;
  const marks = trades.flatMap((row) => {
    const { timestampMs, trader, quoteAmount, memeAmount, volumeUsd, otherPool } = row;
    return timestampMs === undefined ? [] : scaledLevel(side, [row], market)
      .map(({ value }) => ({ timestampMs, value, meme: memeAmount, ...(!otherPool && { quote: quoteAmount }), ...(volumeUsd && { usd: Number(volumeUsd) }), ...(trader && { trader }) }));
  });
  return average.map(level => ({ ...level, marks }));
}

export function canPriceLevels(market: LevelMarket): market is LevelMarket & { memeDecimals: number; quoteDecimals: number } {
  return market.memeDecimals !== null && market.quoteDecimals !== null && (!market.marketCap || !!market.quoteUsd);
}

function scaledLevel(side: Side, trades: readonly Trade[], market: LevelMarket): TradeLevel[] {
  if (!canPriceLevels(market)) return [];
  // Sum atoms before conversion. Apply the candle scale, including the current supply for market cap: in dollars a
  // trade counts what it was worth then, as its candle does, and one without a dollar price what it is worth now.
  const units = poolPrices(market.memeDecimals, market.quoteDecimals, market.quoteUsd);
  const coins = (units.usd && market.coins) || 0;
  let tokens = 0n;
  let quote = 0n;
  let dollars = 0;
  for (const { memeAmount, quoteAmount, volumeUsd } of trades) {
    tokens += memeAmount;
    if (coins && volumeUsd) dollars += Number(volumeUsd);
    else quote += quoteAmount;
  }
  const value = (dollars * coins * 10 ** market.memeDecimals + Number(units.price(quote.toString()))) / Number(tokens);
  if (!Number.isFinite(value) || value <= 0) return [];
  const label = market.marketCap ? readableUsdWhole(numberDecimal(value)) : (units.usd ? "$" : "") + chartNumber(value, 4);
  return [{ side, count: trades.length, value, label }];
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
 * Averages over a newest-first tape, independent of candle zoom, marker visibility and Trades filters: its newest
 * `window` trades. Each group averages its own, so a whale trade by a wallet of `smart` counts in both.
 */
export function tradeLevels(rows: readonly Trade[], market: LevelMarket, smart: ReadonlySet<string> = new Set(), window = LEVEL_WINDOW) {
  const tape: Trade[] = [];
  const seen = new Set<string>();
  if (!canPriceLevels(market)) {
    return { sample: 0, levels: [] };
  }
  for (const row of rows) {
    if (!eligible(row) || seen.has(row.cursor)) continue;
    seen.add(row.cursor);
    tape.push(row);
    if (seen.size === window) break;
  }
  const levels = GROUPS.flatMap(group => (["buy", "sell"] as const).flatMap(side =>
    average(side, group, tape.filter(row => row.side === side && inGroup(group, row, smart)), market)));
  return { sample: seen.size, levels };
}
