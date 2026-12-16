import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { PageOutcome } from "#web/components/launchpad/activity/activity-model.ts";
import { useSyncExternalStore } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { exactAtoms, exactDecimal, exactText, multiplyExact } from "@blast/core/web/exact-amount.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
import type { HomeHolderPosition, HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { readHoldersSnapshot, type HolderFacts } from "#web/modules/launchpad-contract/browser-holders.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { marketPoll } from "#web/components/presale-pages/sale-market-poll.ts";

export type WalletSource = Readonly<{ launchId: string; initialActivity?: Promise<PageOutcome<ActivityRow> | undefined>; expected: ExpectedDeployment | null; supply: string | null; decimals?: number }>;

async function walletPage(source: WalletSource, coin: string, cursor: string | null, signal: AbortSignal) {
  const deps = browserMarketDependencies(source.expected, (url, init) => fetch(url, {
    ...init, signal: init?.signal && typeof AbortSignal.any === "function" ? AbortSignal.any([signal, init.signal]) : init?.signal ?? signal,
  }));
  const result = await readHoldersSnapshot(coin, source.launchId, { cursor, limit: "100" }, deps);
  if (result.status !== "fresh" || result.data.kind === "refused" || result.provenance.lagMs == null) throw new Error("Holders unavailable");
  const { facts, snapshot } = result.data.value;
  if (!facts || snapshot.state !== "complete" || (cursor && facts.nextCursor === cursor)) throw new Error("Incomplete holder snapshot");
  const as_of = { checkpoint: snapshot.checkpoint, timestamp_ms: snapshot.timestampMs, lag_ms: result.provenance.lagMs };
  return { ...facts, checkpoint: snapshot.checkpoint, as_of };
}

// Only expiry needs a render. A ticking wall clock would redraw every loaded row each second.
export function useWalletPriceFresh(asOf: number | null | undefined) {
  const expiry = asOf == null ? 0 : asOf + PORTFOLIO_PRICE_MAX_AGE_MS;
  return useSyncExternalStore(notify => {
    const delay = expiry - Date.now();
    if (delay <= 0) return () => {};
    const timer = window.setTimeout(notify, delay + 1);
    return () => window.clearTimeout(timer);
  }, () => Date.now() < expiry, () => false);
}

// A social row can aggregate several wallets. Never attach identities by matching ranks or balances.
export function walletPositions(pages: readonly HolderFacts[], market: HomeHoldersPage | undefined, source: WalletSource, fresh: boolean) {
  const total = source.supply ? BigInt(source.supply) : null;
  const price = fresh
    ? exactDecimal(market?.price_usd) : null;
  const rows = new Map<string, HomeHolderPosition>();
  for (const { address, balance } of pages.flatMap(page => page.holders)) {
    if (rows.has(address)) continue;
    const quantity = exactAtoms(balance, market?.decimals ?? source.decimals);
    rows.set(address, {
      actor: { type: "address", address, short: shortAddress(address) },
      balance: balance.toString(),
      share_bps: total && balance <= total ? Number(balance * BigInt(10000) / total) : null,
      value_usd: price && quantity ? exactText(multiplyExact(price, quantity)) : null,
      basis_usd: null, basis_complete: false, average_entry_usd: null, pnl_usd: null, pnl_multiple: null, why: null,
    });
  }
  return [...rows.values()];
}

// A live transfer can move a wallet across the cursor. A last page alone is no proof of coverage.
export function walletListChanged(pages: readonly (HolderFacts & { checkpoint: number })[], rows: readonly HomeHolderPosition[]) {
  const end = pages.at(-1);
  if (!end || end.nextCursor !== null) return false;
  if (BigInt(rows.length) !== end.holderCount) return true;
  if (pages.some(page => page.checkpoint > end.checkpoint)) return true;
  return rows.reduce((sum, row) => sum + BigInt(row.balance), BigInt(0)) !== end.heldSupply;
}

export function useWalletHolders(source: WalletSource | null, coin: string, enabled: boolean, listening: boolean) {
  const client = useAppQueryClient();
  return useInfiniteQuery({
    queryKey: [...queryKeys.public, "holder-wallets", coin, source?.launchId, source?.expected?.network, source?.expected?.deployment],
    enabled: enabled && !!source,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => walletPage(source!, coin, pageParam, signal),
    getNextPageParam: page => page.nextCursor,
    retry: false, gcTime: 0, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false,
    // Preserve the reader's place. Never replay a long cursor chain on a polling timer.
    refetchInterval: query => query.state.status === "success" && query.state.data?.pages.length === 1 ? marketPoll(listening)(query) : false,
  }, client);
}
