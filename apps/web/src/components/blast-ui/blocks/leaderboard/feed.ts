import { accountPage, firstTrades, visibleTrades } from "./trade-cache";
import {
  SMART_MONEY_PATH,
  type SmartMoneyFill,
  type SmartMoneyPage,
  type SmartMoneySale,
} from "@blast/core/modules/social/contracts/smart-money.ts";
import {
  HOME_DEFAULT_WINDOW,
  socialHomeTradersPath,
  type HomeTradersPage,
} from "@blast/core/modules/social/contracts/home.ts";
import { isAccount, type Owner } from "./scores";

export const interval = 15 * 60_000;
/** The account board's refresh while it is visible. */
export const boardInterval = 60_000;
export const BOARD_LIMIT = 50;
export type BoardQuery = Readonly<{ search: string; page: number }>;
/** What the page opens on. */
export const FIRST_BOARD: BoardQuery = { search: "", page: 1 };
async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(path, { signal });
  if (!res.ok) throw Error("Read failed");
  return res.json();
}
export async function leaderboard(signal: AbortSignal) {
  return read<SmartMoneyPage>(SMART_MONEY_PATH + "?leaderboard=1", signal);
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

// One account's scores and first page of wins, shared by the warm-up on press
// and the open drill-down. A consumer that aborts only stops waiting for it.
// Ten seconds, as a wallet's first page, so a withdrawn portfolio drops soon.
const ACCOUNT_REUSE_MS = 10_000;
const accounts = new Map<
  string,
  { until: number; value: Promise<SmartMoneyPage> }
>();
export function accountScores(
  callsign: string,
  signal: AbortSignal,
): Promise<SmartMoneyPage> {
  const cached = accounts.get(callsign);
  let value = cached && cached.until > Date.now() ? cached.value : undefined;
  if (!value) {
    if (!cached && accounts.size >= 50)
      accounts.delete(accounts.keys().next().value!);
    const pending = read<SmartMoneyPage>(
      SMART_MONEY_PATH + "?" + new URLSearchParams({ callsign }),
      AbortSignal.timeout(10_000),
    )
      .then((page) => accountPage(callsign, page))
      .catch((error: unknown) => {
        if (accounts.get(callsign)?.value === pending)
          accounts.delete(callsign);
        throw error;
      });
    value = pending;
    // Re-set at the end, so eviction takes the oldest entry, not this fresh one.
    accounts.delete(callsign);
    accounts.set(callsign, { until: Date.now() + ACCOUNT_REUSE_MS, value });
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
export async function details(
  p: Owner,
  filter: "wins" | "losses",
  signal: AbortSignal,
  before?: string,
) {
  const outcome = filter === "wins" ? "win" : "loss";
  const args = new URLSearchParams(
    isAccount(p)
      ? { callsign: p.callsign, outcome }
      : { wallet: p.wallet, outcome },
  );
  if (before) args.set("before", before);
  const load = (request: AbortSignal) =>
    read<SmartMoneyPage>(SMART_MONEY_PATH + "?" + args, request);
  return before
    ? visibleTrades(p, await load(signal))
    : firstTrades(p, filter, load);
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
export async function saleStory(t: SmartMoneyFill, signal: AbortSignal): Promise<SaleStory | null> {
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
