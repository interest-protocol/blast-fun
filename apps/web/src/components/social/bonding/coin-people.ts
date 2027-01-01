import { divideExact, exactDecimal, exactText, multiplyExact } from "@blast/core/web/exact-amount.ts";
import { atomsGrouped } from "@blast/core/web/format.ts";
import type { z } from "@blast/core/lib/zod.ts";
import { padHoldersSchema, padTradersSchema, padWalletSchema, type PadHolder, type PadTrader } from "@blast/core/modules/launchpad-contract/pad-people.ts";
import { walletTags } from "#web/components/blast-ui/blocks/coin/person-tags.ts";
import type { PeopleFacts, PeopleSort, PersonRow, SortOrder } from "#web/components/blast-ui/blocks/coin/people.ts";
import type { GroupedWallet } from "#web/components/blast-ui/blocks/coin/holder-groups.ts";
import type { MarketCapSupply } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { MARKET_ROUTE_PREFIX } from "#web/components/launchpad/blast-infra-browser.ts";
import { FOLLOWING_PAD_PATHS } from "@blast/core/modules/social/contracts/following-pads.ts";
import { callSocialApi, type SocialResponseBody, type TokenSource } from "#web/components/social/social-api.ts";
import { followedFailure } from "#web/components/launchpad/activity/following-lists.ts";
import { readerAnswered, readerTurn } from "#web/components/social/page-reader.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { httpError } from "#web/lib/query/client.ts";
import { noSuchRead } from "#web/lib/unknown-route.ts";
import { marketCapRate } from "@blast/core/modules/social/prices/valuation.ts";
import type { HomeHoldersPage, HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";

export type HolderPnl = "all" | "profit" | "loss";
/** What a holder did over the last seven days: bought more than it sold, sold more, or neither. */
export type HolderTrend = "any" | "buying" | "selling" | "holding";
export type HolderFilter = Readonly<{ pnl: HolderPnl; trend: HolderTrend; /** Only wallets that bought in the coin's first minute. */ snipers?: boolean }>;
export type TraderPeriod = "24h" | "7d" | "all";
export type PeopleSorting = Readonly<{ by: PeopleSort; order: SortOrder }>;

const HOLDER_SORTS: Readonly<Partial<Record<PeopleSort, string>>> = {
  value: "value", share: "balance", profit: "profit", buy: "avg_buy", held: "held_since", lately: "last_action",
};
const TRADER_SORTS: Readonly<Partial<Record<PeopleSort, string>>> = { profit: "profit", bought: "bought", sold: "sold" };
export const HOLDER_SORTABLE = new Set(Object.keys(HOLDER_SORTS) as PeopleSort[]);
export const TRADER_SORTABLE = new Set(Object.keys(TRADER_SORTS) as PeopleSort[]);

/** The longest held is the one that began first. */
const flipped = (by: PeopleSort, order: SortOrder) => by === "held" ? (order === "desc" ? "asc" : "desc") : order;

/** `following`: only the people the viewer follows, which only the viewer's own read can say. */
type Among = Readonly<{ following?: boolean }>;

function peoplePath(launchId: string, list: "holders" | "traders", asked: Readonly<Record<string, string | undefined>>, { following }: Among): string {
  const params = new URLSearchParams(Object.entries(asked).filter((entry): entry is [string, string] => entry[1] !== undefined));
  const path = following ? FOLLOWING_PAD_PATHS[list].replace(":launch_id", launchId) : `${MARKET_ROUTE_PREFIX}/pads/coins/${launchId}/${list}`;
  return `${path}?${params}`;
}

/** The address leaves out every choice that is the usual one, so all tabs that look at the same page share its answer. */
export function holdersPath(launchId: string, { by, order }: PeopleSorting, { pnl, trend, snipers }: HolderFilter, offset: number, limit: number, among: Among = {}): string {
  return peoplePath(launchId, "holders", {
    trend: trend === "any" ? undefined : trend, label: snipers ? "sniper" : undefined,
    sort: HOLDER_SORTS[by] ?? "value", order: flipped(by, order) === "asc" ? "asc" : undefined, pnl: pnl === "all" ? undefined : pnl,
    limit: String(limit), offset: offset ? String(offset) : undefined,
  }, among);
}

export function tradersPath(launchId: string, { by, order }: PeopleSorting, period: TraderPeriod, offset: number, limit: number, wallet?: string, among: Among = {}): string {
  return peoplePath(launchId, "traders", {
    period, sort: TRADER_SORTS[by] ?? "profit", order: order === "asc" ? "asc" : undefined,
    limit: String(limit), offset: offset ? String(offset) : undefined, wallet,
  }, among);
}

/** How long a tab leaves a server alone that cannot answer these reads yet, and uses the older ones. */
const REST_MS = 600_000;
/** Until when, by coin and list. */
const resting = new Map<string, number>();

/** One page of the coin's people, or null from a server that does not know the read, its order or its totals yet. */
async function readPeople<Schema extends z.ZodType>(path: string, schema: Schema, signal: AbortSignal, request: typeof fetch): Promise<z.infer<Schema> | null> {
  // What this address is about, whichever page or order of it: a wallet's own read is one list with every other's.
  const list = path.split("?")[0]!.replace(/\/wallets\/.*/, "/wallets");
  if (Date.now() < (resting.get(list) ?? 0)) return null;
  const response = await request(path, { credentials: "same-origin", headers: { accept: "application/json" }, signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]) });
  if (response.ok) {
    const page = schema.safeParse(await response.json());
    if (page.success) return page.data;
  } else if (!(await noSuchRead(response))) throw httpError(response.status, "The list");
  resting.set(list, Date.now() + REST_MS);
  return null;
}

