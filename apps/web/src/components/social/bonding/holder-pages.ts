import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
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

export function currentWalletRead(asOf: number | null | undefined, now: number, maxAge: number) {
  return asOf != null && asOf > 0 && asOf <= now && now - asOf < maxAge;
}

export function pricedPosition(row: HomeHolderPosition, fresh: boolean) {
  return fresh ? row : { ...row, value_usd: null, pnl_usd: null, pnl_multiple: null };
}

type RankingPage = {
  data?: Pick<HomeHoldersPage, "holders" | "price_as_of_ms"> & { as_of: { timestamp_ms: number } };
  dataUpdatedAt: number;
  isError?: boolean;
};

function publicPosition(row: HomeHolderPosition, current: boolean) {
  if (current || !row.holder_wallet) return row;
  const safe = { ...row };
  delete safe.holder_wallet;
  return safe;
}

export function currentAccountRows(pages: readonly RankingPage[], now: number) {
  return mergeHolderPages(pages.map(({ data, dataUpdatedAt, isError }) => {
    const current = !isError && currentWalletRead(data?.as_of.timestamp_ms, now, PORTFOLIO_PRICE_MAX_AGE_MS);
    const at = data?.price_as_of_ms;
    const fresh = currentWalletRead(at, now, PORTFOLIO_PRICE_MAX_AGE_MS);
    return {
      dataUpdatedAt,
      data: data && { holders: data.holders.map(row => pricedPosition(publicPosition(row, current), fresh)) },
    };
  }));
}
