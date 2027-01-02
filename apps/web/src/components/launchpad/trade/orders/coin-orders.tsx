"use client";

import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";

import { CoinOrdersPlacement, useHasOrdersPlace } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { useCoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import { requestTradeMode } from "#web/components/blast-ui/blocks/coin/coin-trade-visibility.ts";
import { OrdersCard, type CancelStates, type OrderRowView } from "#web/components/blast-ui/blocks/coin/OrdersCard.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useActiveTradeSigner } from "../CoinTradeSignerProvider.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { compactFigure } from "#web/lib/market-format.ts";

import type { LaunchpadSigner } from "../../transaction/signer.ts";
import { pastDcaOrders, pastLimitOrders, sameCoin, type DcaOrder, type LimitOrder } from "./aftermath-orders.ts";
import { capAt, capText, everySpan, moveText, shortSpan, type OrderMarket, type OrderSide } from "./order-math.ts";
import { pauseMarket, publishMarket, useMarketFigures, useOrderSigner } from "./order-store.ts";
import { cancelOpenOrder, ensureCredential, useCoinOrders, useRefreshOrders, type OpenOrders } from "./use-orders.ts";

const OrderHistory = lazy(() => import("./OrderBook.tsx"));

type Units = Readonly<{ symbol: string; memeDecimals: number; quoteDecimals: number; quoteSymbol: string }>;

/**
 * The coin page's link to orders: it shares the live cap with the ticket and
 * returns the wallet's open orders for the You tab. Pages without one get neither.
 */
export function useCoinOrdersLink({ coinType: pageCoin, poolKey, quoteType, capUsd, quotePerToken, quoteUsd, units, behind = false }: Readonly<{
  coinType: string | null;
  /** The pool `capUsd` and `quotePerToken` were read from. */
  poolKey: string | null | undefined;
  /** The coin the page's market ticket pays with; orders trade against it too. */
  quoteType: string | null | undefined;
  capUsd: string | null;
  /** Quote coins per coin, decimal-adjusted. */
  quotePerToken: string | null;
  quoteUsd: string | null;
  units: Units | null;
  /** The price waits for live data to confirm it (`behindFence`), and so does the ticket. */
  behind?: boolean;
}>): ReactNode {
  const placed = useHasOrdersPlace();
  const coinType = pageCoin;
  const cap = Number(capUsd);
  const perToken = Number(quotePerToken);
  const usd = quoteUsd === null ? null : Number(quoteUsd);
  const rateLate = useCoinPriceCurrency()?.late === true;
  const live = placed && !rateLate && !behind && coinType !== null && Boolean(quoteType) && Boolean(poolKey) && units !== null && cap > 0 && perToken > 0;
  const quoteSymbol = units?.quoteSymbol ?? "";
  const quoteDecimals = units?.quoteDecimals ?? 0;
  useEffect(() => {
    if (!coinType) return;
    if (live && quoteType && poolKey) publishMarket(coinType, { observed: Date.now(), poolKey, cap, quotePerToken: perToken, quoteUsd: usd !== null && usd > 0 ? usd : null, quote: { coinType: quoteType, symbol: quoteSymbol, decimals: quoteDecimals } });
    else pauseMarket(coinType);
  }, [coinType, live, poolKey, cap, perToken, usd, quoteType, quoteSymbol, quoteDecimals]);
  useEffect(() => () => { if (coinType) publishMarket(coinType, null); }, [coinType]);
  if (!placed || !coinType || !units) return null;
  return <WalletOrders coinType={coinType} units={units} />;
}

/** The cancels asked for on this page, for as long as it is open: hidden amounts or another tab take the card away, not these. */
function useCancels(send: (id: string) => Promise<unknown>) {
  const [cancels, setCancels] = useState<CancelStates>(() => new Map());
  const put = (id: string, state?: "busy" | "failed") => setCancels((held) => {
    const next = new Map(held);
    if (state) next.set(id, state);
    else next.delete(id);
    return next;
  });
  const onCancel = (id: string) => {
    if (cancels.get(id) === "busy") return;
    put(id, "busy");
    void send(id).then(() => put(id), () => put(id, "failed"));
  };
  return { cancels, onCancel, onKeep: (id: string) => put(id) } as const;
}

/** Reads the orders for as long as the page is open, so a fill is said on any tab; the You tab lists them. */
function WalletOrders({ coinType, units }: Readonly<{ coinType: string; units: Units }>) {
  const { wallet } = useActiveWallet();
  const fallback = useActiveTradeSigner();
  const { amountsHidden } = useShellPrefs();
  const address = amountsHidden ? null : wallet?.address ?? null;
  const figures = useMarketFigures(coinType);
  const query = useCoinOrders(address, coinType);
  const signer = useOrderSigner() ?? fallback;
  const refresh = useRefreshOrders();
  const [error, setError] = useState<string | null>(null);
  // Without live figures (a price read down) the rows still show, with their amounts and Cancel, minus the cap.
  const market: OrderMarket = { coinType, symbol: units.symbol, decimals: units.memeDecimals, quoteType: "", quoteSymbol: units.quoteSymbol, quoteDecimals: units.quoteDecimals, poolKey: figures?.poolKey ?? "", cap: figures?.cap ?? 0, quotePerToken: figures?.quotePerToken ?? 0, quoteUsd: figures?.quoteUsd ?? null };
  useFillNotices(query.orders, address, coinType, units);
  const withSigner = async (act: (current: LaunchpadSigner) => Promise<unknown>) => {
    if (!signer || signer.address !== address) {
      setError("Open Buy or Sell once so your wallet can sign, then try again.");
      throw new Error("no signer");
    }
    setError(null);
    await act(signer).finally(() => refresh(address));
  };
  const cancelling = useCancels((id) => withSigner((current) => cancelOpenOrder(current, query.orders?.dca.some((order) => order.objectId === id) ? "dca" : "limit", id)));
  if (!address) return null;
  const now = query.dataUpdatedAt;
  const rows = query.orders ? orderRows(query.orders, market, now) : query.isError ? [] : null;
  return <CoinOrdersPlacement><OrdersCard
    rows={rows}
    history={<Suspense fallback={null}><OrderHistory key={address} coinType={coinType} address={address} /></Suspense>}
    limitHidden={query.orders?.limit === null}
    error={error ?? (query.isError ? "Your orders could not load. They still fill." : null)}
    onShowLimit={() => void withSigner((current) => ensureCredential(current)).catch(() => undefined)}
    {...cancelling}
    onNew={(mode) => requestTradeMode({ mode, side: "buy" })}
  /></CoinOrdersPlacement>;
}

const human = (atoms: bigint, decimals: number) => Number(atoms) / 10 ** decimals;
const priced = (market: OrderMarket) => market.cap > 0 && market.quotePerToken > 0;

function sideOf(allocated: string, coinType: string): OrderSide {
  return sameCoin(allocated, coinType) ? "sell" : "buy";
}

function amountText(atoms: bigint, side: OrderSide, market: OrderMarket) {
  const [decimals, symbol] = side === "buy" ? [market.quoteDecimals, market.quoteSymbol] : [market.decimals, market.symbol];
  return `${compactFigure(String(atoms > 0n ? atoms : 0n), decimals) ?? "0"}\u00a0${symbol}`;
}

export function orderRows(orders: OpenOrders, market: OrderMarket, now: number): OrderRowView[] {
  const limits = (orders.limit ?? []).map((order) => limitRow(order, market, now));
  const dcas = orders.dca.map((order) => dcaRow(order, market, now));
  return [...limits, ...dcas];
}

const DAY_MS = 86_400_000;
const dateText = (at: number, withTime = false) => new Date(at).toLocaleString("en-US", withTime ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" });
const otherSide = (side: OrderSide): OrderSide => (side === "buy" ? "sell" : "buy");

function limitRow(order: LimitOrder, market: OrderMarket, now: number): OrderRowView {
  const side = sideOf(order.allocatedCoin.coin, market.coinType);
  const [payDecimals, getDecimals] = side === "buy" ? [market.quoteDecimals, market.decimals] : [market.decimals, market.quoteDecimals];
  const rate = human(order.buyCoin.amount, getDecimals) / human(order.allocatedCoin.amount, payDecimals);
  const stopRate = order.outputToInputStopLossExchangeRate ?? 0;
  const left = order.allocatedCoin.amount - order.currentAmountSold;
  const forever = order.expiryTimestamp > now + 365 * DAY_MS;
  const trigger = priced(market) ? capAt(market, side, rate) : null;
  const stop = stopRate > 0 && priced(market) ? capText(capAt(market, "sell", stopRate)) : null;
  const time = forever ? "no expiry" : `${shortSpan(Math.max(order.expiryTimestamp - now, 0))} left`;
  return {
    id: order.objectId,
    side,
    kind: "Limit",
    title: trigger === null ? "" : `at ${capText(trigger)}\u00a0MC`,
    status: trigger === null ? time : `${moveText(market.cap, trigger)} · ${time}`,
    amount: amountText(left, side, market),
    facts: [
      { label: "You get at least", value: amountText(order.buyCoin.amount, otherSide(side), market) },
      ...(stop ? [{ label: "Stop loss", value: `Sells at ${stop}\u00a0MC` }] : []),
      { label: "Expires", value: forever ? "Never" : dateText(order.expiryTimestamp, order.expiryTimestamp - now < 2 * DAY_MS) },
      { label: "Placed", value: dateText(order.created.timestamp) },
    ],
    refund: amountText(left, side, market),
    name: `limit ${side}`,
  };
}

function dcaRow(order: DcaOrder, market: OrderMarket, now: number): OrderRowView {
  const { overview } = order;
  const side = sideOf(overview.allocatedCoin.coin, market.coinType);
  const done = overview.totalTrades - overview.tradesRemaining;
  const next = overview.nextTrade?.timestamp;
  const each = overview.totalTrades > 0 ? overview.allocatedCoin.amount / BigInt(overview.totalTrades) : 0n;
  const left = overview.allocatedCoin.amount - overview.totalSpent;
  return {
    id: order.objectId,
    side,
    kind: "DCA",
    title: `${amountText(each, side, market)} every ${everySpan(overview.intervalMs)}`,
    status: `${done} of ${overview.totalTrades} done${next ? ` · next in ${shortSpan(Math.max(next - now, 60_000))}` : ""}`,
    amount: `${amountText(left, side, market)} left`,
    facts: [
      { label: "In all", value: amountText(overview.allocatedCoin.amount, side, market) },
      { label: "Spent so far", value: amountText(overview.totalSpent, side, market) },
      ...(next ? [{ label: "Last one", value: `about ${dateText(next + Math.max(overview.tradesRemaining - 1, 0) * overview.intervalMs, true)}` }] : []),
    ],
    refund: amountText(left, side, market),
    name: `DCA ${side}`,
  };
}

/** The transaction of a DCA's newest trade; the service does not promise their order. */
function lastTrade({ trades }: Pick<DcaOrder, "trades">): string | null {
  return trades.toSorted((a, b) => b.txnTimestamp - a.txnTimestamp)[0]?.txnDigest ?? null;
}

const PAST_READS = 3;
const PAST_RETRY_MS = 5_000;

/** The past entries of orders gone from the open list. The service may list one late, so a read that fails or misses one is asked again. */
async function pastEntries<Order extends Readonly<{ objectId: string }>>(read: () => Promise<readonly Order[]>, gone: ReadonlySet<string>): Promise<readonly Order[]> {
  const found = new Map<string, Order>();
  for (let reads = 1; ; reads += 1) {
    for (const order of await read().catch(() => [])) if (gone.has(order.objectId)) found.set(order.objectId, order);
    if (found.size === gone.size || reads === PAST_READS) return [...found.values()];
    await new Promise((resolve) => setTimeout(resolve, PAST_RETRY_MS));
  }
}

/**
 * A fill happens while the trader is elsewhere, so the page says it when the
 * next read shows it: a DCA part done, or an order gone from the open list
 * (its past entry says how it ended). Several DCA parts since the last read
 * share one toast, which links the newest; the order's own panel links each.
 */
export function useFillNotices(orders: Readonly<{ limit: readonly LimitOrder[] | null; dca: readonly DcaOrder[] }> | null | undefined, address: string | null, coinType: string, units: Units) {
  const toast = useToast();
  const seen = useRef<{ address: string | null; limit: Set<string>; dca: Map<string, number> } | null>(null);
  const active = useRef(address);
  // Null once the page is gone: a late answer must not speak for a wallet that may no longer be this one.
  useEffect(() => {
    active.current = address;
    return () => { active.current = null; };
  }, [address]);
  useEffect(() => {
    if (!orders) return;
    const previous = seen.current;
    const limit = new Set((orders.limit ?? []).map((order) => order.objectId));
    const dca = new Map(orders.dca.map((order) => [order.objectId, order.overview.tradesRemaining]));
    seen.current = { address, limit, dca };
    if (!previous || previous.address !== address || !address) return;
    const sayParts = (order: DcaOrder) => {
      const before = previous.dca.get(order.objectId);
      const { allocatedCoin, totalTrades, tradesRemaining } = order.overview;
      if (before === undefined || tradesRemaining >= before) return;
      const side = sideOf(allocatedCoin.coin, coinType);
      toast(`DCA ${side} ${totalTrades - tradesRemaining} of ${totalTrades} done`, { sub: `$${units.symbol}`, transaction: { digest: lastTrade(order), status: "confirmed", side } });
    };
    orders.dca.forEach(sayParts);
    // The last part takes the order off the open list.
    const goneDca = new Set([...previous.dca.keys()].filter((id) => !dca.has(id)));
    if (goneDca.size > 0) void pastEntries(() => pastDcaOrders(address), goneDca).then((past) => {
      if (active.current === address) past.forEach(sayParts);
    });
    const goneLimit = new Set(orders.limit === null ? [] : [...previous.limit].filter((id) => !limit.has(id)));
    if (goneLimit.size > 0) void pastEntries(() => pastLimitOrders(address), goneLimit).then((past) => {
      if (active.current !== address) return;
      for (const order of past) {
        const side = sideOf(order.allocatedCoin.coin, coinType);
        const word = { Filled: "filled", Expired: "expired", StopLossTriggered: "stopped out", Failed: "failed", Canceled: "cancelled", Active: null }[order.status];
        const traded = order.status === "Filled" || order.status === "StopLossTriggered";
        if (word) toast(`Limit ${side} ${word}`, { sub: `$${units.symbol}`, transaction: { digest: order.finished?.txnDigest ?? null, status: "confirmed", ...(traded ? { side } : {}) }, ...(order.status === "Failed" ? { tone: "error" as const } : {}) });
      }
    });
  }, [orders, address, coinType, units.symbol, toast]);
}
