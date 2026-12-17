"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { CoinOrdersPlacement, useHasOrdersPlace } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { requestTradeMode } from "#web/components/blast-ui/blocks/coin/coin-trade-visibility.ts";
import { OrdersCard, type OrderRowView } from "#web/components/blast-ui/blocks/coin/OrdersCard.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { compactFigure } from "#web/lib/market-format.ts";

import type { LaunchpadSigner } from "../../transaction/signer.ts";
import { pastLimitOrders, sameCoin, type DcaOrder, type LimitOrder } from "./aftermath-orders.ts";
import { capAt, capText, shortSpan, spanText, type OrderMarket, type OrderSide } from "./order-math.ts";
import { publishMarket, useMarketFigures, useOrderSigner } from "./order-store.ts";
import { cancelOpenOrder, ensureCredential, useCoinOrders, useRefreshOrders, type OpenOrders } from "./use-orders.ts";

type Units = Readonly<{ symbol: string; memeDecimals: number; quoteDecimals: number; quoteSymbol: string }>;

/**
 * The coin page's link to orders: it shares the live cap with the ticket and
 * returns the wallet's open orders for the position slot. Pages without a
 * position slot (and coins quoted in anything but SUI) get neither.
 */
export function useCoinOrdersLink({ coinType, capUsd, quotePerToken, quoteUsd, units }: Readonly<{
  coinType: string | null;
  capUsd: string | null;
  /** Quote coins per coin, decimal-adjusted. */
  quotePerToken: string | null;
  quoteUsd: string | null;
  units: Units | null;
}>): ReactNode {
  const placed = useHasOrdersPlace();
  const cap = Number(capUsd);
  const perToken = Number(quotePerToken);
  const usd = quoteUsd === null ? null : Number(quoteUsd);
  const live = placed && coinType !== null && cap > 0 && perToken > 0;
  useEffect(() => {
    if (!coinType) return;
    publishMarket(coinType, live ? { cap, quotePerToken: perToken, quoteUsd: usd !== null && usd > 0 ? usd : null } : null);
  }, [coinType, live, cap, perToken, usd]);
  useEffect(() => () => { if (coinType) publishMarket(coinType, null); }, [coinType]);
  if (!placed || !coinType || !units) return null;
  return <CoinOrdersPlacement><WalletOrders coinType={coinType} units={units} /></CoinOrdersPlacement>;
}

