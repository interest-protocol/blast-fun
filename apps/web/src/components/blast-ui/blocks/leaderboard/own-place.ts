import type { HomeTrader, HomeTradersPage } from "@blast/core/modules/social/contracts/home.ts";
import Decimal from "decimal.js";
import type { BoardQuery } from "./feed.ts";
import { accountOf, compactPnl, noHoldings } from "./scores.ts";

/** The places worth reaching. Each aims at the nearest one above. */
const GOALS = [1000, 500, 100, 50, 10, 3, 1];
/** The place a rank is measured against: the next goal above it, or the runner-up for the leader. */
export const rivalPlace = (rank: number) => rank === 1 ? 2 : GOALS.find((goal) => goal < rank)!;

export const isOwn = (trader: HomeTrader, callsign: string | undefined) =>
  callsign !== undefined && accountOf(trader).callsign === callsign;

/** Holds nothing at a PnL of zero: a place among hundreds of ties, not one to show. */
export const isIdle = (trader: HomeTrader) => noHoldings(trader) === "No coins";

/**
 * "$71.47 to top 10", or the leader's "$644.70 ahead of #2". Null when the two figures, read moments apart, do not
 * agree with the rank, and for a tied leader.
 */
export function goalText(rank: number, pnl: string, rivalPnl: string): string | null {
  const place = rivalPlace(rank);
  const gap = new Decimal(rivalPnl).minus(pnl).times(rank === 1 ? -1 : 1);
  if (gap.lte(0)) return null;
  const amount = compactPnl(gap.toString(), false);
  if (rank === 1) return `${amount} ahead of #2`;
  return place === 1 ? `${amount} to #1` : `${amount} to top ${place.toLocaleString("en-US")}`;
}

export type OwnPlace = Readonly<{ callsign: string; trader: HomeTrader; goal: string | null }>;
type LoadBoard = (query: BoardQuery, signal: AbortSignal) => Promise<HomeTradersPage>;
/** The figure at a place on the unsearched board, null when nobody stands there. */
export type LoadFigure = (place: number, signal: AbortSignal) => Promise<string | null>;

/** The account's row by its handle. The search matches parts of names too, so a short handle can stand on a later page. */
async function findOwn(callsign: string, load: LoadBoard, signal: AbortSignal): Promise<HomeTrader | undefined> {
  for (let page = 1; ; page++) {
    const found = await load({ search: `@${callsign}`, page }, signal);
    const own = found.traders.find((t) => isOwn(t, callsign));
    if (own || found.traders.length === 0 || found.page * found.limit >= found.total) return own;
  }
}

/** The figure at a place, from the page on screen when it stands there. */
function figureAt(place: number, shown: HomeTradersPage | null, figure: LoadFigure, signal: AbortSignal) {
  const pnl = shown?.traders[place - 1 - (shown.page - 1) * shown.limit]?.portfolio.pnl_usd;
  // The place still stands without its goal.
  return pnl == null ? figure(place, signal).catch(() => null) : pnl;
}

/** The signed-in account's place, from the unsearched page on screen or by its handle. Null when the board does not list it. */
export async function readOwnPlace(
  callsign: string,
  shown: HomeTradersPage | null,
  load: LoadBoard,
  figure: LoadFigure,
  signal: AbortSignal,
): Promise<OwnPlace | null> {
  const trader = shown?.traders.find((t) => isOwn(t, callsign)) ?? await findOwn(callsign, load, signal);
  if (trader?.rank == null || trader.portfolio.pnl_usd === null) return null;
  if (isIdle(trader)) return { callsign, trader, goal: null };
  const rival = await figureAt(rivalPlace(trader.rank), shown, figure, signal);
  return { callsign, trader, goal: rival === null ? null : goalText(trader.rank, trader.portfolio.pnl_usd, rival) };
}
