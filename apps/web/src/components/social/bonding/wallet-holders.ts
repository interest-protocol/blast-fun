import type { SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { PageOutcome } from "#web/components/launchpad/activity/activity-model.ts";
import { pricedPosition, publicWalletPositions, currentWalletRead, indexedDevBalance, newestDevBalance, devPosition } from "./holder-pages.ts";
import { useState, useSyncExternalStore } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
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

/** A wallet Holders names above the list, whatever its rank. */
type NamedWallet = Readonly<{ address: string; symbol: string; node?: Pick<SigningChainConfig, "network" | "baseUrl"> | null }>;

export type WalletSource = Readonly<{
  launchId: string;
  symbol?: string;
  initialActivity?: Promise<PageOutcome<ActivityRow> | undefined>;
  expected: ExpectedDeployment | null;
  supply: string | null;
  decimals?: number;
  /** The wallet that owns the creator fees now. */
  dev?: NamedWallet;
  /** The wallet that launched the coin, when that is another one. */
  launcher?: NamedWallet;
}>;

async function readWalletBalance(node: Pick<SigningChainConfig, "network" | "baseUrl">, owner: string, coinType: string, signal: AbortSignal) {
  const { SuiGrpcClient } = await import("@mysten/sui/grpc");
  const client = new SuiGrpcClient({ ...node, format: "text" });
  const at = Date.now();
  const { balance } = await client.core.getBalance({ owner, coinType, signal });
  return { at, balance: BigInt(balance.balance) };
}

// Keep the evidence timestamp across view changes even when a refresh drops the row.
// An older positive cache entry must never reappear after a verified sale.
function useLastVerifiedAt(key: string, at: number) {
  const [last, remember] = useState({ key, at });
  if (last.key !== key || at > last.at) {
    remember({ key, at });
    return at;
  }
  return last.at;
}

/**
 * No balance is a wait only until the first answer. A read that failed, or one too old to show, has none.
 * The direct read starts once the rows are in view, and a list that failed has no rows to bring into view.
 */
function isFirstRead({ known, asks, failed, list, direct }: Readonly<{
  known: boolean; asks: boolean; failed: boolean; list: { isLoading: boolean }; direct: { isLoading: boolean; isPending: boolean };
}>): boolean {
  if (known) return false;
  if (list.isLoading) return true;
  return asks && (failed ? direct.isLoading : direct.isPending);
}

export function useWalletHolding(
  source: WalletSource | null | undefined, role: "dev" | "launcher", coin: string, visible: boolean,
  snapshot: ReturnType<typeof useWalletHolders>, accounts: Parameters<typeof indexedDevBalance>[2], failed: boolean,
) {
  const wallet = source?.[role];
  const node = wallet?.node;
  const indexed = wallet && indexedDevBalance(wallet.address, snapshot.data?.pages ?? [], accounts);
  const fresh = useWalletReadFresh(indexed?.at);
  const verified = useLastVerifiedAt(coin + "/" + wallet?.address, fresh && indexed ? indexed.at : 0);
  // Read exactly one public balance when the wallet is outside the snapshot window, or its read fails.
  const direct = useQuery({
    queryKey: [...queryKeys.public, "launcher-balance", coin, wallet?.address, node?.network, node?.baseUrl],
    enabled: visible && !!node && (failed || !fresh || indexed?.at !== verified),
    queryFn: ({ signal }) => node && wallet ? readWalletBalance(node, wallet.address, coin, signal) : null,
    retry: false, staleTime: 0, gcTime: 0, refetchInterval: query => pollInterval(60_000, query),
  }, useAppQueryClient());
  const rpcFresh = useWalletReadFresh(direct.data?.at);
  const rpc = rpcFresh ? direct.data : null;
  const floor = Math.max(verified, rpcFresh ? direct.data?.at ?? 0 : 0);
  const balance = newestDevBalance(fresh ? indexed : undefined, rpc, floor);
  const waiting = isFirstRead({ known: verified > 0, asks: !!node, failed, list: snapshot, direct });
  return wallet && { ...devPosition(wallet, balance, source.decimals, source.supply), waiting };
}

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
export function useWalletReadFresh(asOf: number | null | undefined) {
  const expiry = asOf == null ? 0 : asOf + PORTFOLIO_PRICE_MAX_AGE_MS;
  return useSyncExternalStore(notify => {
    const delay = expiry - Date.now();
    if (delay <= 0 || delay > PORTFOLIO_PRICE_MAX_AGE_MS) return () => {};
    const timer = window.setTimeout(notify, delay + 1);
    return () => window.clearTimeout(timer);
  }, () => currentWalletRead(asOf, Date.now(), PORTFOLIO_PRICE_MAX_AGE_MS), () => false);
}

// A social row can aggregate several wallets. Never attach identities by matching ranks or balances.
export function walletPositions(pages: readonly HolderFacts[], market: HomeHoldersPage | undefined, source: WalletSource, fresh: boolean, accounts?: HomeHoldersPage) {
  const known = publicWalletPositions(accounts?.holders ?? []);
  const total = source.supply ? BigInt(source.supply) : null;
  const price = fresh
    ? exactDecimal(market?.price_usd) : null;
  const rows = new Map<string, HomeHolderPosition>();
  for (const { address, balance } of pages.flatMap(page => page.holders)) {
    if (rows.has(address)) continue;
    const match = known.get(address);
    if (match?.balance === balance.toString()) {
      rows.set(address, pricedPosition(match, fresh));
      continue;
    }
    const quantity = exactAtoms(balance, market?.decimals ?? source.decimals);
    rows.set(address, {
      actor: { type: "address", address, short: shortAddress(address) },
      balance: balance.toString(),
      share_bps: total && balance <= total ? Number(balance * BigInt(10000) / total) : null,
      value_usd: price && quantity ? exactText(multiplyExact(price, quantity)) : null,
      basis_usd: null, basis_complete: false, average_entry_usd: null, pnl_usd: null, pnl_multiple: null, why: null,
      // A service listing is about the wallet, not its balance: it holds while the two reads disagree.
      ...(match?.service && { service: match.service }),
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
