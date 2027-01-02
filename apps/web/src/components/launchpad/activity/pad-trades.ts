import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { padTradePosition, padTradesPageSchema, type PadTradeFacts, type PadTradesPage } from "@blast/core/modules/launchpad-contract/pad-trades.ts";
import { FOLLOWING_PAD_PATHS, MY_PAD_TRADES_PATH } from "@blast/core/modules/social/contracts/following-pads.ts";
import { exactAtoms, exactDecimal } from "@blast/core/web/exact-amount.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { readerAnswered, readerTurn } from "#web/components/social/page-reader.ts";
import { callSocialApi, type TokenSource } from "#web/components/social/social-api.ts";
import { noSuchRead } from "#web/lib/unknown-route.ts";
import { MARKET_ROUTE_PREFIX } from "../blast-infra-browser.ts";
import { followedFailure, noSuchList } from "./following-lists.ts";
import { CLEAR, type Cohort, type Filters } from "./inspection.ts";
import type { TradeFacts } from "./trade-did.ts";
import type { TradeSize } from "./trade-size.ts";

export type PadTradeRow = PadTradeFacts & Readonly<{ position: string }>;

/** One list to ask for: a wallet's trades, everybody's, those of the people the viewer follows, or of `own`, every wallet the viewer linked. */
export type TradeSource = Readonly<{ following?: true; trader?: string; own?: readonly string[] }>;
export type TradeSearch = Readonly<{
  sources: readonly TradeSource[];
  /** What every source is asked for. */
  asked: Readonly<Record<string, string>>;
  /** What the server could not be asked, for the page to check itself. */
  rest: Filters;
}>;
export const EVERY_TRADE: TradeSearch = { sources: [{}], asked: {}, rest: CLEAR };

/** The most wallets one search asks about, each a read of its own. */
export const SEARCH_WALLETS = 4;
const HOUR_MS = 3_600_000;
/** "Last hour" is asked for in steps, or every tick of the clock would be another search. The page cuts it to the minute. */
const STEP_MS = 900_000;
const WHOLE_ADDRESS = /^0x[0-9a-f]{64}$/;
const LABELS: Readonly<Partial<Record<Cohort, string>>> = { dev: "dev", whale: "whale", sniper: "sniper" };

export const wholeAddress = (find: string) => WHOLE_ADDRESS.test(find.trim().toLowerCase()) ? find.trim().toLowerCase() : null;

/** The least dollars to ask for, in whole ones: the page checks the cents. Somebody looked for by name shows every size. */
function leastDollars(filters: Filters, size: TradeSize): string | undefined {
  const typed = filters.minUsd ? Math.floor(Number(filters.minUsd)) : 0;
  const least = Math.max(typed, filters.find ? 0 : size);
  return least > 0 && least < 1_000_000_000 ? String(least) : undefined;
}

const eachOf = (wallets: readonly string[]): readonly TradeSource[] => wallets.slice(0, SEARCH_WALLETS).map(trader => ({ trader }));

function sourcesOf(cohort: Cohort, wallets: readonly string[], linked: boolean): readonly TradeSource[] {
  if (cohort === "following") return [{ following: true }];
  if (cohort === "mine" && linked && wallets.length) return [{ own: wallets }];
  return wallets.length || cohort === "mine" ? eachOf(wallets) : [{}];
}

/** What the filters ask of the server, and what is left for the page. `linked`: the viewer's account has all of `mine`, so one read answers for them. */
export function tradeSearch(filters: Filters, size: TradeSize, people: Readonly<{ mine: readonly string[]; linked?: boolean; found: readonly string[] }>, now: number): TradeSearch {
  const { cohort, side, period, since, until } = filters;
  const from = period === "hour" ? Math.floor((now - HOUR_MS) / STEP_MS) * STEP_MS : since;
  const asked = Object.fromEntries(Object.entries({
    side: side === "both" ? undefined : side, min_usd: leastDollars(filters, size), label: LABELS[cohort],
    from: from === undefined ? undefined : String(from), to: until === undefined ? undefined : String(until),
  }).filter((entry): entry is [string, string] => entry[1] !== undefined));
  // Whose trades the people followed and the viewer's own are is asked again of each row: a trade held from before an
  // unfollow must go, and a viewer whose wallets are not read yet has none to ask for, which is not everybody's.
  const wallets = cohort === "following" ? [] : cohort === "mine" ? people.mine : people.found;
  const known = LABELS[cohort] !== undefined;
  return {
    sources: sourcesOf(cohort, wallets, people.linked === true),
    asked, rest: { ...filters, cohort: known ? "all" : cohort, find: cohort !== "mine" && wallets.length ? "" : filters.find },
  };
}

