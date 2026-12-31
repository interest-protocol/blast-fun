import { withAnyAbort } from "#web/lib/any-abort.ts";
import { pnlAsOf } from "./scores.ts";
import {
  SMART_MONEY_PATH,
  type SmartMoneyFill,
  type SmartMoneySale,
} from "@blast/core/modules/social/contracts/smart-money.ts";
import {
  HOME_DEFAULT_WINDOW,
  socialHomeTradersPath,
  type HomeTradersPage,
} from "@blast/core/modules/social/contracts/home.ts";
import {
  traderResultsPath,
  traderSalesPath,
  type HomeTraderResults,
  type TraderCoinSales,
  type TraderSale,
  type TraderSoldCoin,
} from "@blast/core/modules/social/contracts/trader-results.ts";
import { returnOn } from "./scores.ts";

export const interval = 15 * 60_000;
/** The account board's refresh while it is visible. */
export const boardInterval = 60_000;
export const BOARD_LIMIT = 50;
export type BoardQuery = Readonly<{ search: string; page: number }>;
/** What the page opens on. */
export const FIRST_BOARD: BoardQuery = { search: "", page: 1 };
async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(path, { signal });
  if (!res.ok) throw Error("Read failed", { cause: res.status });
  return res.json();
}
/** The all-time account ranking. The window only scopes each row's coin details. */
export async function traders(query: BoardQuery, signal: AbortSignal) {
  return read<HomeTradersPage>(
    socialHomeTradersPath(HOME_DEFAULT_WINDOW, {
      search: query.search,
      page: query.page,
      limit: BOARD_LIMIT,
    }) + "&markets=live",
    signal,
  );
}

/** The place waits this long for its goal, then shows without one. */
const FIGURE_WAIT_MS = 3_000;
/** The all-time figure at one place of the board. The same address for everybody, so its short public cache answers most. */
export async function placeFigure(place: number, signal: AbortSignal): Promise<string | null> {
  const path = socialHomeTradersPath(HOME_DEFAULT_WINDOW, { search: "", page: place, limit: 1 }) + "&markets=live";
  const { page, clock_ms, traders: [trader] } = await withAnyAbort([signal], FIGURE_WAIT_MS, (deadline) => read<HomeTradersPage>(path, deadline));
  // A place past the end answers the last page. An old figure is nothing to measure against.
  return trader && page === place && !pnlAsOf(trader.pnl_as_of_ms, clock_ms) ? trader.portfolio.pnl_usd : null;
}

