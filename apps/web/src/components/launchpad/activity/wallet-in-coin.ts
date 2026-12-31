"use client";

import { useCallback, useMemo } from "react";
import { normalizeStructTag } from "@mysten/sui/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import { WALLET_PAGE_COINS_MAX } from "@blast/core/web/contracts/wallet-page.ts";
import type { WalletTrades } from "@blast/core/web/contracts/wallet-trades.ts";
import { divideExact, exactAtoms, exactDecimal, exactText, multiplyExact, unitsAt, type Exact } from "@blast/core/web/exact-amount.ts";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { walletPageQuery, type WalletPageAnswer } from "#web/components/social/profile/wallet-page-client.ts";
import { fetchWalletTrades } from "#web/components/social/profile/wallet-trades.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { spreadMs } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { MarketCapSupply } from "../chart/chart-market-cap.ts";
import { executionUsd } from "../chart/last-trade-usd.ts";
import { wholeAmount } from "./trade-amount.ts";
import { filledAt } from "./trade-worth.ts";
import type { TradeRowFacts } from "./TradeRow.tsx";

type Fill = WalletTrades["trades"][number];
export type Totals = NonNullable<WalletTrades["summary"]>;

/** Who a wallet is, from its public page. The figures beside it are `useWalletInCoin`'s, which reads the same page again each minute. */
export function useWalletName(address: string) {
  const hidden = useHidesOwn()(address);
  const read = useQuery({ ...walletPageQuery(address), enabled: !hidden, networkMode: "always", refetchInterval: false, refetchOnWindowFocus: false }, useAppQueryClient());
  return { pending: !hidden && read.isPending, callsign: hidden ? null : read.data?.callsign ?? null };
}

type Trades = Readonly<{ fills: readonly Fill[]; next: string | null; totals: Totals | undefined; through: Readonly<{ market: string; receipts: string }> }>;
/** What a wallet holds and what it traded, asked for together and shown together. A part that did not answer is null. */
type Story = Readonly<{ page: WalletPageAnswer | null; trades: Trades | null; whole: boolean }>;

const MOST_FILLS = 1_000;
const tradesOf = ({ trades, next, summary, market_through: market, receipts_through: receipts }: WalletTrades): Trades => ({ fills: trades, next, totals: summary, through: { market, receipts } });

/**
 * The newest page over the trades already read. As far as it reaches it is the whole truth, so a corrected trade replaces
 * the one held. Where the two do not meet, trades are missing between them and the list starts again; so does one that
 * new trades alone made very long.
 */
export function withNewest(held: Trades | null | undefined, newest: WalletTrades): Trades {
  const page = tradesOf(newest), known = new Set(page.fills.map(fill => fill.id));
  const meets = held?.fills.findLastIndex(fill => known.has(fill.id)) ?? -1;
  if (!held || meets < 0) return page;
  const older = held.fills.slice(meets + 1), fills = [...page.fills, ...older];
  if (!older.length || fills.length > Math.max(MOST_FILLS, held.fills.length)) return page;
  return { ...page, fills, next: held.next };
}

const REFRESH_MS = 60_000, FAILED_MS = 15_000;

/**
 * One wallet in one coin: what it holds, what it made, and every trade Blast has for it, newest first. All of it comes
 * from one read, so a sale is never in the trades and still in the holding. A refresh that fails in part changes nothing
 * and is told (`delayed`). `coin`: null where the coin's history is not all known, and only the holding is read.
 */
