import type { HomeTrader, HomeTradersPage } from "@blast/core/modules/social/contracts/home.ts";
import Decimal from "decimal.js";
import type { BoardQuery } from "./feed.ts";
import { accountOf, compactPnl, noHoldings, pnlAsOf } from "./scores.ts";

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

/** `asOf`: when the figure was computed, for one older than the board. An old figure aims at nothing. `clockMs`: the board's clock as the rank was read. */
export type OwnPlace = Readonly<{ callsign: string; clockMs: number; trader: HomeTrader; goal: string | null; asOf: ReturnType<typeof pnlAsOf> }>;
type LoadBoard = (query: BoardQuery, signal: AbortSignal) => Promise<HomeTradersPage>;
/** The figure at a place on the unsearched board, null when nobody stands there. */
export type LoadFigure = (place: number, signal: AbortSignal) => Promise<string | null>;

/** The account's row by its handle. The search matches parts of names too, so a short handle can stand on a later page. */
async function findOwn(callsign: string, load: LoadBoard, signal: AbortSignal): Promise<{ trader: HomeTrader; clockMs: number } | undefined> {
  for (let page = 1; ; page++) {
    const found = await load({ search: `@${callsign}`, page }, signal);
    // A shared read goes on for its other readers. This one asks for nothing more.
    signal.throwIfAborted();
    const trader = found.traders.find((t) => isOwn(t, callsign));
    if (trader) return { trader, clockMs: found.clock_ms };
    if (found.traders.length === 0 || found.page * found.limit >= found.total) return undefined;
  }
}

/** The figure at a place, from the page on screen when it stands there. */
function figureAt(place: number, shown: HomeTradersPage | null, figure: LoadFigure, signal: AbortSignal) {
  const rival = shown?.traders[place - 1 - (shown.page - 1) * shown.limit];
  if (shown && rival?.portfolio.pnl_usd != null) return pnlAsOf(rival.pnl_as_of_ms, shown.clock_ms) ? null : rival.portfolio.pnl_usd;
  // The place still stands without its goal.
  return figure(place, signal).catch(() => null);
}

/** A place read a while ago, beside the page on screen now: its age and a goal on that page follow the page. No read. */
export function placeBeside(place: OwnPlace, shown: HomeTradersPage): OwnPlace {
  const { trader } = place;
  const asOf = pnlAsOf(trader.pnl_as_of_ms, shown.clock_ms);
  if (isIdle(trader) || asOf) return { ...place, goal: null, asOf };
  const rival = shown.traders[rivalPlace(trader.rank!) - 1 - (shown.page - 1) * shown.limit];
  if (rival?.portfolio.pnl_usd == null) return { ...place, asOf };
  const old = pnlAsOf(rival.pnl_as_of_ms, shown.clock_ms);
  return { ...place, asOf, goal: old ? null : goalText(trader.rank!, trader.portfolio.pnl_usd!, rival.portfolio.pnl_usd) };
}

/**
 * Whether a page that does not list the account shows its rank to be wrong: the row belongs on it. A row never
 * stands before the position its rank names, only after it, so a tie at the page's first rank can have begun on the page
 * before, and one at its last rank can go on.
 */
export function isDisproved(rank: number, shown: HomeTradersPage): boolean {
  if (rank > shown.total) return true;
  const first = shown.traders[0]?.rank;
  const last = shown.traders.at(-1)?.rank;
  if (first == null || last == null) return false;
  const fromHere = rank > first || rank > (shown.page - 1) * shown.limit;
  const isLast = shown.page * shown.limit >= shown.total;
  return fromHere && (isLast || (rank !== last && rank <= shown.page * shown.limit));
}

/** The signed-in account's place, from the unsearched page on screen or by its handle. Null when the board does not list it. */
export async function readOwnPlace(
  callsign: string,
  shown: HomeTradersPage | null,
  load: LoadBoard,
  figure: LoadFigure,
  signal: AbortSignal,
): Promise<OwnPlace | null> {
  const row = shown?.traders.find((t) => isOwn(t, callsign));
  const found = shown && row ? { trader: row, clockMs: shown.clock_ms } : await findOwn(callsign, load, signal);
  if (found?.trader.rank == null || found.trader.portfolio.pnl_usd === null) return null;
  const { trader, clockMs } = found;
  const asOf = pnlAsOf(trader.pnl_as_of_ms, clockMs);
  if (isIdle(trader) || asOf) return { callsign, clockMs, trader, goal: null, asOf };
  const rival = await figureAt(rivalPlace(found.trader.rank), shown, figure, signal);
  return { callsign, clockMs, trader, asOf, goal: rival === null ? null : goalText(found.trader.rank, found.trader.portfolio.pnl_usd, rival) };
}