/** The same lists with only the people the viewer follows, by the viewer's own read. Everybody's list never stands in for it. */
async function readFollowed<Page>(path: string, schema: SocialResponseBody<Page>, signal: AbortSignal, getAccessToken: TokenSource): Promise<Page> {
  const turn = readerTurn(), answer = await callSocialApi({ getAccessToken, signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]) }, path, { method: "GET" }, schema);
  // An answer to the reader before this one says nothing about theirs.
  const late = readerTurn() !== turn;
  if (answer.status !== "ok") throw late ? new Error("Could not load") : followedFailure(answer);
  // A session that works again can be refused again, and that ends what it was told once more.
  if (!late) readerAnswered(true);
  return answer.body;
}
export const readFollowedHolders = (path: string, signal: AbortSignal, getAccessToken: TokenSource) => readFollowed(path, padHoldersSchema, signal, getAccessToken);
export const readFollowedTraders = (path: string, signal: AbortSignal, getAccessToken: TokenSource) => readFollowed(path, padTradersSchema, signal, getAccessToken);

/** One wallet as a holder of the coin: `wallet` is null when it never was one. */
export const readHolder = (launchId: string, address: string, signal: AbortSignal, request: typeof fetch = gatedFetch) =>
  readPeople(`${MARKET_ROUTE_PREFIX}/pads/coins/${launchId}/wallets/${address}`, padWalletSchema, signal, request);

export const readHolders = (path: string, signal: AbortSignal, request: typeof fetch = gatedFetch) => readPeople(path, padHoldersSchema, signal, request);
export const readTraders = (path: string, signal: AbortSignal, request: typeof fetch = gatedFetch) => readPeople(path, padTradersSchema, signal, request);

/** For a test that reads twice from servers that differ. */
export function askAgain() { resting.clear(); }

type Units = Readonly<{ symbol?: string; decimals: number | null | undefined }>;

function amountText(atoms: string, { symbol, decimals }: Units): string | null {
  return decimals == null ? null : atomsGrouped(BigInt(atoms), decimals) + (symbol ? " " + symbol : "");
}

/** The last thing it did, as far as that is known: part of a history cannot say that a buy was the first, or a sale the last. */
function lastAction({ last_action: action, history_known: known, balance }: PadHolder | PadTrader): PersonRow["action"] {
  if (action === null) return null;
  if (!known) return action === "sell_part" || action === "sell_all" ? "sell" : "buy";
  return action === "sell_all" && balance !== "0" ? "sell_part" : action;
}

/**
 * Every figure over a wallet's whole history is left out when a part of it is not known. Each row says what the wallet did,
 * its last trade at least, so it names only somebody who had the wallet all along.
 */
function fromPad(row: PadHolder | PadTrader, units: Units) {
  const known = row.history_known;
  return {
    key: row.address, wallet: row.address, profile: null, namedFrom: "launch" as const, tags: walletTags(row.labels), service: row.service,
    amount: amountText(row.balance, units),
    profitUsd: known ? row.profit_usd : null, profitBps: known && row.profit_bps !== null ? Number(row.profit_bps) : null,
    partial: !known, boughtUsd: known ? row.bought_usd : null, soldUsd: known ? row.sold_usd : null, buyCapUsd: known ? row.avg_buy_market_cap_usd : null,
    action: lastAction(row), actionMs: row.last_action_ms,
  };
}

export function padHolderRow(row: PadHolder, rank: number | null, units: Units): PersonRow {
  return {
    ...fromPad(row, units), rank, valueUsd: row.value_usd, shareBps: row.share_bps === null ? null : Number(row.share_bps),
    // Only a whole history can say that somebody never bought.
    received: row.bought === "0" && row.balance !== "0" && row.history_known,
    sellCapUsd: null, heldSinceMs: row.history_known ? row.held_since_ms : null, heldBps: null,
  };
}

