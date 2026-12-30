import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { padTradePosition, padTradesPageSchema, type PadTradeFacts, type PadTradesPage } from "@blast/core/modules/launchpad-contract/pad-trades.ts";
import { FOLLOWING_PAD_PATHS } from "@blast/core/modules/social/contracts/following-pads.ts";
import { exactAtoms, exactDecimal } from "@blast/core/web/exact-amount.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { callSocialApi, type TokenSource } from "#web/components/social/social-api.ts";
import { MARKET_ROUTE_PREFIX } from "../blast-infra-browser.ts";
import { CLEAR, type Cohort, type Filters } from "./inspection.ts";
import type { TradeFacts } from "./trade-did.ts";
import type { TradeSize } from "./trade-size.ts";

export type PadTradeRow = PadTradeFacts & Readonly<{ position: string }>;

/** One list to ask for: a wallet's trades, everybody's, or those of the people the viewer follows. */
export type TradeSource = Readonly<{ following?: true; trader?: string }>;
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

/** What the filters ask of the server, and what is left for the page. `wallets`: whose trades, where the choice is by wallet. */
export function tradeSearch(filters: Filters, size: TradeSize, people: Readonly<{ mine: readonly string[]; found: readonly string[] }>, now: number): TradeSearch {
  const { cohort, side, period, since, until } = filters;
  const from = period === "hour" ? Math.floor((now - HOUR_MS) / STEP_MS) * STEP_MS : since;
  const asked = Object.fromEntries(Object.entries({
    side: side === "both" ? undefined : side, min_usd: leastDollars(filters, size), label: LABELS[cohort],
    from: from === undefined ? undefined : String(from), to: until === undefined ? undefined : String(until),
  }).filter((entry): entry is [string, string] => entry[1] !== undefined));
  // The people followed are the server's to know, so a name among them is looked for on the page.
  const wallets = cohort === "following" ? [] : cohort === "mine" ? people.mine : people.found;
  const known = cohort === "mine" || cohort === "following" || LABELS[cohort] !== undefined;
  return {
    sources: cohort === "following" ? [{ following: true }] : wallets.length ? wallets.slice(0, SEARCH_WALLETS).map(trader => ({ trader })) : [{}],
    asked, rest: { ...filters, cohort: known ? "all" : cohort, find: cohort !== "mine" && wallets.length ? "" : filters.find },
  };
}

/** How long a tab leaves a server alone that cannot answer these reads yet. */
const REST_MS = 600_000;
let restUntil = 0;
const waiting = new Set<() => void>();
export const padTradesKnown = () => Date.now() >= restUntil;
export function subscribePadTrades(tell: () => void) {
  waiting.add(tell);
  return () => { waiting.delete(tell); };
}
/** For a test that reads twice from servers that differ. */
export function askTradesAgain() { restUntil = 0; }

export class TradesNotKept extends Error {}

function notKept(): never {
  restUntil = Date.now() + REST_MS;
  for (const tell of waiting) tell();
  throw new TradesNotKept("This server does not keep these trades");
}

export type TradesRequest = Readonly<{ launchId: string; signal: AbortSignal; getAccessToken?: TokenSource; request?: typeof fetch }>;

async function readSource({ launchId, signal, getAccessToken, request = gatedFetch }: TradesRequest, { following, trader }: TradeSource, query: Readonly<Record<string, string>>): Promise<PadTradesPage> {
  const limits = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  const params = new URLSearchParams(trader ? { ...query, trader } : query);
  if (following) {
    if (!getAccessToken) throw new Error("Sign in to see the people you follow");
    const answer = await callSocialApi({ getAccessToken, signal: limits, fetch: request }, `${FOLLOWING_PAD_PATHS.trades.replace(":launch_id", launchId)}?${params}`, { method: "GET" }, padTradesPageSchema);
    if (answer.status === "ok") return answer.body;
    if (answer.httpStatus === 404) notKept();
    throw new Error("Could not load");
  }
  const response = await request(`${MARKET_ROUTE_PREFIX}/pads/coins/${launchId}/trades?${params}`, { credentials: "same-origin", headers: { accept: "application/json" }, signal: limits });
  if (response.status === 400 || response.status === 404) notKept();
  if (!response.ok) throw new Error("Could not load");
  const page = padTradesPageSchema.safeParse(await response.json());
  return page.success ? page.data : notKept();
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
  const pages = await Promise.all(sources.map(source => readSource(request, source, query)));
  const rows = joinTrades([], pages.flatMap(page => page.trades.map(trade => ({ ...trade, position: padTradePosition(trade.cursor) }))));
  const ends = pages.flatMap(({ next_before: next }) => next ? [next] : [])
    .sort((a, b) => compareEventCursors(padTradePosition(b), padTradePosition(a)));
  const next = ends[0] ?? null;
  return { rows: next ? rows.filter(row => compareEventCursors(row.position, padTradePosition(next)) >= 0) : rows, next };
}

/** The newest page over what is held. Pages that no longer meet leave trades out between them, so the older ones go. */
export function withNewest(held: TradePage | undefined, page: TradePage): TradePage {
  if (!held) return page;
  const last = page.rows.at(-1), newest = held.rows[0];
  if (page.next && newest && (!last || compareEventCursors(last.position, newest.position) > 0)) return page;
  return { rows: joinTrades(held.rows, page.rows), next: held.next };
}

export function factsOf(row: PadTradeRow, decimals: number | null): TradeFacts {
  return {
    action: row.action, soldBps: row.sold_bps === null ? null : Number(row.sold_bps),
    // What a wallet of unknown history holds, or made, would be a guess.
    held: row.history_known ? exactAtoms(row.held, decimals) : null, gainUsd: row.history_known ? row.gain_usd : null,
  };
}

export const dollarsOf = (row: PadTradeRow) => exactDecimal(row.amount_usd)?.n ? row.amount_usd : null;
