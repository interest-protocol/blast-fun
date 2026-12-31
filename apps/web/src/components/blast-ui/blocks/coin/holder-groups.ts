import { createContext } from "react";
import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import type { PersonRow } from "./people.ts";
import { bundles } from "./wallet-connections.ts";

export type GroupedWallet = Readonly<{ address: string; balance: bigint; shareBps: number | null }>;
/** Wallets that send to each other again and again, so one person likely has them all. Evidence, never proof. */
export type HolderGroup = Readonly<{ wallets: readonly GroupedWallet[]; shareBps: number | null }>;
/** What the coin's wallet map knows of them, for its list of holders. */
export const HolderGroups = createContext<Readonly<{ groups: readonly HolderGroup[]; supply: bigint }>>({ groups: [], supply: 0n });

/** The groups the Bundle check counts, the largest first, each with its largest wallet first. */
export function holderGroups(links: CoinLinks | null) {
  if (!links) return { groups: [], supply: 0n };
  const share = (balance: bigint) => links.liveSupply > 0n ? Number(balance * 10_000n / links.liveSupply) : null;
  const held = new Map(links.holders.map(({ address, balance }) => [address, balance]));
  return { supply: links.liveSupply, groups: bundles(links).map(({ members, balance }): HolderGroup => ({
    shareBps: share(balance),
    wallets: members.map(address => ({ address, balance: held.get(address)!, shareBps: share(held.get(address)!) })).sort((a, b) => b.balance > a.balance ? 1 : -1),
  })) };
}

/**
 * The list with each group on one row: whoever of it comes first, and the others behind them. Their own places stay as
 * they are, so a place that is missing from the list is one of those. `row`: a member the list has not loaded.
 */
export function grouped(rows: readonly PersonRow[], groups: readonly HolderGroup[], row: (wallet: GroupedWallet) => PersonRow): readonly PersonRow[] {
  const of = new Map(groups.flatMap(group => group.wallets.map(({ address }) => [address, group] as const)));
  if (!of.size) return rows;
  const loaded = new Map(rows.map(row => [row.wallet, row]));
  const shown = new Set<HolderGroup>();
  return rows.flatMap(first => {
    const group = first.wallet ? of.get(first.wallet) : undefined;
    if (!group) return [first];
    if (shown.has(group)) return [];
    shown.add(group);
    return [{ ...first, group: { shareBps: group.shareBps, others: group.wallets.filter(({ address }) => address !== first.wallet).map(wallet => loaded.get(wallet.address) ?? row(wallet)) } }];
  });
}
