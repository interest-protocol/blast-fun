"use client";

import { useQueries, useQuery, type QueryClient } from "@tanstack/react-query";
import { traderProfileKey, type TraderProfile, type TraderProfileRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { retryOnce } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { askNameAgain, NAME_MS, useSure } from "./name-age.ts";
import { useInspection } from "./trade-view.ts";
import type { Who } from "./who-shows.ts";
import { CLOCKS_MS, dropTakenBack, loadFace, loadFaceOnClock, TRADER_NAMES_QUERY, TRADER_PROFILES_QUERY, traderQueryKey, useTraderProfile } from "./trader-profiles.ts";

/**
 * Who a wallet may be called, wherever the page has only its address: in an open trader's panel and its marks on the
 * chart, in a search, in Holders, Top traders and Dev, and beside a vesting. Only the server says, and for a moment:
 * - what a wallet holds now stands under the name it has now (`useNamesNow`);
 * - what it did stands under the name it had then: one trade by its own time (`useTradeNames`), and all it ever did in
 *   the coin only if the name was there when the coin launched, and still at the last thing it did (`useNamesThroughout`).
 * A trade from before somebody linked its wallet or shared it is never said to be theirs, and a name taken back goes with
 * the first answer without it (`dropTakenBack`). Whatever is not known shows the address, and so does whatever the server
 * has not said again for six minutes (`useSure`), whether the question was late or failed.
 */

/** Offline a name fails like any other read, so what waits for it can say so, and is asked for when the connection is back. The questions rest while the tab is hidden, so a return asks what is due. */
const ALWAYS = { networkMode: "always", refetchOnReconnect: true, refetchOnWindowFocus: true, refetchInterval: askNameAgain } as const;

type Read = Readonly<{ pending: boolean; failed: boolean; retry: () => void }>;
type Names<Key> = Read & Readonly<{ /** Null: nobody is named, or it is not known. */ nameOf: (key: Key) => TraderProfile | null }>;

const readOf = (reads: readonly Readonly<{ isPending: boolean; isError: boolean; refetch: () => unknown }>[]): Read => ({
  pending: reads.some(read => read.isPending), failed: reads.some(read => read.isError), retry: () => reads.forEach(read => { if (read.isError) void read.refetch(); }),
});

/** Reads that answer only together: a press reads the first one that failed again. */
export const together = (reads: readonly Read[]): Read => ({
  pending: reads.some(read => read.pending), failed: reads.some(read => read.failed),
  retry: () => reads.find(read => read.failed)?.retry(),
});

/** Reads a name again on the clock while the one before stands, and at once where nobody is known to have made the trade. */
const inTurn = (client: QueryClient): typeof loadFace => trader =>
  (client.getQueryState([TRADER_NAMES_QUERY, traderProfileKey(trader)])?.dataUpdatedAt ? loadFaceOnClock : loadFace)(trader);

async function nameAt(trader: TraderProfileRequest, load = loadFace) {
  return (await load(trader))[traderProfileKey(trader)] ?? null;
}

const nameThen = (client: QueryClient, trader: TraderProfileRequest, load = loadFace) => ({
  queryKey: [TRADER_NAMES_QUERY, traderProfileKey(trader)],
  queryFn: async () => {
    const profile = await nameAt(trader, load);
    dropTakenBack(client, { [traderProfileKey(trader)]: profile });
    return profile;
  },
  staleTime: NAME_MS, gcTime: NAME_MS, retry: retryOnce, ...ALWAYS,
});
const keptName = (client: QueryClient, trader: TraderProfileRequest) => client.getQueryData<TraderProfile | null>([TRADER_NAMES_QUERY, traderProfileKey(trader)]);

/**
 * A wallet's trades that are asked about again, for all of them: its newest, which loses the name with whoever loses it,
 * and its oldest under a name, which loses it when they unlink the wallet and link it again. Either ends the others' too.
 */
function edgesOf(client: QueryClient, asks: readonly TraderProfileRequest[]): ReadonlyMap<string, readonly TraderProfileRequest[]> {
  const edges = new Map<string, readonly [newest: TraderProfileRequest, oldest: TraderProfileRequest]>();
  for (const trader of [...asks].sort((a, b) => b.timestampMs - a.timestampMs)) {
    const [newest] = edges.get(trader.address) ?? [trader];
    if (newest === trader || keptName(client, trader)) edges.set(trader.address, [newest, trader]);
  }
  return edges;
}

function useNamesAt(trades: readonly TraderProfileRequest[]) {
  const client = useAppQueryClient();
  const asks = [...new Map(trades.map(trader => [traderProfileKey(trader), trader])).values()];
  const edges = edgesOf(client, asks), repeats = new Set([...edges.values()].flat());
  const reads = useQueries({ queries: asks.map(trader => ({
    ...nameThen(client, trader), ...(!repeats.has(trader) && { refetchInterval: false as const, refetchOnWindowFocus: false }),
  })) }, client);
  const answers = new Map(asks.map((trader, i) => [traderProfileKey(trader), reads[i]!]));
  const readMs = (trader: TraderProfileRequest) => answers.get(traderProfileKey(trader))?.dataUpdatedAt ?? 0;
  /** An answer stands as long as its own, or those that are asked again for it. */
  const stoodMs = (trader: TraderProfileRequest) => Math.max(readMs(trader), Math.min(...(edges.get(trader.address) ?? []).map(readMs)));
  const sure = useSure(asks.map(stoodMs));
  return {
    ...readOf(reads), nameOf: (trader: TraderProfileRequest) => { const name = answers.get(traderProfileKey(trader))?.data; return name && sure(stoodMs(trader)) ? name : null; },
    settled: (trader: TraderProfileRequest) => answers.get(traderProfileKey(trader))?.isPending === false,
    /** When that was answered. It says nothing of what came later. */
    answeredAt: readMs,
  };
}

const nameNow = (client: QueryClient, address: string) => ({
  queryKey: [TRADER_PROFILES_QUERY, "person", address],
  queryFn: async () => {
    const trader = { address, timestampMs: Date.now() }, profile = await nameAt(trader);
    dropTakenBack(client, { [traderProfileKey(trader)]: profile });
    return profile;
  },
  staleTime: NAME_MS, gcTime: NAME_MS, retry: false, ...ALWAYS,
});

/** The names wallets have now, for what they hold now. Null: nobody shows trades with it, or it is not known (`known`: it once was). */
export function useNamesNow(wallets: readonly string[]): Names<string> & Readonly<{ known: (wallet: string) => boolean; /** As `nameOf`, apart from nobody where it is not known. */ whoOf: (wallet: string) => Who }> {
  const client = useAppQueryClient();
  const reads = useQueries({ queries: wallets.map(address => nameNow(client, address)) }, client);
  const answers = new Map(wallets.map((wallet, i) => [wallet, reads[i]!])), sure = useSure(reads.map(read => read.dataUpdatedAt));
  const whoOf = (wallet: string): Who => { const read = answers.get(wallet); return read && sure(read.dataUpdatedAt) ? read.data : undefined; };
  return { ...readOf(reads), known: wallet => answers.get(wallet)?.data !== undefined, whoOf, nameOf: wallet => whoOf(wallet) ?? null };
}

/**
 * Whom a trade's own answer gave as its maker, a person or nobody, for as long as the server goes on saying so, and
 * whether they still show their portfolio. Undefined while that is not known. An account that is set up, or comes back,
 * may have a trade that was nobody's. The answer that a shared cache keeps does not say what they show, so that is asked
 * next, together with the other trades' (`inTurn`); the name stands meanwhile, without figures.
 */
export function useStillTheirs({ wallet, timestampMs }: NamedTrade, profile: Who, seen = true): Who {
  const client = useAppQueryClient(), trader = { address: profile !== undefined && wallet || "", timestampMs }, asks = trader.address !== "";
  const readMs = () => client.getQueryState(traderQueryKey(trader))?.dataUpdatedAt ?? 0;
  const { data, dataUpdatedAt } = useQuery({
    ...nameThen(client, trader, inTurn(client)), enabled: seen && asks,
    initialData: () => Date.now() - readMs() < NAME_MS ? profile : undefined,
    initialDataUpdatedAt: () => readMs() - (profile && profile.sharesPortfolio === undefined ? NAME_MS : 0),
  }, client);
  const sure = useSure([dataUpdatedAt]);
  if (!asks) return profile;
  return sure(dataUpdatedAt) ? data : undefined;
}

/** Who made the trade of a row in view. */
export function useRowTrader(row: Parameters<typeof useTraderProfile>[0], seen: boolean): Who {
  return useStillTheirs({ wallet: row.actor, timestampMs: row.timestampMs }, useTraderProfile(row, seen), seen);
}

type FirstDoing = Readonly<{ wallet: string; /** The first thing told of it, where that may be from before the coin's launch. */ firstMs?: number }>;

/**
 * The names that may stand over all that a wallet ever did in the page's coin: whoever had it when the coin launched made
 * every trade under that name. Where the launch is not known, nobody's.
 */
export const useLaunchNames = (wallets: readonly string[]) => useFirstNames(wallets.map(wallet => ({ wallet })));

function useFirstNames(doings: readonly FirstDoing[]): Names<string> & Readonly<{ /** Whether a trade at this moment is under that name. */ covers: (wallet: string, timestampMs: number) => boolean; settled: (wallet: string) => boolean }> {
  const at = useInspection()?.launchedMs ?? null;
  const asks = new Map(at === null ? [] : doings.map(({ wallet, firstMs = at }) => [wallet, { address: wallet, timestampMs: Math.min(at, firstMs) }]));
  const { nameOf, answeredAt, settled, ...read } = useNamesAt([...asks.values()]);
  const ask = <Answer,>(address: string, answer: (trader: TraderProfileRequest) => Answer, unasked: Answer) => { const trader = asks.get(address); return trader ? answer(trader) : unasked; };
  const named = (address: string) => ask(address, nameOf, null);
  return { ...read, nameOf: named, settled: address => ask(address, settled, true), covers: (address, timestampMs) => named(address) !== null && timestampMs < ask(address, answeredAt, 0) - CLOCKS_MS };
}

type Doings = FirstDoing & Readonly<{ /** Its newest trade that is told; null when none is. */ lastMs: number | null }>;

/**
 * The names that may stand over figures of all that a wallet did in the page's coin. A name read earlier says nothing of
 * a trade that came later, so that trade is asked about too: until the server says it is still theirs, nobody is named.
 * The name shows a portfolio only if neither answer says otherwise.
 */
export function useNamesThroughout(wallets: readonly Doings[]): Names<string> & Readonly<{ /** Whether the wallet's own answer is in, or will not come. */ settled: (wallet: string) => boolean }> {
  const launch = useFirstNames(wallets);
  const later = new Map(wallets.flatMap(({ wallet, lastMs }) => lastMs !== null && launch.nameOf(wallet) && !launch.covers(wallet, lastMs) ? [[wallet, { address: wallet, timestampMs: lastMs }]] : []));
  const last = useNamesAt([...later.values()]);
  return {
    ...together([launch, last]),
    nameOf: wallet => {
      const name = launch.nameOf(wallet), trade = later.get(wallet);
      if (!trade || !name) return name;
      const still = last.nameOf(trade);
      return still?.callsign === name.callsign ? { ...name, sharesPortfolio: name.sharesPortfolio && still.sharesPortfolio } : null;
    },
    settled: wallet => { const trade = later.get(wallet); return trade ? last.settled(trade) : launch.settled(wallet); },
  };
}

type NamedTrade = Readonly<{ wallet: string | null; timestampMs: number }>;

/**
 * Who the server says made each of these trades. One question answers for all that a wallet named since the launch did
 * until it was asked. Any other trade is asked about by itself, a newer one too: its trader may have taken the name back.
 * The name a list once drew beside a trade is no answer, for the same reason.
 */
export function useTradeNames(trades: readonly NamedTrade[]): Names<NamedTrade> {
  const asks = trades.flatMap(({ wallet, timestampMs }) => wallet ? [{ address: wallet, timestampMs }] : []);
  const launch = useLaunchNames(asks.map(({ address }) => address));
  const each = useNamesAt(launch.pending ? [] : asks.filter(({ address, timestampMs }) => !launch.covers(address, timestampMs)));
  return {
    nameOf: ({ wallet, timestampMs }) => !wallet ? null : launch.covers(wallet, timestampMs) ? launch.nameOf(wallet) : each.nameOf({ address: wallet, timestampMs }),
    pending: launch.pending || each.pending, failed: each.failed, retry: each.retry,
  };
}
