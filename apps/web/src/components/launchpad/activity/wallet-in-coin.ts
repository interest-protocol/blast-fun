"use client";

import { useCallback, useEffect, useEffectEvent, useMemo } from "react";
import { normalizeStructTag } from "@mysten/sui/utils";
import { useMutation, useQuery, type QueryKey } from "@tanstack/react-query";
import type { WalletTrades } from "@blast/core/web/contracts/wallet-trades.ts";
import { divideExact, exactAtoms, exactDecimal, exactText, multiplyExact, unitsAt } from "@blast/core/web/exact-amount.ts";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { walletPageQuery, type WalletPageAnswer } from "#web/components/social/profile/wallet-page-client.ts";
import { fetchWalletTrades } from "#web/components/social/profile/wallet-trades.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { MarketCapSupply } from "../chart/chart-market-cap.ts";
import { tabMarketStream } from "../market-stream-hub.ts";
import { useMarketFigures } from "../trade/orders/order-store.ts";
import { executionUsd } from "../chart/last-trade-usd.ts";
import { wholeAmount } from "./trade-amount.ts";
import { NAME_MS, useSure } from "./name-age.ts";
import { filledAt } from "./trade-worth.ts";
import type { TradeRowFacts } from "./TradeRow.tsx";
import { useInspection } from "./trade-view.ts";

type Fill = WalletTrades["trades"][number];
export type Totals = NonNullable<WalletTrades["summary"]>;

/** Who a wallet is, from its public page. The figures beside it are `useWalletInCoin`'s. */
export function useWalletName(address: string) {
  const hidden = useHidesOwn()(address);
  const read = useQuery({ ...walletPageQuery(address), enabled: !hidden, networkMode: "always", refetchInterval: query => pollInterval(NAME_MS, query), refetchOnWindowFocus: true, refetchOnReconnect: true }, useAppQueryClient());
  const page = useSure([read.dataUpdatedAt])(read.dataUpdatedAt) ? read.data : undefined;
  return { pending: !hidden && read.isPending, failed: read.isError && !page, retry: () => void read.refetch(), callsign: hidden ? null : page?.callsign ?? null };
}

type Trades = Readonly<{ fills: readonly Fill[]; next: string | null; totals: Totals | undefined; through: Readonly<{ market: string; receipts: string }> }>;
/** What a wallet holds and what it traded, asked for together and shown together. A part that did not answer is null. */
type Story = Readonly<{ page: WalletPageAnswer | null; trades: Trades | null; whole: boolean; /** When that answered. Older trades read since don't count. */ readMs: number }>;

const MOST_FILLS = 1_000;
const tradesOf = ({ trades, next, summary, market_through: market, receipts_through: receipts }: WalletTrades): Trades => ({ fills: trades, next, totals: summary, through: { market, receipts } });

/**
 * The newest page over the trades already read. As far as it reaches it is the whole truth, so a corrected trade replaces
 * the one held, and a page that nothing follows replaces everything. Where the two do not meet, trades are missing
 * between them and the list starts again; so does a whole list that is not as long as the server's own count of it, and
 * one that new trades alone made very long.
 */
export function withNewest(held: Trades | null | undefined, newest: WalletTrades): Trades {
  const page = tradesOf(newest), known = new Set(page.fills.map(fill => fill.id));
  const meets = held?.fills.findLastIndex(fill => known.has(fill.id)) ?? -1;
  if (!held || !page.next || meets < 0) return page;
  const older = held.fills.slice(meets + 1), fills = [...page.fills, ...older];
  if (!older.length || fills.length > Math.max(MOST_FILLS, held.fills.length)) return page;
  if (!held.next && page.totals && fills.length !== page.totals.reduce((sum, { count }) => sum + count, 0)) return page;
  return { ...page, fills, next: held.next };
}

const REFRESH_MS = 60_000, FRESH_MS = 15_000;
/** The index has a trade a few seconds after the stream does. Asked this often for one it does not have, it may never. */
const INDEXED_MS = 3_000, MOST_ASKS = 3;

/**
 * Reads the wallet again after a trade of theirs that the page's own stream carries, a minute apart at most: the server
 * adds up the whole history for each read, so a wallet that does nothing waits for the next slow one.
 */