function WalletOrders({ coinType, units }: Readonly<{ coinType: string; units: Units }>) {
  const address = useActiveWallet().wallet?.address ?? null;
  const figures = useMarketFigures(coinType);
  const query = useCoinOrders(address, coinType);
  const signer = useOrderSigner();
  const refresh = useRefreshOrders();
  const [error, setError] = useState<string | null>(null);
  // Without live figures (a price read down) the rows still show, with their amounts and Cancel, minus the cap.
  const market: OrderMarket = { coinType, symbol: units.symbol, decimals: units.memeDecimals, quoteType: "", quoteSymbol: units.quoteSymbol, quoteDecimals: units.quoteDecimals, ...(figures ?? { cap: 0, quotePerToken: 0, quoteUsd: null }) };
  useFillNotices(query.orders, address, coinType, units);
  if (!address) return null;
  const now = query.dataUpdatedAt;
  const rows = query.orders ? orderRows(query.orders, market, now) : query.isError ? [] : null;
  const withSigner = async (act: (current: LaunchpadSigner) => Promise<unknown>) => {
    if (!signer || signer.address !== address) {
      setError("Open Buy or Sell once so your wallet can sign, then try again.");
      throw new Error("no signer");
    }
    setError(null);
    await act(signer);
    await refresh(address);
  };
  return <OrdersCard
    rows={rows}
    limitHidden={query.orders?.limit === null}
    error={error ?? (query.isError ? "Your orders could not load. They still fill." : null)}
    onShowLimit={() => void withSigner((current) => ensureCredential(current)).catch(() => undefined)}
    onCancel={(id) => withSigner((current) => cancelOpenOrder(current, query.orders?.dca.some((order) => order.objectId === id) ? "dca" : "limit", id))}
    onNew={(mode) => requestTradeMode({ mode, side: "buy" })}
  />;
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

function limitRow(order: LimitOrder, market: OrderMarket, now: number): OrderRowView {
  const side = sideOf(order.allocatedCoin.coin, market.coinType);
  const [payDecimals, getDecimals] = side === "buy" ? [market.quoteDecimals, market.decimals] : [market.decimals, market.quoteDecimals];
  const rate = human(order.buyCoin.amount, getDecimals) / human(order.allocatedCoin.amount, payDecimals);
  const stopRate = order.outputToInputStopLossExchangeRate ?? 0;
  const left = order.allocatedCoin.amount - order.currentAmountSold;
  const forever = order.expiryTimestamp > now + 365 * 86_400_000;
  return {
    id: order.objectId,
    side,
    title: `Limit ${side}`,
    status: forever ? "No expiry" : `${shortSpan(Math.max(order.expiryTimestamp - now, 0))} left`,
    trigger: priced(market) ? `At ${capText(capAt(market, side, rate))} MC` : `Limit ${side}`,
    stop: stopRate > 0 && priced(market) ? `Stop\u00a0${capText(capAt(market, "sell", stopRate))}` : null,
    amount: amountText(left, side, market),
    refund: amountText(left, side, market),
  };
}

function dcaRow(order: DcaOrder, market: OrderMarket, now: number): OrderRowView {
  const { overview } = order;
  const side = sideOf(overview.allocatedCoin.coin, market.coinType);
  const done = overview.totalTrades - overview.tradesRemaining;
  const next = overview.nextTrade?.timestamp;
  return {
    id: order.objectId,
    side,
    title: `DCA ${side}`,
    status: `${done} of ${overview.totalTrades}${next ? ` · next ${shortSpan(Math.max(next - now, 60_000))}` : ""}`,
    trigger: `Every ${spanText(overview.intervalMs)}`,
    amount: amountText(overview.allocatedCoin.amount, side, market),
    progress: overview.totalTrades > 0 ? (done / overview.totalTrades) * 100 : 0,
    refund: amountText(overview.allocatedCoin.amount - overview.totalSpent, side, market),
  };
}

/**
 * A fill happens while the trader is elsewhere, so the page says it when the
 * next read shows it: a DCA part done, or a limit order gone from the open
 * list (its past entry says whether it filled, expired or stopped out).
 */
function useFillNotices(orders: Readonly<{ limit: readonly LimitOrder[] | null; dca: readonly DcaOrder[] }> | null | undefined, address: string | null, coinType: string, units: Units) {
  const toast = useToast();
  const seen = useRef<{ address: string | null; limit: Set<string>; dca: Map<string, number> } | null>(null);
  useEffect(() => {
    if (!orders) return;
    const previous = seen.current;
    const limit = new Set((orders.limit ?? []).map((order) => order.objectId));
    const dca = new Map(orders.dca.map((order) => [order.objectId, order.overview.tradesRemaining]));
    seen.current = { address, limit, dca };
    if (!previous || previous.address !== address || !address) return;
    for (const order of orders.dca) {
      const before = previous.dca.get(order.objectId);
      if (before !== undefined && order.overview.tradesRemaining < before) {
        const side = sideOf(order.overview.allocatedCoin.coin, coinType);
        toast(`DCA ${side} ${order.overview.totalTrades - order.overview.tradesRemaining} of ${order.overview.totalTrades} done`, { sub: `$${units.symbol}` });
      }
    }
    const gone = new Set(orders.limit === null ? [] : [...previous.limit].filter((id) => !limit.has(id)));
    if (gone.size === 0) return;
    void pastLimitOrders(address).then((past) => {
      for (const order of past.filter((entry) => gone.has(entry.objectId))) {
        const side = sideOf(order.allocatedCoin.coin, coinType);
        const word = { Filled: "filled", Expired: "expired", StopLossTriggered: "stopped out", Failed: "failed", Canceled: null, Active: null }[order.status];
        if (word) toast(`Limit ${side} ${word}`, { sub: `$${units.symbol}`, ...(order.status === "Failed" ? { tone: "error" as const } : {}) });
      }
    }).catch(() => undefined);
  }, [orders, address, coinType, units.symbol, toast]);
}
