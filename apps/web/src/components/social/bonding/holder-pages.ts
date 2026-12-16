import type { HolderFacts } from "#web/modules/launchpad-contract/browser-holders.ts";
import type { HomeHoldersPage, HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";

export function holderKey({ actor }: HomeHolderPosition) {
  return actor.type === "account" ? actor.callsign : actor.address;
}

/** Ranks move between reads. Never let a cached row restore a wallet withheld in a later response. */
export function mergeHolderPages(pages: readonly { data?: Pick<HomeHoldersPage, "holders">; dataUpdatedAt: number }[]) {
  const latest = new Map<string, { row: HomeHolderPosition; at: number; rank: number }>();
  let rank = 0;
  for (const { data, dataUpdatedAt } of pages) {
    for (const row of data?.holders ?? []) {
      rank++;
      const key = holderKey(row);
      const previous = latest.get(key);
      const current = !previous || dataUpdatedAt > previous.at ? { row, at: dataUpdatedAt, rank } : previous;
      // Requests can finish out of order. Conflicting disclosure is never permission.
      if (previous && previous.row.holder_wallet !== row.holder_wallet) {
        const safe = { ...current.row };
        delete safe.holder_wallet;
        latest.set(key, { ...current, row: safe });
      } else {
        latest.set(key, current);
      }
    }
  }
  return [...latest.values()].sort((a, b) => a.rank - b.rank).map(item => item.row);
}

export function devAccountBalance(address: string, holders: readonly HomeHolderPosition[]) {
  // The API withholds holder_wallet for grouped and private accounts.
  const match = holders.find(({ actor, holder_wallet }) =>
    (actor.type === "address" ? actor.address : holder_wallet) === address);
  return match ? BigInt(match.balance) : undefined;
}

/** Only a single fresh native page can prove absence. A grouped account is never a wallet balance. */
export function devWalletBalance(address: string, page?: Pick<HolderFacts, "holders" | "nextCursor">) {
  const row = page?.holders.find(holder => holder.address === address);
  return row?.balance ?? (page?.nextCursor === null ? 0n : undefined);
}

type Snapshot = Pick<HolderFacts, "holders" | "nextCursor"> & { as_of: { checkpoint: number; timestamp_ms: number } };
type Sample = { at: number; balance: bigint };

export function indexedDevBalance(address: string, pages: readonly Snapshot[], accounts?: Pick<HomeHoldersPage, "holders" | "as_of">): Sample | undefined {
  const first = pages[0];
  const account = accounts && devAccountBalance(address, accounts.holders);
  const newest = Math.max(0, ...pages.map(p => p.as_of.timestamp_ms));
  if (accounts && account !== undefined && accounts.as_of.timestamp_ms > newest) {
    return { at: accounts.as_of.timestamp_ms, balance: account };
  }
  // A changing cursor window can omit a sale. Ask the node instead of reviving an older row.
  if (!first || pages.some(p => p.as_of.checkpoint !== first.as_of.checkpoint)) return;
  const match = pages.find(page => page.holders.some(row => row.address === address));
  const balance = devWalletBalance(address, match ?? first);
  if (balance !== undefined) return { at: first.as_of.timestamp_ms, balance };
}

export function newestDevBalance(indexed: Sample | undefined, rpc?: Sample | null, lastVerifiedAt = 0) {
  const latest = rpc && rpc.at > (indexed?.at ?? 0) ? rpc : indexed;
  return latest && latest.at >= lastVerifiedAt ? latest.balance : null;
}

export function currentWalletRead(asOf: number | null | undefined, now: number, maxAge: number) {
  return asOf != null && asOf > 0 && asOf <= now && now - asOf < maxAge;
}

export function devPosition(dev: { address: string; symbol: string }, balance: bigint | null | undefined, decimals: number | undefined, total: string | null) {
  if (!balance || balance <= 0n || decimals === undefined) return;
  const supply = total && BigInt(total);
  const share = supply && supply >= balance ? Number(balance * 10_000n / supply) : null;
  return { address: dev.address, symbol: dev.symbol, balance, decimals, share };
}

/** Only server-authorized, single-wallet positions can explain a native row. */
export function publicWalletPositions(holders: readonly HomeHolderPosition[]) {
  const positions = new Map<string, HomeHolderPosition>();
  for (const row of holders) {
    const address = row.actor.type === "address" ? row.actor.address : row.holder_wallet;
    if (address) positions.set(address, row);
  }
  return positions;
}