function useReadOnTrade(address: string, type: string | null, queryKey: QueryKey, read: () => Promise<Readonly<{ data?: Story }>>) {
  const client = useAppQueryClient();
  const again = useEffectEvent(async () => Number((await read()).data?.trades?.fills[0]?.timestamp_ms ?? 0));
  useEffect(() => {
    const hub = type && tabMarketStream();
    if (!hub) return;
    let timer: number | undefined, tradedMs = 0, asks = 0, stopped = false;
    const plan = () => {
      const last = client.getQueryState(queryKey), since = Date.now() - Math.max(last?.dataUpdatedAt ?? 0, last?.errorUpdatedAt ?? 0);
      timer = window.setTimeout(async () => {
        // Nobody looks: the return to the page reads it.
        if (document.hidden) { timer = undefined; return; }
        asks += 1;
        const newestMs = await again();
        timer = undefined;
        if (!stopped && newestMs < tradedMs && asks < MOST_ASKS) plan();
      }, Math.max(INDEXED_MS, REFRESH_MS - since));
    };
    const stop = hub.observe(type, { live: () => {}, trade: ({ trade }) => {
      if (trade.trader?.toLowerCase() !== address) return;
      tradedMs = Math.max(tradedMs, trade.timestampMs);
      asks = 0;
      if (timer === undefined) plan();
    } });
    return () => { stopped = true; stop(); window.clearTimeout(timer); };
  }, [address, type, queryKey, client]);
}

/**
 * One wallet in one coin: what it holds, what it made, and every trade Blast has for it, newest first. All of it comes
 * from one read, so a sale is never in the trades and still in the holding. It is read again when they trade, when the
 * viewer comes back, after a failure, and as often as a name, since coins also come and go without a trade; the page's own price moves what they hold meanwhile (`useLiveCap`). A refresh
 * that fails in part changes nothing and is told (`delayed`); what the wallet holds and made goes six minutes after the
 * last one that answered, at the page's new price no less, and its trades stay. `coin`: null where the coin's history is not all known, and only the holding is read.
 */