// One account's results, shared by the warm-up on press, the opened row and its
// refresh. A consumer that aborts only stops waiting for them.
const RESULTS_REUSE_MS = 10_000;
type Results = HomeTraderResults | null;
const kept = new Map<string, { until: number; value: Promise<Results> }>();
async function readResults(callsign: string): Promise<Results> {
  const results = await read<Results>(traderResultsPath(callsign), AbortSignal.timeout(10_000)).catch((error: Error) => {
    if (error.cause === 404) return null;
    throw error;
  });
  // An API without this read answers the board itself.
  if (results && !results.wins) throw Error("Read failed");
  return results;
}
/** What an account's figure is the sum of: its wins, its losses and the coins it still holds. Null while no lists are kept for it. */
export function accountResults(callsign: string, signal: AbortSignal): Promise<Results> {
  const cached = kept.get(callsign);
  let value = cached && cached.until > Date.now() ? cached.value : undefined;
  if (!value) {
    if (!cached && kept.size >= 50) kept.delete(kept.keys().next().value!);
    const pending = readResults(callsign).catch((error: unknown) => {
      if (kept.get(callsign)?.value === pending) kept.delete(callsign);
      throw error;
    });
    value = pending;
    // Re-set at the end, so eviction takes the oldest entry, not this fresh one.
    kept.delete(callsign);
    kept.set(callsign, { until: Date.now() + RESULTS_REUSE_MS, value });
  }
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    value
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

/** One sale as its row and its card show it. Smart Money's own sales fit it too. */
export type CardSale = Omit<SmartMoneyFill, "side" | "venue" | "quote" | "quoteAmount" | "smart">;
/** The newest sales behind one coin's line, from the same record as the line. `total` counts them all. */
export function coinSales(callsign: string, coinType: string, signal: AbortSignal): Promise<TraderCoinSales> {
  return read(traderSalesPath(callsign, coinType), signal);
}
export function cardSale(callsign: string, coin: TraderSoldCoin, sale: TraderSale): CardSale {
  const { position, digest, timestamp_ms, amount, cost_usd, sold_usd, pnl_usd } = sale;
  return {
    position, digest, amount, symbol: coin.symbol, decimals: coin.decimals, callsign,
    wallet: null, avatarUrl: null, timestampMs: timestamp_ms, coin: coin.coin_type, icon: coin.icon_url,
    costUsd: cost_usd, usd: sold_usd, profitUsd: pnl_usd, returnPct: returnOn(pnl_usd, cost_usd),
  };
}
export async function publicX(
  p: { callsign: string | null },
  signal: AbortSignal,
) {
  if (!p.callsign) return;
  const user = await read<{
    callsign: string;
    private: boolean;
    portfolio_public: boolean;
    verified: boolean;
    x_handle: string | null;
  }>("/api/social/profiles/" + encodeURIComponent(p.callsign), signal);
  if (
    user.callsign === p.callsign &&
    user.private === false &&
    user.portfolio_public === true &&
    user.verified &&
    user.x_handle &&
    /^[a-zA-Z0-9_]{1,15}$/.test(user.x_handle)
  )
    return user.x_handle;
}

// Match the chart's current circulating supply. Coalesce identical coins in a
// wallet and never read supply for off-screen rows.
const cache = new Map<
  string,
  { until: number; value: Promise<string | null> }
>();
export function circulation(coin: string): Promise<string | null> {
  const cached = cache.get(coin);
  if (cached && cached.until > Date.now()) return cached.value;
  if (cache.size >= 100) cache.delete(cache.keys().next().value!);
  const value = read<{ coin_type: string; supply?: { circulating: string } }>(
    "/api/social/home/market?coin=" + encodeURIComponent(coin),
    AbortSignal.timeout(10000),
  )
    .then((d) =>
      d.coin_type === coin &&
      d.supply?.circulating &&
      /^\d+$/.test(d.supply.circulating)
        ? d.supply.circulating
        : null,
    )
    .catch(() => {
      cache.delete(coin);
      return null;
    });
  cache.set(coin, { until: Date.now() + interval, value });
  return value;
}

/** A coin's market cap at one fill: its dollars per token, times the supply circulating now. */
export function fillCap(usd: string | null, atoms: string | null, supply: string | null): number | null {
  const cap = Number(usd) * Number(supply) / Number(atoms);
  return cap > 0 && Number.isFinite(cap) ? cap : null;
}

export type SaleStory = SmartMoneySale & { supply: string };
/** The trades behind one sale. Null when there is nothing honest to draw, so the card keeps its two amounts. */
export async function saleStory(t: CardSale, signal: AbortSignal): Promise<SaleStory | null> {
  const [res, supply] = await Promise.all([
    fetch(SMART_MONEY_PATH + "?" + new URLSearchParams({ sale: t.position }), { signal }),
    circulation(t.coin),
  ]);
  // An API without this read answers 400, a sale it cannot explain 404.
  if (res.status === 400 || res.status === 404) return null;
  if (!res.ok) throw Error("Read failed");
  const story = (await res.json()) as Partial<SmartMoneySale>;
  const dated = (list: readonly { atMs: number }[] | undefined) => Array.isArray(list) && list.every((item) => Number.isFinite(item?.atMs));
  if (story.sale !== t.position || !dated(story.points) || !dated(story.trades) || !supply) return null;
  return { sale: story.sale, points: story.points!, trades: story.trades!, supply };
}
