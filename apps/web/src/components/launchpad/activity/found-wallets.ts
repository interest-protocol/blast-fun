import { useQuery } from "@tanstack/react-query";
import { profileSales } from "#web/components/social/profile/profile-sales.ts";
import { createSearchClient } from "#web/components/social/search/search-client.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { dotSuiName, resolveSuiName } from "#web/lib/sui-address-input.ts";
import { SEARCH_WALLETS, wholeAddress } from "./pad-trades.ts";

/** The most people one half-typed name stands for: each is a read of the wallets they show. */
const PEOPLE = 3;

/** Part of an address, which only the rows themselves can answer. */
export const partOfAddress = (find: string) => /^(0x)?[0-9a-f]*((…|\.\.\.)[0-9a-f]*)?$/i.test(find.trim());

/** What was typed, as a name on Blast is written. */
const typedName = (find: string) => find.trim().toLowerCase().replace(/^@/, "");
/** Whether somebody's name is one that a search for it finds. */
export const goesBy = (callsign: string | null, find: string) => callsign !== null && callsign.includes(typedName(find));

type Search = Pick<ReturnType<typeof createSearchClient>, "search">;

type Found = Readonly<{ wallets: readonly string[]; /** By a name on Blast, which a trade must then stand under. An address or a `.sui` name is the wallet's own. */ byName: boolean }>;

/** The public wallets behind what was typed: an address, a `.sui` name, or a name on Blast, whole or in part. `cafe` may be either. */
export async function findWallets(find: string, search: Search, signal: AbortSignal): Promise<Found> {
  const address = wholeAddress(find);
  if (address) return { wallets: [address], byName: false };
  if (dotSuiName(find)) {
    const wallet = await resolveSuiName(find);
    return { wallets: wallet ? [wallet] : [], byName: false };
  }
  const name = typedName(find);
  if (name.length < 2 || name.startsWith("0x")) return { wallets: [], byName: false };
  const answer = await search.search(name, signal);
  if (!answer) throw new Error("Names could not load");
  const named = answer.people.filter(({ callsign }) => callsign.includes(name));
  const whole = named.filter(({ callsign }) => callsign === name);
  const pages = await Promise.all((whole.length ? whole : named.slice(0, PEOPLE)).map(({ callsign }) => profileSales(callsign, null, signal)));
  return { wallets: [...new Set(pages.flatMap(({ accountWallets, publicWallets }) => accountWallets ?? publicWallets ?? []))].slice(0, SEARCH_WALLETS), byName: true };
}

export type FoundWallets = Readonly<{ wallets: readonly string[]; pending: boolean; failed: boolean; retry: () => void; /** They were found, or are looked for, by a Blast name. */ byName: boolean; /** The name is nobody's that trades in the open. */ nobody: boolean }>;
const NO_WALLETS: readonly string[] = [];

export function useFoundWallets(find: string): FoundWallets {
  const client = useAppQueryClient();
  const term = find.trim();
  const read = useQuery({
    queryKey: [...queryKeys.search(term.toLowerCase()), "wallets"],
    queryFn: ({ signal }) => findWallets(term, createSearchClient(gatedFetch, Date.now, client), signal),
    enabled: term !== "", staleTime: 60_000, gcTime: 60_000, retry: false, refetchOnWindowFocus: false,
  }, client);
  const found = term ? read.data : undefined, wallets = found?.wallets ?? NO_WALLETS;
  const named = term !== "" && !partOfAddress(term);
  const byName = found?.byName ?? (named && !dotSuiName(term));
  return { wallets, byName, pending: term !== "" && read.isPending, failed: named && read.isError, retry: () => void read.refetch(), nobody: named && read.isSuccess && !wallets.length };
}