export function useWalletInCoin(address: string, coin: string | null) {
  const type = coin && normalizeStructTag(coin), client = useAppQueryClient(), hidden = useHidesOwn()(address);
  const queryKey = useMemo(() => ["coin-wallet", type, address, hidden], [type, address, hidden]);
  const read = useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<Story> => {
      const held = client.getQueryData<Story>(queryKey);
      const [page, trades] = await Promise.allSettled([
        hidden ? null : client.fetchQuery({ ...walletPageQuery(address), staleTime: 0, networkMode: "always" as const }),
        type ? fetchWalletTrades(address, null, signal, undefined, type) : null,
      ]);
      const failed = [page, trades].find(part => part.status === "rejected");
      if (failed && (held?.whole || (page.status === "rejected" && (trades.status === "rejected" || !type)))) throw failed.reason;
      const newest = trades.status === "fulfilled" ? trades.value : null;
      return { page: page.status === "fulfilled" ? page.value : null, trades: newest && withNewest(held?.trades, newest), whole: !failed };
    },
    gcTime: 0, staleTime: FAILED_MS, retry: false, networkMode: "always", refetchOnWindowFocus: true, refetchOnReconnect: "always", structuralSharing: false,
    refetchInterval: ({ state: { data, error, dataUpdatedAt, errorUpdatedAt } }) => error || (data && !data.whole) ? spreadMs(FAILED_MS, Math.max(dataUpdatedAt, errorUpdatedAt)) : spreadMs(REFRESH_MS, dataUpdatedAt),
  }, client);
  const { data, refetch } = read, trades = data?.trades, next = trades?.next ?? null;
  const older = useMutation({
    mutationFn: (before: string) => fetchWalletTrades(address, before, AbortSignal.timeout(15_000), undefined, type!),
    onSuccess: (page, before) => client.setQueryData<Story>(queryKey, held => held?.trades && held.trades.next === before
      ? { ...held, trades: { ...held.trades, fills: [...held.trades.fills, ...page.trades], next: page.next } } : held),
  }, client);
  const refresh = useCallback(() => void refetch(), [refetch]);
  return {
    hidden, pending: read.isPending, page: data?.page ?? undefined, trades: trades ?? undefined, refresh,
    /** A refresh failed: what shows is from the one before. */ delayed: read.isError && data !== undefined,
    /** The trades did not answer, and there are none from before. */ tradesFailed: type !== null && !read.isPending && !trades,
    older: { pending: older.isPending, failed: older.isError, load: next ? () => older.mutate(next) : undefined },
  };
}
export type WalletInCoin = ReturnType<typeof useWalletInCoin>;

const fillUsd = (fill: Fill) => executionUsd(fill.usd_value ?? undefined, fill.quote_type, exactAtoms(fill.quote_atoms, fill.quote_decimals));

export function fillFacts(fill: Fill, address: string, supply: MarketCapSupply | null | undefined, explorer: TradeRowFacts["explorer"]): TradeRowFacts {
  const usd = fillUsd(fill), coins = exactAtoms(fill.coin_atoms, fill.decimals);
  return {
    position: fill.id, side: fill.kind === "trade_buy" ? "buy" : "sell", timestampMs: Number(fill.timestamp_ms),
    value: usd ? readableUsd(usd) : "—", usd, at: usd && coins?.n ? filledAt(exactDecimal(usd)!, coins, supply) : null, did: null,
    coins: { atoms: fill.coin_atoms, decimals: fill.decimals, symbol: fill.symbol },
    paid: fill.quote_atoms ? { atoms: fill.quote_atoms, decimals: fill.quote_decimals, symbol: fill.quote_symbol ?? fill.quote_type.split("::").at(-1)! } : null,
    profile: null, wallet: address, digest: fill.digest, explorer, gross: fill.settlement === "gross",
  };
}

/** Dollars per whole coin over one side's trades, exact; null while any part is not known. */
export function averageUsd(total: Totals[number] | undefined) {
  const usd = exactDecimal(total?.usd_value), coins = exactAtoms(total?.coin_atoms, total?.decimals ?? null);
  const price = usd && coins?.n ? divideExact(usd, coins) : null;
  return price && { price: exactText(price), usd: usd!, coins: coins! };
}

type LiveCap = Readonly<{ usd: string; atoms: bigint | string }>;

/** What a balance is worth at the price on the page now, and the wallet's profit moved by as much as that price has. */
function atLivePrice(balance: string, value: string | null, pnl: string | null, live: LiveCap) {
  const cap = exactDecimal(live.usd), supply = exactAtoms(live.atoms, 0), held = exactAtoms(balance, 0), then = exactDecimal(value);
  const now = cap && held && supply?.n ? divideExact(multiplyExact(cap, held), supply) : null;
  const made = exactDecimal(pnl?.replace(/^-/, ""));
  if (!now) return { value, pnl };
  if (!pnl || !made || !then) return { value: exactText(now), pnl };
  const micros = (amount: Exact) => unitsAt(amount, 6, "half-up");
  const total = (pnl.startsWith("-") ? -micros(made) : micros(made)) + micros(now) - micros(then);
  return { value: exactText(now), pnl: (total < 0n ? "-" : "") + exactText({ n: total < 0n ? -total : total, scale: 6 }) };
}