/** How long a tab leaves a server alone that cannot answer these reads yet. */
const REST_MS = 600_000;
/** Until when each of the viewer's wallets is asked about by itself, for a server without the one list of them all. */
let ownRestsUntil = 0;
/** Until when, by coin: one coin's bad answer says nothing about another's. */
const resting = new Map<string, number>();
const waiting = new Set<() => void>();
export const padTradesKnown = (launchId: string) => Date.now() >= (resting.get(launchId) ?? 0);
export function subscribePadTrades(tell: () => void) {
  waiting.add(tell);
  return () => { waiting.delete(tell); };
}
/** For a test that reads twice from servers that differ. */
export function askTradesAgain() { resting.clear(); ownRestsUntil = 0; }

export class TradesNotKept extends Error {}
const NOT_KEPT = "This server does not keep these trades";

function notKept(launchId: string): never {
  resting.set(launchId, Date.now() + REST_MS);
  for (const tell of waiting) tell();
  throw new TradesNotKept(NOT_KEPT);
}

export type TradesRequest = Readonly<{ launchId: string; signal: AbortSignal; getAccessToken?: TokenSource; request?: typeof fetch }>;

async function readSource({ launchId, signal, getAccessToken, request = gatedFetch }: TradesRequest, { following, trader }: TradeSource, query: Readonly<Record<string, string>>): Promise<PadTradesPage> {
  const limits = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  const params = new URLSearchParams(trader ? { ...query, trader } : query);
  if (following) {
    if (!getAccessToken) throw new Error("Sign in to see the people you follow");
    const turn = readerTurn(), answer = await callSocialApi({ getAccessToken, signal: limits, fetch: request }, `${FOLLOWING_PAD_PATHS.trades.replace(":launch_id", launchId)}?${params}`, { method: "GET" }, padTradesPageSchema);
    // A session that works again can be refused again, and that ends what it was told once more.
    if (answer.status === "ok" && readerTurn() === turn) readerAnswered(true);
    if (answer.status === "ok") return answer.body;
    throw noSuchList(answer) ? new TradesNotKept(NOT_KEPT) : followedFailure(answer);
  }
  const response = await request(`${MARKET_ROUTE_PREFIX}/pads/coins/${launchId}/trades?${params}`, { credentials: "same-origin", headers: { accept: "application/json" }, signal: limits });
  if (!response.ok) {
    if (await noSuchRead(response)) notKept(launchId);
    throw new Error("Could not load");
  }
  const page = padTradesPageSchema.safeParse(await response.json());
  return page.success ? page.data : notKept(launchId);
}

/** The trades of the viewer's own wallets, in one answer where the server has it. */
async function readOwn(asking: TradesRequest, own: readonly string[], query: Readonly<Record<string, string>>): Promise<readonly PadTradesPage[]> {
  const { launchId, signal, getAccessToken, request = gatedFetch } = asking;
  if (getAccessToken && Date.now() >= ownRestsUntil) {
    const turn = readerTurn(), answer = await callSocialApi({ getAccessToken, signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]), fetch: request },
      `${MY_PAD_TRADES_PATH.replace(":launch_id", launchId)}?${new URLSearchParams(query)}`, { method: "GET" }, padTradesPageSchema);
    if (answer.status === "ok" && readerTurn() === turn) readerAnswered(true);
    if (answer.httpStatus === 401) readerAnswered(false);
    if (answer.status === "ok") return [answer.body];
    // A 400 is a server that has the list and not every filter of it.
    if (!noSuchList(answer) && answer.httpStatus !== 400) throw new Error("Could not load");
    ownRestsUntil = Date.now() + REST_MS;
  }
  return Promise.all(eachOf(own).map(source => readSource(asking, source, query)));
}

