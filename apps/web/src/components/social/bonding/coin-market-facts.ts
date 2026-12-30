import type { ReactNode } from "react";
import { TINY_TRADE_USD } from "@blast/core/web/contracts/coin-market.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { shareText, TOP10_SERVICES_NOTE, TOP10_SERVICES_WORD } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import type { MarketFact, Pressure } from "./CoinPageParts.tsx";

/** One trade as the pressure bar weighs it. `usd` is null when it could not be priced. */
export type PressureTrade = Readonly<{ checkpoint: number; timestampMs: number; side: "buy" | "sell"; usd: number | null }>;
export type PressureWindow = Pick<HomeCoin["activity"], "bought" | "sold" | "buyers" | "sellers" | "window" | "to_ms"> & Partial<Pick<HomeCoin["activity"], "latest_ms">>;

/** A rolling window this old no longer stands, whether trades followed it or the page was away: what left its window since is not known. */
export const PRESSURE_SERVES_MS = 5 * 60_000;

/** Home's read may lack a trade from just before its clock, and none from longer before. */
const HOME_HOLDS_MS = 30_000;

type Side = Readonly<{ usd: number; unpriced: number; priced: number; wallets: number | null }>;
/** A window somebody else counted: both its sides, and which trades it left out. */
export type PressureBase = Readonly<{
  buy: Side; sell: Side; window: string;
  /** It left out trades without a price, and does not say how many. */
  partial?: boolean;
  /** Its sums hold every trade, priced or not, so one without a price is only a moment from being in the next. */
  complete?: boolean;
  missed: (trade: Pick<PressureTrade, "checkpoint" | "timestampMs"> & Partial<Pick<PressureTrade, "usd">>) => boolean;
  /** When it was counted, and the checkpoint through which it holds every trade; absent where the read does not say. */
  asOfMs: number; through?: number;
  /** Whether it still stands at `now`; null before the page has a clock. */
  serves: (now: number | null) => boolean;
}>;
/** The trades a base left out, added up. `newestMs` is null when there are none. */
export type Landed = Readonly<{ buy: Side; sell: Side; newestMs: number | null }>;
const NO_SIDE: Side = { usd: 0, priced: 0, unpriced: 0, wallets: 0 };
export const NOTHING_LANDED: Landed = { buy: NO_SIDE, sell: NO_SIDE, newestMs: null };

const servedFrom = (atMs: number) => (now: number | null) => now === null || now - atMs <= PRESSURE_SERVES_MS;

/**
 * Both sides as the bar shows them. A side that traded but cannot be priced is not a side that traded nothing. Counting
 * its null prices as zero printed "100% buying / 4 wallets selling 0%" over a window where four wallets sold -- a false
 * number on a figure people act on. With nothing to weigh it against, the split is not a fact, so no bar is drawn.
 */
function pressureOf(bought: Side, sold: Side, window: string, partial = false): Pressure | null {
  const mute = (side: Side) => side.unpriced > 0 && side.priced === 0;
  if (mute(bought) || mute(sold) || bought.usd + sold.usd <= 0) return null;
  return { bought: bought.usd, sold: sold.usd, buyers: bought.wallets, sellers: sold.wallets, unpriced: bought.unpriced + sold.unpriced, window, ...(partial && { partial }) };
}

type Swap = Readonly<{ side: "buy" | "sell"; usd_value: string | null; sender: string | null; timestamp_ms: number }>;

/** A fixed sample keeps its value as it ages. Its newest trade dates the result. */
export function tapePressure(swaps: readonly Swap[], window: string): Pressure | null {
  const side = (which: Swap["side"]): Side => {
    const traded = swaps.filter((swap) => swap.side === which);
    const priced = traded.filter(({ usd_value }) => usd_value !== null);
    return {
      usd: priced.reduce((sum, { usd_value }) => sum + Number(usd_value), 0), priced: priced.length, unpriced: traded.length - priced.length,
      wallets: traded.some(({ sender }) => !sender) ? null : new Set(traded.map(({ sender }) => sender)).size,
    };
  };
  return pressureOf(side("buy"), side("sell"), window);
}

/**
 * Home's window: dollars on each side, and the wallets behind them.
 *
 * The dollars are summed as numbers because they size a bar, not a trade. Every figure the bar
 * prints keeps the exact string the read sent.
 *
 * The window clock can run ahead of the market index. Check market coverage even for a trade
 * before that clock. Tiny trades affect volume but need not advance the last counted trade.
 */
