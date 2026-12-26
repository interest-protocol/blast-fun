"use client";

import { useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { pricedTotals } from "#web/components/blast-ui/blocks/profile/pnl-model.ts";
import { profileSales } from "#web/components/social/profile/profile-sales.ts";
import { walletPageQuery } from "#web/components/social/profile/wallet-page-client.ts";
import { useSocialAccount } from "#web/components/social/use-social-account.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

/** The wallets behind a profile, and which of them the page shows. */
export type ProfileWallets = Readonly<{
  addresses: readonly string[];
  /** One wallet's address, or "" for all of them together. */
  selected: string;
  choose: (address: string) => void;
  /** The wallets the lists read: the chosen one, or every one. */
  scope: readonly string[];
  pending: boolean;
  /** A wallet is asked for, and the list that says whether it is theirs is still on its way. */
  choosing?: boolean;
  failed: boolean;
  retry: () => void;
  /** The header's wallet, when the account has not linked it. */
  unlinked?: string;
}>;

const nothing = () => {};
export const PENDING_WALLETS: ProfileWallets = { addresses: [], selected: "", choose: nothing, scope: [], pending: true, failed: false, retry: nothing };

function useChoice(addresses: readonly string[], read: Pick<ProfileWallets, "pending" | "failed" | "retry">, first: string, unread: boolean): ProfileWallets {
  const [choice, choose] = useState(first);
  useListContent("profile:wallet", choice, choose, { restoreOnMount: true });
  // A wallet that was unlinked while the page is open falls back to all of them.
  const selected = addresses.length > 1 && addresses.includes(choice) ? choice : "";
  // Until the list answers, no list on the page may read another wallet than the one asked for.
  if (unread && choice) return { ...read, addresses, selected: "", choose, scope: [], choosing: true, pending: true };
  return { addresses, selected, choose, scope: selected ? [selected] : addresses, ...read };
}

/** Your linked wallets, the one in the header first. `first` is the one the page opens on. */
export function useOwnWallets(active: string | undefined, first = ""): ProfileWallets {
  const { account, status, refresh } = useSocialAccount();
  const linked = account?.wallets.map(wallet => wallet.address) ?? [];
  const addresses = active ? [active, ...linked.filter(address => address !== active)] : linked;
  const choice = useChoice(addresses, { pending: status === "loading" && !addresses.length, failed: status === "error" && !addresses.length, retry: refresh }, first, status === "loading" && !account);
  return { ...choice, unlinked: status === "ready" && active && !linked.includes(active) ? active : undefined };
}

/** The wallets a public account shares. The list is read again each minute, so an unlinked one leaves the page. */
export function usePublicWallets(callsign: string, enabled: boolean, first = ""): ProfileWallets {
  const query = useQuery({
    queryKey: queryKeys.profiles.read(callsign, "wallets"),
    queryFn: async ({ signal }) => {
      const { accountWallets, publicWallets } = await profileSales(callsign, null, signal);
      // An API without the whole list still names the wallets that traded.
      const shared = accountWallets ?? publicWallets;
      if (!shared) throw new Error("Wallets unavailable");
      return shared;
    },
    enabled, gcTime: 0, refetchOnMount: "always", refetchInterval: 60_000, retry: false,
  }, useAppQueryClient());
  const addresses = enabled && query.isFetchedAfterMount ? query.data ?? [] : [];
  return useChoice(addresses, { pending: enabled && query.isPending, failed: enabled && query.isError && !query.data, retry: () => void query.refetch() },
    first, enabled && !query.isFetchedAfterMount);
}

/** What a wallet made since launch: the total, or the total of the coins Blast can value. */
export function walletTotal(pnl: SocialPnl) {
  return pnl.totals.total_usd ?? pricedTotals(pnl)?.totals.total_usd ?? null;
}

/** Wallets that show their result without opening the picker. */
export const LEAD_WALLETS = 3;

/** The first few wallets and the chosen one, with what each made. */
export function useLeadWallets({ addresses, selected }: Pick<ProfileWallets, "addresses" | "selected">) {
  const first = addresses.slice(0, LEAD_WALLETS);
  const lead = !selected || first.includes(selected) ? first : [selected, ...first.slice(0, LEAD_WALLETS - 1)];
  const several = addresses.length > 1;
  const reads = useQueries({ queries: lead.map(address => ({
    ...walletPageQuery(address), enabled: several, refetchInterval: address === selected ? 60_000 : false as const,
  })) }, useAppQueryClient());
  return lead.map((address, index) => {
    const { data, isPending } = reads[index]!;
    return { address, total: data ? walletTotal(data.pnl) : null, pending: isPending };
  });
}