/** The part of all it bought that is left. Nothing is only what the balance says is nothing, and a part of an unknown whole is not told. */
function heldOf({ balance, held_bps: bps, history_known: known }: PadTrader): number | null {
  if (balance === "0") return 0;
  return known && bps !== null ? Math.max(1, Number(bps)) : null;
}

/** Whether a holder looked up by itself belongs in the list under its filter. What is not known of it keeps it out. */
export function passes({ profit_usd: profit, history_known: known, trend, labels }: PadHolder, filter: HolderFilter): boolean {
  const made = known && profit !== null ? Number(profit) : null;
  return (filter.pnl === "all" || (made !== null && (filter.pnl === "profit" ? made > 0 : made < 0)))
    && (filter.trend === "any" || trend === filter.trend) && (!filter.snipers || labels.includes("sniper"));
}

export function padTraderRow(row: PadTrader, units: Units): PersonRow {
  return {
    ...fromPad(row, units), rank: row.rank, valueUsd: null, shareBps: null, received: false,
    sellCapUsd: row.history_known ? row.avg_sell_market_cap_usd : null, heldSinceMs: null, heldBps: heldOf(row),
  };
}

export const UNKNOWN_PERSON = {
  service: null, amount: null, valueUsd: null, shareBps: null, profitUsd: null, profitBps: null, received: false, partial: false, boughtUsd: null,
  soldUsd: null, buyCapUsd: null, sellCapUsd: null, heldSinceMs: null, heldBps: null, action: null, actionMs: null,
} as const;

/** A holder known only from the coin's wallet map: how much it holds, at the page's market cap. */
export function mappedHolderRow({ address, balance, shareBps }: GroupedWallet, supply: bigint, cap: number | undefined, units: Units): PersonRow {
  const worth = cap && supply > 0n ? divideExact(multiplyExact(exactDecimal(String(cap))!, { n: balance, scale: 0 }), { n: supply, scale: 0 }) : null;
  return { ...UNKNOWN_PERSON, key: address, wallet: address, profile: null, rank: null, shareBps, valueUsd: worth && exactText(worth), amount: amountText(String(balance), units) };
}

/** An account that shows its portfolio, by name; anybody else by wallet. */
function actorOf(actor: HomeHolderPosition["actor"], wallet: string | null) {
  return actor.type === "account"
    ? { key: actor.callsign, wallet, profile: { callsign: actor.callsign, avatarUrl: actor.avatar_url } }
    : { key: actor.address, wallet: actor.address, profile: null };
}

/** Held for something, though it rounds to no cents. */
const heldUsd = (usd: string | null, balance: string) => usd !== null && Number(usd) === 0 && balance !== "0" ? "0.001" : usd;

/** A holder of a coin nobody launched here, whose holders Blast's own server counts. It names whom it may; a wallet without a name stays one. */
export function countedHolderRow(row: HomeHolderPosition, rank: number, supply: MarketCapSupply | null | undefined, units: Units): PersonRow {
  const profit = row.basis_complete ? row.pnl_usd : null;
  return {
    ...UNKNOWN_PERSON, ...actorOf(row.actor, row.holder_wallet ?? null), namedFrom: "listed", rank, service: row.service ?? null, amount: amountText(row.balance, units),
    valueUsd: heldUsd(row.value_usd, row.balance), shareBps: row.share_bps, profitUsd: profit,
    profitBps: profit !== null && row.pnl_multiple !== null ? Math.round((Number(row.pnl_multiple) - 1) * 10_000) : null,
    received: row.bought_usd != null && row.first_buy_ms === null, boughtUsd: row.bought_usd ?? null,
    buyCapUsd: marketCapRate(row.average_buy_usd, supply?.atoms, supply?.decimals),
  };
}

type RankedTrader = NonNullable<NonNullable<HomeHoldersPage["insights"]>["public_traders"]>[number];

/** The older all-time ranking: it knows what is still held only in dollars, and names whom it may. A wallet without a name traded before it was linked or shared. */
export function rankedTraderRow(row: RankedTrader, rank: number): PersonRow {
  const bought = Number(row.bought_usd);
  return {
    ...UNKNOWN_PERSON, ...actorOf(row.actor, null), namedFrom: "never", rank, valueUsd: row.holding_usd, profitUsd: row.pnl_usd,
    profitBps: bought > 0 ? Math.round(Number(row.pnl_usd) / bought * 10_000) : null, boughtUsd: row.bought_usd, soldUsd: row.sold_usd,
  };
}

/** What every page of a launch's holders answers, so its columns stand before the first row does. */
export const LAUNCH_FACTS: PeopleFacts = { profit: true, buy: true, held: true, lately: true };