export function homePressure(activity: PressureWindow | null, marketCheckpoint?: number, covered?: number): PressureBase | null {
  if (!activity) return null;
  const side = (rows: PressureWindow["bought"], wallets: number): Side => {
    const priced = rows.filter((row) => row.usd !== null);
    return { usd: priced.reduce((sum, row) => sum + Number(row.usd), 0), priced: priced.length, unpriced: rows.length - priced.length, wallets };
  };
  return {
    buy: side(activity.bought, activity.buyers), sell: side(activity.sold, activity.sellers),
    // The window these figures are of, named from the read itself rather than from whatever range
    // the chart is showing. A trader reading "net +$4.1K" under a 1W chart will take it for the
    // week unless the line says otherwise, and the read answers one window, not the chart's.
    window: activity.window,
    // A row is all of a side's trades in one coin, not one trade.
    partial: [...activity.bought, ...activity.sold].some((row) => row.usd === null || !row.usd_complete),
    missed: ({ timestampMs, checkpoint, usd }) => timestampMs > activity.to_ms
      || (marketCheckpoint !== undefined && checkpoint > marketCheckpoint)
      || (activity.latest_ms !== undefined && timestampMs > (activity.latest_ms ?? 0)
        && (usd == null || usd >= Number(TINY_TRADE_USD))),
    asOfMs: activity.to_ms, through: marketCheckpoint ?? covered, serves: servedFrom(activity.to_ms),
  };
}

/**
 * The same window by the coin's own live frame, which counts it anew through its checkpoint, without what left it. Null
 * when the frame does not say: it does not split its volume (a listed coin's), or is older than Home's read, as a quiet
 * coin's is. A curve's frame counts only the curve's wallets, so after graduation only a covered Home read can name counts.
 */
export function framePressure(stats: LiveCoinStats | null, activity: PressureWindow | null): PressureBase | null {
  const day = stats?.windows["24h"];
  if (!stats || !day || day.boughtUsd === null || day.soldUsd === null) return null;
  const serves = servedFrom(stats.asOfMs);
  // By then Home's read holds all the frame does, and has let go of what left the window since.
  if (activity && (activity.window !== "24h" || activity.to_ms - stats.asOfMs > HOME_HOLDS_MS)) return null;
  const wallets = stats.lifecycle === "live" ? day : null;
  const side = (usd: string, count: number | null): Side => ({ usd: Number(usd), priced: Number(usd) > 0 ? 1 : 0, unpriced: 0, wallets: count });
  return {
    buy: side(day.boughtUsd, wallets?.buyers ?? null), sell: side(day.soldUsd, wallets?.sellers ?? null), window: "24h", complete: true,
    missed: ({ checkpoint }) => checkpoint > stats.checkpoint, asOfMs: stats.asOfMs, through: stats.checkpoint, serves,
  };
}

/** `base` and every trade since. Null while there is none, or when it is too old for them. */
export function pressureSince(base: PressureBase | null, landed: Landed, now: number | null): Pressure | null {
  if (!base?.serves(now) || !base.serves(landed.newestMs) || (base.complete && landed.buy.unpriced + landed.sell.unpriced > 0)) return null;
  const side = (counted: Side, since: Side): Side => ({
    usd: counted.usd + since.usd, priced: counted.priced + since.priced, unpriced: counted.unpriced + since.unpriced,
    // A snapshot names no wallets. Until it catches up, a new trader and a returning one look identical.
    wallets: since.priced || since.unpriced ? null : counted.wallets,
  });
  return pressureOf(side(base.buy, landed.buy), side(base.sell, landed.sell), base.window, base.partial);
}

/**
 * Keep the same columns across launch types and widths: the first three fit above Trade on a phone. `topExcludesServices`
 * (the read's `top10_excludes_services`) makes Top 10's label state that service wallets are left out.
 */
export function coinMarketFacts({ liquidity, volume, buyers, holders, top, topExcludesServices = false, fdv, waiting, holdersWaiting = waiting, timing, fdvTiming }: Readonly<{
  liquidity: ReactNode; volume: ReactNode; buyers?: number | null; holders?: number | null;
  top?: number | null; topExcludesServices?: boolean; fdv: ReactNode; waiting?: ReactNode; holdersWaiting?: ReactNode;
  timing?: MarketFact["timing"]; fdvTiming?: MarketFact["timing"];
}>): readonly MarketFact[] {
  return [
    { label: "Liquidity", value: liquidity },
    { label: "24h volume", value: volume, timing },
    { label: "Holders", value: holders === null ? null : holders?.toLocaleString("en-US") ?? holdersWaiting },
    { label: "Buyers", value: buyers?.toLocaleString("en-US") ?? waiting },
    topExcludesServices
      ? { label: TOP10_SERVICES_WORD, value: shareText(top) ?? waiting, note: TOP10_SERVICES_NOTE }
      : { label: "Top 10", value: shareText(top) ?? waiting },
    { label: "FDV", value: fdv, timing: fdvTiming },
  ];
}

/** The header's own places after market cap and price, in its order, that the row under the chart would repeat. */
export const HEADER_FACT_LABELS: ReadonlySet<string> = new Set(["24h volume", "Liquidity", "Holders"]);

/** Keep the overview from repeating facts already in the chart header. */
export function rowFacts(facts: readonly MarketFact[], inHeader: boolean): readonly MarketFact[] {
  return facts.filter(({ value }) => value !== null).map((fact) => inHeader && HEADER_FACT_LABELS.has(fact.label) ? { ...fact, inHeader } : fact);
}
