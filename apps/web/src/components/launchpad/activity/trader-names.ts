"use client";

import { useQueries } from "@tanstack/react-query";
import { traderProfileKey, type TraderProfile, type TraderProfileRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { retryOnce } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useInspection } from "./trade-view.ts";
import { loadFace } from "./trader-profiles.ts";

/**
 * Whether trades may stand under a name: in an open trader's panel, in a search for them and in Top traders. Only the
 * server says, trade by trade. A trade from before somebody linked its wallet or shared it is never said to be theirs.
 */

const NAME_MS = 300_000;
type Names<Key> = Readonly<{ /** Null: nobody is named, or it is not known. */ nameOf: (key: Key) => TraderProfile | null; pending: boolean; failed: boolean; retry: () => void }>;

function useNamesAt(asks: readonly TraderProfileRequest[]): Names<TraderProfileRequest> {
  const reads = useQueries({ queries: asks.map(trader => ({
    queryKey: ["trader-names", traderProfileKey(trader)],
    queryFn: async () => (await loadFace(trader))[traderProfileKey(trader)] ?? null,
    staleTime: NAME_MS, gcTime: NAME_MS, retry: retryOnce, refetchOnWindowFocus: false,
  })) }, useAppQueryClient());
  const names = new Map(asks.map((trader, i) => [traderProfileKey(trader), reads[i]?.data ?? null]));
  return {
    nameOf: trader => names.get(traderProfileKey(trader)) ?? null,
    pending: reads.some(read => read.isPending), failed: reads.some(read => read.isError), retry: () => reads.forEach(read => { if (read.isError) void read.refetch(); }),
  };
}

/**
 * The names that may stand over all that a wallet ever did in the page's coin: whoever had it when the coin launched made
 * every trade under that name. Where the launch is not known, nobody's.
 */
export function useLaunchNames(wallets: readonly string[]): Names<string> {
  const at = useInspection()?.launchedMs ?? null;
  const { nameOf, ...read } = useNamesAt(at === null ? [] : [...new Set(wallets)].map(address => ({ address, timestampMs: at })));
  return { ...read, nameOf: address => at === null ? null : nameOf({ address, timestampMs: at }) };
}

type NamedTrade = Readonly<{ wallet: string | null; timestampMs: number; /** Already told with the trade. */ profile?: Omit<TraderProfile, "sharesPortfolio"> | null }>;

/** Who the server says made each of these trades. A wallet named since the launch needs one question, any other one for each trade. */
export function useTradeNames(trades: readonly NamedTrade[]): Readonly<{ callsignOf: (trade: NamedTrade) => string | null }> & Omit<Names<never>, "nameOf"> {
  const unsaid = trades.flatMap(({ wallet, timestampMs, profile }) => wallet && !profile ? [{ address: wallet, timestampMs }] : []);
  const launch = useLaunchNames(unsaid.map(({ address }) => address));
  const each = useNamesAt(launch.pending ? [] : unsaid.filter(({ address }) => !launch.nameOf(address)));
  return {
    callsignOf: ({ wallet, timestampMs, profile }) => (profile ?? (wallet ? launch.nameOf(wallet) ?? each.nameOf({ address: wallet, timestampMs }) : null))?.callsign ?? null,
    pending: launch.pending || each.pending, failed: each.failed, retry: each.retry,
  };
}
