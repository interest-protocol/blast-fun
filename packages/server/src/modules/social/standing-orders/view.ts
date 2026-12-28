import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { createQuoteOf, parQuoteTypes } from "@blast/core/modules/social/contracts/create.ts";
import { STANDING_ORDER_FILLS, type StandingOrder } from "@blast/core/modules/social/contracts/standing-orders.ts";

import type { DcaOrder, LimitOrder } from "./aftermath.ts";

export type OrderWallet = StandingOrder["wallet"];
export type OrderCoin = Readonly<{ symbol: string | null; decimals: number | null }>;
export type CoinNames = ReadonlyMap<string, OrderCoin>;

/** What people buy with, the same as on the website (`order-history.ts`): dollars, then SUI, then other quote coins. */
function quoteRank(type: string): number {
  if (parQuoteTypes().includes(type) || coreCoin(type)?.category === "Stablecoin") return 3;
  if (type === SUI_COIN_TYPE) return 2;
  return createQuoteOf(type) ? 1 : 0;
}
const coinView = (type: string, coins: CoinNames) => ({ coin_type: type, symbol: coins.get(type)?.symbol ?? null, decimals: coins.get(type)?.decimals ?? null });

type Info = Readonly<{ recipient?: string | null; created: Readonly<{ timestamp: number }>; allocatedCoin: Readonly<{ coin: string; amount: bigint }>; buyCoin: Readonly<{ coin: string }> }>;
function common(info: Info, done: Readonly<{ paid: bigint; received: bigint }>, wallet: OrderWallet, coins: CoinNames) {
  const [pay, receive] = [info.allocatedCoin.coin, info.buyCoin.coin];
  return {
    side: quoteRank(pay) >= quoteRank(receive) ? "buy" as const : "sell" as const, wallet,
    recipient: info.recipient && info.recipient !== wallet.address ? info.recipient : null,
    pay: { ...coinView(pay, coins), atoms: String(info.allocatedCoin.amount), done_atoms: String(done.paid) },
    receive: { ...coinView(receive, coins), done_atoms: String(done.received) },
    created_at_ms: info.created.timestamp,
  };
}

/** Aftermath's own `nextTrade` stays at the first one, so the next comes an interval after the last. Null when that is over: then nobody knows. */
function nextTradeMs({ nextTrade, intervalMs }: DcaOrder["overview"], lastMs: number | undefined, nowMs: number): number | null {
  const next = Math.max(nextTrade?.timestamp ?? 0, lastMs === undefined ? 0 : lastMs + intervalMs);
  return next > nowMs ? next : null;
}

export function dcaView({ objectId, trades, failed, overview }: DcaOrder, open: boolean, wallet: OrderWallet, coins: CoinNames, nowMs: number): StandingOrder {
  // A trade between other coins belongs to the keeper's route, not to the order.
  const own = trades.filter(({ allocatedCoin, buyCoin }) => allocatedCoin.coin === overview.allocatedCoin.coin && buyCoin.coin === overview.buyCoin.coin)
    .sort((a, b) => b.txnTimestamp - a.txnTimestamp);
  const done = overview.tradesRemaining === 0;
  return {
    id: objectId, kind: "dca", state: open ? "open" : done ? "completed" : "ended",
    ...common(overview, { paid: overview.totalSpent, received: overview.buyCoin.amount }, wallet, coins),
    // Aftermath gives no end. The last trade of all is one.
    ended_at_ms: !open && done ? own[0]?.txnTimestamp ?? null : null,
    dca: {
      trades: overview.totalTrades, trades_left: overview.tradesRemaining, interval_ms: overview.intervalMs, next_at_ms: open ? nextTradeMs(overview, own[0]?.txnTimestamp, nowMs) : null, failed: failed.length,
      fills: own.slice(0, STANDING_ORDER_FILLS).map(({ txnDigest, txnTimestamp, allocatedCoin, buyCoin }) => ({
        digest: txnDigest, at_ms: txnTimestamp, pay_atoms: String(allocatedCoin.amount), receive_atoms: String(buyCoin.amount),
      })),
    },
    limit: null,
  };
}

/** An order without an end has the largest number there is. */
const NO_END_MS = Date.UTC(2100, 0);
const LIMIT_STATES = { Active: "open", Canceled: "cancelled", Failed: "failed", Filled: "completed", Expired: "expired", StopLossTriggered: "stopped" } as const;
export function limitView(order: LimitOrder, wallet: OrderWallet, coins: CoinNames): StandingOrder {
  return {
    id: order.objectId, kind: "limit", state: LIMIT_STATES[order.status],
    ...common(order, { paid: order.currentAmountSold, received: order.currentAmountBought }, wallet, coins),
    ended_at_ms: order.finished?.timestamp ?? null, dca: null,
    limit: { least_atoms: String(order.buyCoin.amount), expires_at_ms: order.expiryTimestamp < NO_END_MS ? order.expiryTimestamp : null, has_stop_loss: (order.outputToInputStopLossExchangeRate ?? 0) > 0 },
  };
}

/** When something last happened to it. A DCA's failed trades count too: Aftermath doesn't say when one ended. */
export function lastMovedMs(raw: DcaOrder | LimitOrder): number {
  if (!("overview" in raw)) return raw.finished?.timestamp ?? raw.created.timestamp;
  return Math.max(raw.overview.created.timestamp, ...raw.trades.map(({ txnTimestamp }) => txnTimestamp), ...raw.failed.map(({ timestamp }) => timestamp));
}