/**
 * Whether the trades are the ones the profit was worked out from: what they leave is what the profit counts as held, or
 * they reach at least as far as it does.
 */
function sameStory(page: WalletPageAnswer, tracked: string, trades: Trades): boolean {
  const atoms = (kind: Fill["kind"]) => { const side = trades.totals?.find(total => total.kind === kind); return side ? side.coin_atoms : "0"; };
  const bought = atoms("trade_buy"), sold = atoms("trade_sell"), at = page.pnl.wallet_sync.checkpoint;
  if (bought !== null && sold !== null && BigInt(bought) - BigInt(sold) === BigInt(tracked)) return true;
  return at !== null && [trades.through.market, trades.through.receipts].every(through => BigInt(through) >= BigInt(at));
}

/** Positions include transfers and full exits. Never infer a balance or a profit from the trade rows. `exact`: every digit of what is held, with its coin. */
export function holdingOf(page: WalletPageAnswer | undefined, coin: string | null, trades?: Trades, live?: LiveCap | null) {
  const type = coin && normalizeStructTag(coin);
  const holding = page?.coins?.find(item => item.coin_type === type);
  const synced = page?.pnl.wallet_sync.status === "ready", asset = page?.pnl.assets.find(item => item.coin_type === type);
  // Nothing is held only where the node answered without the coin and the index has none left of what was bought. The
  // index alone is not enough: coins somebody sent are not in its count. Nor is a page with no room for more coins:
  // Blast's own come first on it, so one of them is left out only by a full page.
  const none = page?.coins != null && page.coins.length < WALLET_PAGE_COINS_MAX && !holding && synced && asset?.tracked_balance === "0";
  const balance = holding?.balance ?? (none ? "0" : null);
  const pnl = synced && asset && asset.tracked_balance === balance ? asset.total_usd : null;
  const bought = pnl && page && asset && trades && sameStory(page, asset.tracked_balance, trades) ? trades.totals?.find(total => total.kind === "trade_buy")?.usd_value : null;
  if (balance === "0") return { value: "$0", exact: null, ...profitOf(pnl, bought) };
  const exact = holding ? wholeAmount({ atoms: holding.balance, decimals: holding.decimals ?? null, symbol: holding.symbol }) || null : null;
  const now = live && balance ? atLivePrice(balance, holding?.value_usd ?? null, pnl, live) : { value: holding?.value_usd, pnl };
  return { value: now.value ? readableUsd(now.value) : null, exact, ...profitOf(now.pnl, bought) };
}

/** What a side came to: "$0" when it has no trade, null while a part of it is not known. */
export const sideUsd = (totals: Totals | undefined, total: Totals[number] | undefined) => !totals ? null : !total ? "$0" : total.usd_value ? readableUsd(total.usd_value) : null;

/** The market cap a side was traded at on average, or its price where the coin's supply is not known. */
export function averageWorth(total: Totals[number] | undefined, supply: MarketCapSupply | null | undefined) {
  const known = averageUsd(total);
  return known && filledAt(known.usd, known.coins, supply);
}

/** `+$1,318 (+42.1%)`: the share is of what they paid, and left out while that is not known. */
export function profitOf(pnl: string | null | undefined, bought: string | null | undefined) {
  const move = exactDecimal(pnl?.replace(/^-/, ""));
  if (!pnl || !move) return { profit: null, tone: undefined };
  if (!move.n) return { profit: "$0", tone: undefined };
  const down = pnl.startsWith("-"), sign = down ? "−" : "+", cost = exactDecimal(bought);
  const share = cost?.n ? divideExact({ n: move.n * 100n, scale: move.scale }, cost, 1) : null;
  return { profit: sign + readableUsd(exactText(move)) + (share ? " (" + sign + exactText(share) + "%)" : ""), tone: down ? "down" : "up" };
}
