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