export function useWalletInCoin(address: string, coin: string | null) {
  const type = coin && normalizeStructTag(coin), client = useAppQueryClient(), hidden = useHidesOwn()(address);
  const queryKey = useMemo(() => ["coin-wallet", type, address, hidden], [type, address, hidden]);
  const read = useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<Story> => {
      const [page, trades] = await Promise.allSettled([
        hidden ? null : client.fetchQuery({ ...walletPageQuery(address), staleTime: 0, networkMode: "always" as const }),
        type ? fetchWalletTrades(address, null, signal, undefined, type) : null,
      ]);
      // Older trades may have come meanwhile.
      const held = client.getQueryData<Story>(queryKey), failed = [page, trades].find(part => part.status === "rejected");
      if (failed && (held?.whole || (page.status === "rejected" && (trades.status === "rejected" || !type)))) throw failed.reason;
      const newest = trades.status === "fulfilled" ? trades.value : null;
      return { page: page.status === "fulfilled" ? page.value : null, trades: newest && withNewest(held?.trades, newest), whole: !failed, readMs: Date.now() };
    },
    gcTime: 0, staleTime: FRESH_MS, retry: false, networkMode: "always", refetchOnWindowFocus: true, refetchOnReconnect: "always", structuralSharing: false,
    // Counted from the last read of what it holds and made: older trades that came since put nothing off.
    refetchInterval: query => {
      const { data, error, errorUpdatedAt } = query.state, wait = pollInterval(error || (data && !data.whole) ? REFRESH_MS : NAME_MS, query);
      return data ? Math.max(1_000, Math.max(data.readMs, errorUpdatedAt) + wait - Date.now()) : wait;
    },
  }, client);
  const { data, refetch } = read, trades = data?.trades, next = trades?.next ?? null;
  const readMs = data?.readMs ?? 0, old = !useSure([readMs])(readMs) && data !== undefined;
  const older = useMutation({
    mutationFn: (before: string) => fetchWalletTrades(address, before, AbortSignal.timeout(15_000), undefined, type!),
    onSuccess: (page, before) => client.setQueryData<Story>(queryKey, held => held?.trades && held.trades.next === before
      ? { ...held, trades: { ...held.trades, fills: [...held.trades.fills, ...page.trades], next: page.next } } : held),
  }, client);
  useReadOnTrade(address, type, queryKey, refetch);
  const refresh = useCallback(() => void refetch(), [refetch]);
  return {
    hidden, pending: read.isPending, page: old ? undefined : data?.page ?? undefined, trades: old && trades ? { ...trades, totals: undefined } : trades ?? undefined, refresh,
    /** What it holds and made was read too long ago to say. */ old,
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

/** The page's market cap now and the supply it counts, for what a wallet's coins are worth now. */
export function useLiveCap(coin: string | null): LiveCap | null {
  const market = useMarketFigures(coin), supply = useInspection()?.supply;
  return market && supply ? { usd: String(market.cap), atoms: supply.atoms } : null;
}

/** What a balance is worth at the price on the page now. */
function worthNow(balance: string, live: LiveCap): string | null {
  const cap = exactDecimal(live.usd), supply = exactAtoms(live.atoms, 0), held = exactAtoms(balance, 0);
  const now = cap && held && supply?.n ? divideExact(multiplyExact(cap, held), supply) : null;
  return now && exactText(now);
}

/** Signed dollars added up, to the millionth; null while any of them is not known. */
function addUsd(amounts: readonly (string | null | undefined)[]): string | null {
  let total = 0n;
  for (const usd of amounts) {
    const amount = exactDecimal(usd?.replace(/^-/, ""));
    if (!usd || !amount) return null;
    const micros = unitsAt(amount, 6, "half-up");
    total += usd.startsWith("-") ? -micros : micros;
  }
  return (total < 0n ? "-" : "") + exactText({ n: total < 0n ? -total : total, scale: 6 });
}

const less = (usd: string | null | undefined) => usd ? usd.startsWith("-") ? usd.slice(1) : "-" + usd : null;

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

/** What a side came to; null while a part of it is not known. */
const sumUsd = (totals: Totals | undefined, kind: Fill["kind"]) => { const side = totals?.find(total => total.kind === kind); return !totals ? null : side ? side.usd_value : "0"; };

/** Positions include transfers and full exits. Never infer a balance or a profit from the trade rows. `exact`: every digit of what is held, with its coin. */
export function holdingOf(page: WalletPageAnswer | undefined, coin: string | null, trades?: Trades, live?: LiveCap | null) {
  const type = coin && normalizeStructTag(coin);
  const holding = page?.coins?.find(item => item.coin_type === type);
  const synced = page?.pnl.wallet_sync.status === "ready", asset = page?.pnl.assets.find(item => item.coin_type === type);
  // A coin missing from the answer is not proof that none is held: the server leaves out coins past a limit, and does not
  // say when. What was made on the trades stands without it, once the index has none left of what was bought.
  const balance = holding?.balance ?? null, sold = page?.coins != null && !holding && asset?.tracked_balance === "0";
  const pnl = synced && asset && (sold || asset.tracked_balance === balance) ? asset.total_usd : null;
  // All it ever paid, in a presale too, which no trade tells: what the coins it sold and those it holds cost.
  const cost = pnl && page && asset && trades && sameStory(page, asset.tracked_balance, trades)
    ? addUsd([sumUsd(trades.totals, "trade_sell"), less(asset.realized_usd), asset.basis_usd]) : null;
  if (balance === "0") return { value: "$0", exact: null, ...profitOf(pnl, cost) };
  const exact = holding ? wholeAmount({ atoms: holding.balance, decimals: holding.decimals ?? null, symbol: holding.symbol }) || null : null;
  const now = live && balance ? worthNow(balance, live) : null, value = now ?? holding?.value_usd;
  // The server's total is at the price it had. At the page's, what they still hold makes its worth now less what it cost.
  const made = now && pnl ? addUsd([asset!.realized_usd, now, less(asset!.basis_usd)]) : pnl;
  return { value: value ? readableUsd(value) : null, exact, ...profitOf(made, cost) };
}

/** What a side came to: "$0" when it has no trade, null while a part of it is not known. */
export const sideUsd = (totals: Totals | undefined, total: Totals[number] | undefined) => !totals ? null : !total ? "$0" : total.usd_value ? readableUsd(total.usd_value) : null;

/** The market cap a side was traded at on average, or its price where the coin's supply is not known. */
export function averageWorth(total: Totals[number] | undefined, supply: MarketCapSupply | null | undefined) {
  const known = averageUsd(total);
  return known && filledAt(known.usd, known.coins, supply);
}

/** `+$1,318 (+42.1%)`: the share is of what they paid, and left out while that is not known. */
export function profitOf(pnl: string | null | undefined, paid: string | null | undefined) {
  const move = exactDecimal(pnl?.replace(/^-/, ""));
  if (!pnl || !move) return { profit: null, tone: undefined };
  if (!move.n) return { profit: "$0", tone: undefined };
  const down = pnl.startsWith("-"), sign = down ? "−" : "+", cost = exactDecimal(paid);
  const share = cost?.n ? divideExact({ n: move.n * 100n, scale: move.scale }, cost, 1) : null;
  return { profit: sign + readableUsd(exactText(move)) + (share ? " (" + sign + exactText(share) + "%)" : ""), tone: down ? "down" : "up" };
}
