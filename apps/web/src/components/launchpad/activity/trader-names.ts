"use client";

import { useQueries } from "@tanstack/react-query";
import { traderProfileKey, type TraderProfile, type TraderProfileRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { retryOnce } from "#web/lib/query/client.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useInspection } from "./trade-view.ts";
import { CLOCKS_MS, dropTakenBack, loadFace, TRADER_NAMES_QUERY, TRADER_PROFILES_QUERY } from "./trader-profiles.ts";

/**
 * Who a wallet may be called, wherever the page has only its address: in an open trader's panel and its marks on the
 * chart, in a search, in Holders, Top traders and Dev, and beside a vesting. Only the server says, and for a moment:
 * - what a wallet holds now stands under the name it has now (`useNamesNow`);
 * - what it did stands under the name it had then: one trade by its own time (`useTradeNames`), and all it ever did in
 *   the coin only if the name was there when the coin launched (`useLaunchNames`).
 * A trade from before somebody linked its wallet or shared it is never said to be theirs, and a name taken back goes with
 * the first answer without it (`dropTakenBack`). Whatever is not known shows the address.
 */

/** A name changes rarely, and one taken back must not stay: every name on screen is asked for again this often. */
export const NAME_MS = 300_000;
const again = (query: Parameters<typeof pollInterval>[1]) => pollInterval(NAME_MS, query);

type Read = Readonly<{ pending: boolean; failed: boolean; retry: () => void }>;
type Names<Key> = Read & Readonly<{ /** Null: nobody is named, or it is not known. */ nameOf: (key: Key) => TraderProfile | null }>;

const readOf = (reads: readonly Readonly<{ isPending: boolean; isError: boolean; refetch: () => unknown }>[]): Read => ({
  pending: reads.some(read => read.isPending), failed: reads.some(read => read.isError), retry: () => reads.forEach(read => { if (read.isError) void read.refetch(); }),
});

async function nameAt(trader: TraderProfileRequest) {
  return (await loadFace(trader))[traderProfileKey(trader)] ?? null;
}

function useNamesAt(trades: readonly TraderProfileRequest[]) {
  const client = useAppQueryClient();
  const asks = [...new Map(trades.map(trader => [traderProfileKey(trader), trader])).values()];
  // Whoever loses a name loses it for their newest trade too, and that answer ends the earlier ones: it alone is asked again.
  const newest = new Map<string, number>();
  for (const { address, timestampMs } of asks) newest.set(address, Math.max(timestampMs, newest.get(address) ?? 0));
  const reads = useQueries({ queries: asks.map(trader => ({
    queryKey: [TRADER_NAMES_QUERY, traderProfileKey(trader)],
    queryFn: async () => {
      const profile = await nameAt(trader);
      dropTakenBack(client, { [traderProfileKey(trader)]: profile });
      return profile;
    },
    staleTime: NAME_MS, gcTime: NAME_MS, retry: retryOnce, refetchOnWindowFocus: false, refetchInterval: newest.get(trader.address) === trader.timestampMs && again,
  })) }, client);
  const answers = new Map(asks.map((trader, i) => [traderProfileKey(trader), reads[i]]));
  return {
    ...readOf(reads), nameOf: (trader: TraderProfileRequest) => answers.get(traderProfileKey(trader))?.data ?? null,
    /** When that was answered. It says nothing of what came later. */
    answeredAt: (trader: TraderProfileRequest) => answers.get(traderProfileKey(trader))?.dataUpdatedAt ?? 0,
  };
}

/** The names wallets have now, for what they hold now. Null: nobody shows trades with it, or it is not known (`known`). */
export function useNamesNow(wallets: readonly string[]): Names<string> & Readonly<{ known: (wallet: string) => boolean }> {
  const client = useAppQueryClient();
  const reads = useQueries({ queries: wallets.map(address => ({
    queryKey: [TRADER_PROFILES_QUERY, "person", address],
    queryFn: async () => {
      const trader = { address, timestampMs: Date.now() }, profile = await nameAt(trader);
      dropTakenBack(client, { [traderProfileKey(trader)]: profile });
      return profile;
    },
    staleTime: NAME_MS, gcTime: NAME_MS, retry: false, refetchOnWindowFocus: false, refetchInterval: again,
  })) }, client);
  const answers = new Map(wallets.map((wallet, i) => [wallet, reads[i]]));
  return { ...readOf(reads), nameOf: wallet => answers.get(wallet)?.data ?? null, known: wallet => answers.get(wallet)?.isSuccess === true };
}

/**
 * The names that may stand over all that a wallet ever did in the page's coin: whoever had it when the coin launched made
 * every trade under that name. Where the launch is not known, nobody's.
 */
export function useLaunchNames(wallets: readonly string[]): Names<string> & Readonly<{ /** Whether a trade at this moment is under that name. */ covers: (wallet: string, timestampMs: number) => boolean }> {
  const at = useInspection()?.launchedMs ?? null;
  const { nameOf, answeredAt, ...read } = useNamesAt(at === null ? [] : [...new Set(wallets)].map(address => ({ address, timestampMs: at })));
  const named = (address: string) => at === null ? null : nameOf({ address, timestampMs: at });
  return { ...read, nameOf: named, covers: (address, timestampMs) => named(address) !== null && timestampMs < answeredAt({ address, timestampMs: at! }) - CLOCKS_MS };
}

type NamedTrade = Readonly<{ wallet: string | null; timestampMs: number; /** Already told with the trade. */ profile?: Omit<TraderProfile, "sharesPortfolio"> | null }>;

/**
 * Who the server says made each of these trades. One question answers for all that a wallet named since the launch did
 * until it was asked. Any other trade is asked about by itself, a newer one too: its trader may have taken the name back.
 */
export function useTradeNames(trades: readonly NamedTrade[]): Readonly<{ callsignOf: (trade: NamedTrade) => string | null }> & Read {
  const unsaid = trades.flatMap(({ wallet, timestampMs, profile }) => wallet && !profile ? [{ address: wallet, timestampMs }] : []);
  const launch = useLaunchNames(unsaid.map(({ address }) => address));
  const each = useNamesAt(launch.pending ? [] : unsaid.filter(({ address, timestampMs }) => !launch.covers(address, timestampMs)));
  const nameOf = (address: string, timestampMs: number) => launch.covers(address, timestampMs) ? launch.nameOf(address) : each.nameOf({ address, timestampMs });
  return {
    callsignOf: ({ wallet, timestampMs, profile }) => (profile ?? (wallet ? nameOf(wallet, timestampMs) : null))?.callsign ?? null,
    pending: launch.pending || each.pending, failed: each.failed, retry: each.retry,
  };
}