export type TradePage = Readonly<{ rows: readonly PadTradeRow[]; next: string | null }>;

const newestFirst = (a: PadTradeRow, b: PadTradeRow) => compareEventCursors(b.position, a.position);

/** `more` beside `held`, each trade once, the later answer standing: a trade's facts arrive a moment after it does. */
export function joinTrades(held: readonly PadTradeRow[], more: readonly PadTradeRow[]): readonly PadTradeRow[] {
  const rows = new Map(held.map(row => [row.position, row]));
  for (const row of more) rows.set(row.position, row);
  return [...rows.values()].sort(newestFirst);
}

/** One page over every source. A source that has more ends the page where its own answer ends, so no trade between them is missed. */
export async function readTradePage(request: TradesRequest, { sources, asked }: Pick<TradeSearch, "sources" | "asked">, before: string | null, limit: number): Promise<TradePage> {
  const query = { ...asked, limit: String(limit), ...(before && { before }) };
  const pages = (await Promise.all(sources.map(async source => source.own ? readOwn(request, source.own, query) : [await readSource(request, source, query)]))).flat();
  const rows = joinTrades([], pages.flatMap(page => page.trades.map(trade => ({ ...trade, position: padTradePosition(trade.cursor) }))));
  const ends = pages.flatMap(({ next_before: next }) => next ? [next] : [])
    .sort((a, b) => compareEventCursors(padTradePosition(b), padTradePosition(a)));
  const end = ends[0] ?? null;
  // A page that ends where it began, or later, would be asked for forever.
  const next = end && before && compareEventCursors(padTradePosition(end), padTradePosition(before)) >= 0 ? null : end;
  return { rows: next ? rows.filter(row => compareEventCursors(row.position, padTradePosition(next)) >= 0) : rows, next };
}

/** The most trades new ones may grow a list to. Past it each new trade pushes the oldest out; a reader who went further keeps what they read. */
export const HELD_TRADES = 1_000;

/**
 * The newest page over what is held. Where it reaches it is the whole truth: a trade it no longer has is gone. Pages that
 * no longer meet leave trades out between them, so the older ones go.
 */
export function withNewest(held: TradePage | undefined, page: TradePage): TradePage {
  const newest = held?.rows[0];
  // Nothing held says nothing of where the new page meets it.
  if (!held || !newest || !page.next) return page;
  const end = padTradePosition(page.next);
  if (compareEventCursors(end, newest.position) > 0) return page;
  const rows = [...page.rows, ...held.rows.filter(row => compareEventCursors(row.position, end) < 0)];
  const most = Math.max(HELD_TRADES, held.rows.length), last = rows[most - 1];
  return rows.length > most ? { rows: rows.slice(0, most), next: last!.cursor } : { rows, next: held.next };
}

export function factsOf(row: PadTradeRow, decimals: number | null): TradeFacts {
  // Of a wallet whose history is not all known, whether this was its first buy or its last coin would be a guess.
  if (!row.history_known) return { action: null, soldBps: null, held: null, gainUsd: null };
  return { action: row.action, soldBps: row.sold_bps === null ? null : Number(row.sold_bps), held: exactAtoms(row.held, decimals), gainUsd: row.gain_usd };
}

export const dollarsOf = (row: PadTradeRow) => exactDecimal(row.amount_usd)?.n ? row.amount_usd : null;

/** The newest listed trade by one of some wallets, or by anybody. A row that names no wallet may be any of theirs. */
export const headsOf = <Row extends { position: string }>(rows: readonly Row[], walletOf: (row: Row) => string | null) => (wallets: ReadonlySet<string> | null) =>
  (wallets ? rows.find(row => { const wallet = walletOf(row); return wallet === null || wallets.has(wallet); }) : rows[0])?.position ?? null;
