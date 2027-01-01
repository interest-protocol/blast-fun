"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { subscribeTapeNames, tapeNamesNow, wantTapeName } from "#web/components/social/buy-alerts/tape-names.ts";
import { loadTraderName, TraderNameMissing } from "#web/components/social/buy-alerts/trader-name-read.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { skipToken, useQueries, useQuery, type Query, type QueryClient } from "@tanstack/react-query";
import { isVenueSwap, type ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import {
  ACTIVITY_ID_PATTERN, RECENT_TRADES_LIMIT, TRADER_PROFILES_LIMIT, traderProfileKey, traderProfilesPath, traderProfilesSchema, traderProfilesWithReturnsSchema,
  type TraderProfile, type TraderProfileRequest, type TraderProfiles, type TraderProfilesWithReturns,
} from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { pageReader, readerAnswered, readerTurn, whenReaderChanges } from "#web/components/social/page-reader.ts";
import { callSocialApi, type SocialResponseBody } from "#web/components/social/social-api.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { batched } from "#web/lib/batched.ts";
import { scheduleDelay } from "#web/lib/schedule-delay.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useLiveListening } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { NAME_MS, useSure } from "./name-age.ts";
import type { Who } from "./who-shows.ts";
import { recentTrades } from "./recent-trades";
import { listDisplay, type ListState } from "./activity-model";

const EMPTY: TraderProfilesWithReturns = { profiles: {}, sellReturns: {} };
/** The query key prefix of the trade list's profile lookup; the chart's people read its answers. */
export const TRADER_PROFILES_QUERY = "trader-profiles";

export async function loadTraderProfiles(traders: readonly TraderProfileRequest[], signal: AbortSignal, request: typeof fetch = gatedFetch): Promise<TraderProfiles> {
  return (await loadTradeDetails(traders, signal, request)).profiles;
}

export function traderQueryKey(trader: TraderProfileRequest) {
  return [TRADER_PROFILES_QUERY, "trade", traderProfileKey(trader)];
}

function oneAnswer(trader: TraderProfileRequest, answers: TraderProfiles): TraderProfiles {
  const key = traderProfileKey(trader);
  return { [key]: answers[key] ?? null };
}

/** A trade this new is still on every open page at once, and an ask by wallet is one read per page: it waits. */
export const FRESH_TRADE_MS = 60_000;
/** On a busy coin the next trades come within this time, and go in the same read. */
const SHARE_READ_MS = 4_000;
const ASK_AGAIN_MS = 4_000;

/**
 * Rows that come into view together share reads. One read takes `RECENT_TRADES_LIMIT` traders at most. It names the
 * wallets, so no two tabs share its answer: a fresh trade, or a swap that may be asked for only now (`useMayAsk`), waits
 * a little for the next ones.
 */
const loadTrader = batched(RECENT_TRADES_LIMIT, async (traders: readonly TraderProfileRequest[]) => {
  const answers = await loadTraderProfiles(traders, AbortSignal.timeout(15_000));
  return (trader) => oneAnswer(trader, answers);
}, ({ timestampMs }) => Date.now() - timestampMs < FRESH_TRADE_MS + SHARE_READ_MS ? SHARE_READ_MS : 0);

/** The server names fewer traders in one read than the chart asks for: an older one, from before `TRADER_PROFILES_LIMIT`. */
class TooManyTraders extends Error {}

/** Once a server refused a full read, this tab asks in the size every server takes. */
let refusesMany = false;

const loadFaceInFours = batched(RECENT_TRADES_LIMIT, async (traders: readonly TraderProfileRequest[]) => {
  const answers = await loadTraderProfiles(traders, AbortSignal.timeout(15_000));
  refusesMany = true;
  return (trader) => oneAnswer(trader, answers);
});

async function readFaces(traders: readonly TraderProfileRequest[]) {
  if (refusesMany) return loadFaceInFours;
  try {
    const answers = await loadTraderProfiles(traders, AbortSignal.timeout(15_000));
    return (trader: TraderProfileRequest) => oneAnswer(trader, answers);
  } catch (error) {
    if (error instanceof TooManyTraders) return loadFaceInFours;
    throw error;
  }
}

export const loadFace = batched(TRADER_PROFILES_LIMIT, readFaces);

/** Trades under a name keep arriving on a busy coin, and what may stand beside each is this reader's own question. */
const ASK_EVERY_MS = 15_000;
/** `loadFace` on a clock: the first ask goes at once, and those after it together, this long after the last read however many wait. */
const clock = () => batched(TRADER_PROFILES_LIMIT, readFaces, undefined, ASK_EVERY_MS);
let onClock = clock();
export const loadFaceOnClock = (trader: TraderProfileRequest) => onClock(trader);
/** For a test that asks twice. */
export function askFacesAgain() { onClock = clock(); }

/** After a failed read a moving chart must not send it again and again. */
const FAILED_REST_MS = 60_000;
/** Until when each tab's cache asks no chart names, after a failure. */
const resting = new WeakMap<QueryClient, number>();

/**
 * Asks who the traders on a chart are, all in one read, and leaves the answers where the trade list keeps its own, so
 * neither asks for what the other knows. A failed read changes nothing on the page. `named`: these wallets have a name
 * now, so an older trade answered without one leaves none of them out.
 */
export function askTraderNames(client: QueryClient, traders: readonly TraderProfileRequest[], named = false): void {
  if (Date.now() < (resting.get(client) ?? 0)) return;
  const nameless = named ? NO_WALLETS : namelessWallets(client);
  for (const trader of traders) {
    if (nameless.has(trader.address.toLowerCase())) continue;
    client.fetchQuery({ queryKey: traderQueryKey(trader), queryFn: () => loadFace(trader), staleTime: NAME_MS / 2, gcTime: Infinity, retry: false })
      .catch((error: unknown) => { if (!(error instanceof OtherReader)) resting.set(client, Date.now() + FAILED_REST_MS); });
  }
}

const NO_WALLETS: ReadonlySet<string> = new Set();

/** Wallets some read answered without a name. */
function namelessWallets(client: QueryClient): ReadonlySet<string> {
  const wallets = new Set<string>();
  for (const { state } of client.getQueryCache().findAll({ queryKey: [TRADER_PROFILES_QUERY] })) {
    const { data } = state as { data?: TraderProfiles | Batch };
    const profiles = data && ("positions" in data || "sellReturns" in data) ? (data as Batch).profiles : data as TraderProfiles | undefined;
    for (const [key, profile] of Object.entries(profiles ?? {})) if (!profile) wallets.add(key.slice(0, key.lastIndexOf(":")).toLowerCase());
  }
  return wallets;
}

/** The query key prefix of the names in `trader-names.ts`. */
export const TRADER_NAMES_QUERY = "trader-names";

/** The server's clock and the viewer's may differ by this much. */
export const CLOCKS_MS = 60_000;

/** The names one cached answer gives, by wallet and time: a map of them, or the one its own key asks about, which for the name a wallet has now is when it was read. */
function namesIn({ queryKey: [kind, what, wallet], state: { data, dataUpdatedAt } }: Query): readonly (readonly [string, TraderProfile | null])[] {
  if (kind !== TRADER_NAMES_QUERY && what !== "person") return Object.entries((data ?? {}) as TraderProfiles);
  return [[kind === TRADER_NAMES_QUERY ? String(what) : `${String(wallet)}:${dataUpdatedAt - CLOCKS_MS}`, (data ?? null) as TraderProfile | null]];
}

/**
 * Ends the names one cached answer gives a wallet's trades until `at`, and with `later` those after it too, where they
 * are not the one it had then. Up to a time it was nobody's they are nobody's. Whose any other is now has to be asked,
 * and is not known until that is answered: no answer in a map of them, and one without a time for a single name.
 */
function takeBack(client: QueryClient, query: Query, wallet: string, at: number, profile: TraderProfile | null, later: boolean) {
  const names = namesIn(query), until = later ? Infinity : at;
  // Its own answer is on the way.
  if (query.state.fetchStatus === "fetching" || !names.some(([ask, named]) => named && named.callsign !== profile?.callsign && ask.startsWith(wallet) && Number(ask.slice(wallet.length)) <= until)) return;
  if (!query.getObserversCount()) { client.getQueryCache().remove(query); return; }
  const nobody = profile === null && names.every(([ask]) => Number(ask.slice(wallet.length)) <= at);
  if (query.queryKey[1] === "trade") client.setQueryData(query.queryKey, nobody ? Object.fromEntries(names.map(([ask]) => [ask, null])) : {});
  else client.setQueryData(query.queryKey, null, nobody ? undefined : { updatedAt: 0 });
  if (!nobody || query.queryKey[1] === "person") void client.invalidateQueries({ queryKey: query.queryKey, exact: true });
}

/** Takes what lets a person's name stand beside what they hold off one cached answer, whichever wallet of theirs it is about. It stays as old as it was. */
function stopSharing(client: QueryClient, query: Query, callsign: string) {
  const names = namesIn(query), shares = ([, named]: (typeof names)[number]) => named?.callsign === callsign && named.sharesPortfolio === true;
  if (!names.some(shares)) return;
  const kept = names.map(entry => [entry[0], shares(entry) ? { ...entry[1]!, sharesPortfolio: false } : entry[1]] as const);
  client.setQueryData(query.queryKey, query.queryKey[1] === "trade" ? Object.fromEntries(kept) : kept[0]![1], { updatedAt: query.state.dataUpdatedAt });
}

/**
 * A wallet has one name from some moment on, so an answer of nobody, or of somebody else, also ends the name its earlier
 * trades were given: those answers go, or change where they are on screen. Whether they show their portfolio is a fact of
 * today and of all their wallets, whatever was asked about: once an answer says they don't, none says they do. An answer that takes back the name
 * it gave before says that the wallet was linked again since, or shared again: from when is not known, so the names of its
 * later trades go too, until each is asked again.
 */
export function dropTakenBack(client: QueryClient, answers: TraderProfiles): void {
  const cache = client.getQueryCache();
  const known = [[TRADER_PROFILES_QUERY, "trade"], [TRADER_PROFILES_QUERY, "person"], [TRADER_NAMES_QUERY]].flatMap(queryKey => cache.findAll({ queryKey }));
  for (const [key, profile] of Object.entries(answers)) {
    const split = key.lastIndexOf(":"), wallet = key.slice(0, split + 1), until = Number(key.slice(split + 1));
    const changed = known.some(query => namesIn(query).some(([ask, named]) => ask === key && named && named.callsign !== profile?.callsign));
    for (const query of known) {
      if (profile?.sharesPortfolio === false) stopSharing(client, query, profile.callsign);
      takeBack(client, query, wallet, until, profile, changed);
    }
  }
}

/**
 * Who somebody is depends on who asks: people who blocked each other are nobody to each other. So once another reader
 * takes the page over, or the server refuses their session, no name stands, and those on screen are asked for again.
 */
function forgetNames(client: QueryClient): void {
  const cache = client.getQueryCache();
  for (const queryKey of [[TRADER_PROFILES_QUERY], [TRADER_NAMES_QUERY], ["coin-dev-profile"], ["vesting", "public-names"]]) for (const query of cache.findAll({ queryKey })) {
    if (!query.getObserversCount()) { cache.remove(query); continue; }
    const [kind, what] = query.queryKey, map = kind === "vesting" || what === "trade";
    client.setQueryData(query.queryKey, map ? {} : kind === TRADER_PROFILES_QUERY && what !== "person" ? EMPTY : null, { updatedAt: 0 });
    void client.invalidateQueries({ queryKey: query.queryKey, exact: true });
  }
}
whenReaderChanges(forgetNames);

type TradeOfTrader = Pick<ActivityRow, "actor" | "timestampMs" | "kind" | "position">;

function traderOf({ actor, timestampMs }: TradeOfTrader): TraderProfileRequest {
  return { address: actor ?? "", timestampMs };
}

/** A server a few seconds behind has no row for a new trade yet. That says "not yet", so it is asked once more. */
async function nameOfTrade(position: string) {
  const ask = () => loadTraderName(position, AbortSignal.timeout(15_000));
  try {
    return await ask();
  } catch (error) {
    if (!(error instanceof TraderNameMissing)) throw error;
  }
  await new Promise<void>((resolve) => scheduleDelay(resolve, ASK_AGAIN_MS));
  return ask();
}

/**
 * Who made one trade. A curve trade is asked for by its position: one address in every tab, which the edge answers, so
 * the server reads each trade once however many tabs show it. The server has no such row for a pool's swap, and may
 * have none for a curve trade: those are asked for by wallet, which no two tabs share.
 */
export async function loadTraderOfTrade(trade: TradeOfTrader): Promise<TraderProfiles> {
  const trader = traderOf(trade);
  if (isVenueSwap(trade) || !ACTIVITY_ID_PATTERN.test(trade.position)) return loadTrader(trader);
  try {
    const answer = await nameOfTrade(trade.position);
    return { [traderProfileKey(trader)]: answer && "profile" in answer ? answer.profile : answer };
  } catch (error) {
    if (error instanceof TraderNameMissing) return loadTrader(trader);
    throw error;
  }
}

/**
 * Whether a row in view may ask who made its trade. A pool's swap is asked for by wallet, so every tab sends its own
 * read: it waits until the swap is a minute old. On a busy coin it has left the screen by then.
 */
function useMayAsk(trade: TradeOfTrader, seen: boolean): boolean {
  const { timestampMs } = trade;
  const [due, setDue] = useState(() => !isVenueSwap(trade) || Date.now() - timestampMs >= FRESH_TRADE_MS);
  useEffect(() => {
    if (seen && !due) return scheduleDelay(() => setDue(true), timestampMs + FRESH_TRADE_MS - Date.now());
  }, [seen, due, timestampMs]);
  return seen && due;
}

/**
 * Who made one trade older than the newest few, asked for once, when its row is seen (`useMayAsk`). The answer is about
 * the trade's own time, so it stands for the visit. The chart reads it too (`TRADER_PROFILES_QUERY`), so a wallet has
 * one name in both places.
 */
export function useTraderProfile(row: TradeOfTrader, seen: boolean): TraderProfile | null | undefined {
  const trader = traderOf(row);
  const mayAsk = useMayAsk(row, seen);
  const client = useAppQueryClient();
  const { data } = useQuery({
    queryKey: traderQueryKey(trader),
    queryFn: async () => {
      const answer = await loadTraderOfTrade(row);
      dropTakenBack(client, answer);
      return answer;
    },
    enabled: mayAsk && row.actor !== null, staleTime: Infinity, retry: false,
  }, client);
  // One taken back has no answer until the next.
  return data?.[traderProfileKey(trader)];
}

const DETAILS: SocialResponseBody<TraderProfilesWithReturns> = { safeParse: body => {
  const enriched = traderProfilesWithReturnsSchema.safeParse(body);
  if (enriched.success) return enriched;
  const { success, data } = traderProfilesSchema.safeParse(body);
  return success ? { success, data: { profiles: data, sellReturns: {} } } : { success };
} };

/** The answer was for whoever read the page before. */
class OtherReader extends Error {}

/**
 * One bounded read for names and sell results, under the reader's own session (`forgetNames`). An answer that comes after
 * they changed, or were refused, changes nothing. An older API rejects the optional cursor.
 */
export async function loadTradeDetails(traders: readonly TraderProfileRequest[], signal: AbortSignal, request: typeof fetch = gatedFetch): Promise<TraderProfilesWithReturns> {
  const getAccessToken = await pageReader(signal), turn = readerTurn();
  const ask = async (of: readonly TraderProfileRequest[]) => {
    const answer = await callSocialApi({ getAccessToken, signal, fetch: request }, traderProfilesPath(of), { method: "GET" }, DETAILS);
    if (readerTurn() !== turn) throw new OtherReader("Another reader");
    return answer;
  };
  const positions = new Set(traders.flatMap(({ position }) => position ? [position] : []));
  let answer = await ask(traders);
  if (answer.httpStatus === 400 && positions.size) answer = await ask(traders.map(({ address, timestampMs }) => ({ address, timestampMs })));
  if (answer.httpStatus === 401 || answer.status === "ok") readerAnswered(answer.status === "ok");
  if (answer.httpStatus === 400 && traders.length > RECENT_TRADES_LIMIT) throw new TooManyTraders("Trader profiles refused");
  if (answer.status !== "ok") throw new Error("Trader profiles unavailable");
  const { profiles, sellReturns } = answer.body;
  if (Object.keys(sellReturns).some((position) => !positions.has(position))) throw new Error("Unexpected sell return");
  const expected = new Set(traders.map(traderProfileKey));
  if (Object.keys(profiles).length !== expected.size || Object.keys(profiles).some((key) => !expected.has(key))) throw new Error("Invalid trader profiles");
  return { profiles, sellReturns };
}

/**
 * The profile read's period: 15 s, or 60 s while the live screen listens and every shown trader has
 * an answer. Profiles change rarely; a new trader, or a failed read, is asked again within 15–18 s.
 */
export function profilesPollMs(listening: boolean, traders: readonly TraderProfileRequest[], answered: TraderProfiles | undefined): number {
  return listening && traders.every((trader) => answered?.[traderProfileKey(trader)] !== undefined) ? 60_000 : 15_000;
}

function traderRequest(row: ActivityRow): TraderProfileRequest[] {
  if (!row.actor) return [];
  const trader = { address: row.actor, timestampMs: row.timestampMs };
  return row.kind === "curve_sell" && ACTIVITY_ID_PATTERN.test(row.position)
    ? [{ ...trader, position: row.position }] : [trader];
}

type Batch = TraderProfilesWithReturns & { positions?: readonly string[] };

/** A socket fill can stay off the history page. Share the tape's paced read for that cursor. */
function useSellReturns(rows: readonly ActivityRow[], confirmed: ReadonlySet<string>, batch: Batch) {
  const sells = useMemo(() => rows.filter((row) => row.actor && row.kind === "curve_sell" && ACTIVITY_ID_PATTERN.test(row.position)), [rows]);
  const liveSells = useMemo(() => sells.filter(({ position }) => !confirmed.has(position)), [sells, confirmed]);
  const answered = new Set(batch.positions);
  const pending = sells.some(({ position }) => !answered.has(position));
  const tape = useSyncExternalStore(subscribeTapeNames, () => pending ? tapeNamesNow() : null, () => null);
  useEffect(() => {
    if (!tape?.naming) return;
    for (const { position, actor } of liveSells) {
      if (actor) wantTapeName(position, actor, undefined, true);
    }
  }, [liveSells, tape?.naming]);

  const sellReturns: TraderProfilesWithReturns["sellReturns"] = {};
  for (const { position, amounts } of sells) {
    // Bridge the transition to confirmed history until a batch covers this exact position.
    const live = answered.has(position) ? undefined : tape?.returns?.get(position);
    const result = batch.sellReturns[position] ?? live;
    if (result && result.proceedsAtoms === amounts.quote?.toString()) sellReturns[position] = result;
  }
  return sellReturns;
}

/**
 * One answer's names as they stand now: each by its trade's own answer, which the next one about that wallet changes or
 * ends wherever it was asked (`dropTakenBack`), and not known once that is too old (`useSure`), nobody's no less.
 */
function useStanding(client: QueryClient, profiles: TraderProfiles): TraderProfiles {
  const keys = Object.keys(profiles);
  const reads = useQueries({ queries: keys.map(key => ({ queryKey: [TRADER_PROFILES_QUERY, "trade", key], queryFn: skipToken as typeof skipToken | (() => Promise<TraderProfiles>) })) }, client);
  const sure = useSure(reads.map(read => read.dataUpdatedAt));
  return Object.fromEntries(keys.flatMap((key, i) => { const { data, dataUpdatedAt } = reads[i]!, who: Who = sure(dataUpdatedAt) ? data?.[key] : undefined; return who === undefined ? [] : [[key, who]]; }));
}

/** Keep a failed confirmed answer empty, including for cursors the tape still remembers. */
function useProfileBatch(launchId: string, active: boolean, traders: readonly TraderProfileRequest[]): Batch {
  const client = useAppQueryClient();
  const listening = useLiveListening();
  const query = useQuery({
    queryKey: [TRADER_PROFILES_QUERY, launchId, active],
    queryFn: async ({ signal }) => {
      const details = await loadTradeDetails(traders, AbortSignal.any([signal, AbortSignal.timeout(15000)]));
      // A new trade pushes the last of these down the list: it keeps its answer there, and is not asked for again.
      dropTakenBack(client, details.profiles);
      for (const trader of traders) client.setQueryData(traderQueryKey(trader), oneAnswer(trader, details.profiles));
      return { ...details, positions: traders.flatMap(({ position }) => position ?? []) };
    },
    enabled: active && traders.length > 0,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: (query) => pollInterval(profilesPollMs(listening, traders, query.state.status === "error" ? undefined : query.state.data?.profiles), query),
  }, client);
  const answer = active && !query.isError && query.data ? query.data : { ...EMPTY, positions: query.data?.positions };
  return { ...answer, profiles: useStanding(client, answer.profiles) };
}

/** Revalidate public profiles on the existing poll. Keep the last good answer while the next one is pending. */
export function useTraderProfiles(launchId: string, activity: ListState<ActivityRow>, enabled: boolean, shownRows?: readonly ActivityRow[], leaving?: ActivityRow | null): TraderProfilesWithReturns {
  const display = listDisplay(activity);
  const view = display.kind === "rows" && !display.stale ? display.view : null;
  const rows = shownRows ?? recentTrades(view?.rows ?? []);
  const confirmed = useMemo(() => new Set(view?.rows.map((row) => row.position)), [view]);
  const traders = rows.filter((row) => confirmed.has(row.position)).flatMap(traderRequest);
  const active = enabled && view !== null;
  const data = useProfileBatch(launchId, active, traders);
  const fresh = enabled && (view !== null || display.kind === "loading");
  const shown = leaving ? [...rows, leaving] : rows;
  const sellReturns = useSellReturns(fresh ? shown : [], confirmed, data);
  if (!fresh) return EMPTY;
  const visible = leaving && confirmed.has(leaving.position) ? [...traders, ...traderRequest(leaving)] : traders;
  const eligible = new Set(visible.map(traderProfileKey));
  return {
    profiles: Object.fromEntries(Object.entries(data.profiles).filter(([key]) => eligible.has(key))),
    sellReturns,
  };
}
