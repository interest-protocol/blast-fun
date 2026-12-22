import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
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

// The API withholds holder_wallet for grouped and private accounts.
function exactWallet({ actor, holder_wallet }: HomeHolderPosition) {
  return actor.type === "address" ? actor.address : holder_wallet;
}

export function devAccountBalance(address: string, holders: readonly HomeHolderPosition[]) {
  const match = holders.find(row => exactWallet(row) === address);
  return match ? BigInt(match.balance) : undefined;
}

/** Only a single fresh native page can prove absence. A grouped account is never a wallet balance. */
export function devWalletBalance(address: string, page?: Pick<HolderFacts, "holders" | "nextCursor">) {
  const row = page?.holders.find(holder => holder.address === address);
  return row?.balance ?? (page?.nextCursor === null ? 0n : undefined);
}

type Snapshot = Pick<HolderFacts, "holders" | "nextCursor" | "holderCount" | "heldSupply"> & { as_of: { checkpoint: number; timestamp_ms: number } };
type Sample = { at: number; balance: bigint };

// Only a reconciled, complete cursor chain can establish absence beyond page one.
function coversAllWallets(pages: readonly Snapshot[]) {
  const end = pages.at(-1);
  if (!end || end.nextCursor !== null) return false;
  const rows = new Map(pages.flatMap(page => page.holders.map(row => [row.address, row.balance] as const)));
  return BigInt(rows.size) === end.holderCount && [...rows.values()].reduce((sum, balance) => sum + balance, 0n) === end.heldSupply;
}

export function indexedDevBalance(address: string, pages: readonly Snapshot[], accounts?: RankingPage["data"]): Sample | undefined {
  const first = pages[0];
  const account = accounts && devAccountBalance(address, accounts.holders);
  const newest = Math.max(0, ...pages.map(p => p.as_of.timestamp_ms));
  if (accounts && account !== undefined && accounts.as_of.timestamp_ms > newest) {
    return { at: accounts.as_of.timestamp_ms, balance: account };
  }
  // A changing cursor window can omit a sale. Ask the node instead of reviving an older row.
  if (!first || pages.some(p => p.as_of.checkpoint !== first.as_of.checkpoint)) return;
  const match = pages.find(page => page.holders.some(row => row.address === address));
  const balance = match ? devWalletBalance(address, match) : coversAllWallets(pages) ? 0n : undefined;
  if (balance !== undefined) return { at: first.as_of.timestamp_ms, balance };
}

export function newestDevBalance(indexed: Sample | undefined, rpc?: Sample | null, lastVerifiedAt = 0) {
  const latest = rpc && rpc.at > (indexed?.at ?? 0) ? rpc : indexed;
  return latest && latest.at >= lastVerifiedAt ? latest.balance : null;
}

export function currentWalletRead(asOf: number | null | undefined, now: number, maxAge: number) {
  return asOf != null && asOf > 0 && asOf <= now && now - asOf < maxAge;
}

/** The dev's line keeps its place from the first paint: a balance not read yet is `null`, and one that is sold is zero. */
export function devPosition(dev: { address: string; symbol: string }, balance: bigint | null | undefined, decimals: number | undefined, total: string | null) {
  if (balance == null || decimals === undefined) return { address: dev.address, symbol: dev.symbol, balance: null };
  const supply = total && BigInt(total);
  const share = supply && supply >= balance ? Number(balance * 10_000n / supply) : null;
  return { address: dev.address, symbol: dev.symbol, balance, decimals, share };
}

/** Only server-authorized, single-wallet positions can explain a native row. */
export function publicWalletPositions(holders: readonly HomeHolderPosition[]) {
  const positions = new Map<string, HomeHolderPosition>();
  for (const row of holders) {
    const address = exactWallet(row);
    if (address) positions.set(address, row);
  }
  return positions;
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

export function launcherPage(pages: readonly RankingPage[], rows: readonly HomeHolderPosition[], address?: string) {
  if (!address) return;
  // The same wallet can change from an address to a named account between reads.
  // Check disclosure per identity, then compare chain timestamps across identities.
  const allowed = new Set(rows.filter(row => exactWallet(row) === address).map(holderKey));
  let newest: RankingPage["data"];
  for (const { data, isError } of pages) {
    if (!data || isError || (newest && data.as_of.timestamp_ms <= newest.as_of.timestamp_ms)) continue;
    const match = data.holders.find(row => exactWallet(row) === address);
    if (match && allowed.has(holderKey(match))) newest = data;
  }
  return newest;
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
