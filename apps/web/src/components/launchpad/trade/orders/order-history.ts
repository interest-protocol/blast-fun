import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { normalizeStructTag } from "@mysten/sui/utils";
import { createQuoteOf, PRESALE_PAR_QUOTE_TYPES } from "@blast/core/web/contracts/create.ts";
import { PRICE_TIER_SPAN_MS, type SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";
import { sameCoin, type DcaOrder, type LimitOrder } from "./aftermath-orders.ts";

export type Fill = Readonly<{ at: number; digest: string; paid: bigint; received: bigint }>;
export type Order = ReturnType<typeof describeOrder>;

function quotePriority(type: string) {
  if (PRESALE_PAR_QUOTE_TYPES.includes(type) || coreCoin(type)?.category === "Stablecoin") return 3;
  if (type === normalizeStructTag("0x2::sui::SUI")) return 2;
  return createQuoteOf(type) ? 1 : 0;
}

function executions(order: DcaOrder): Fill[] {
  return order.trades.flatMap(trade => {
    if (!sameCoin(trade.allocatedCoin.coin, order.overview.allocatedCoin.coin) ||
        !sameCoin(trade.buyCoin.coin, order.overview.buyCoin.coin)) return [];
    const paid = BigInt(trade.allocatedCoin.amount);
    const received = BigInt(trade.buyCoin.amount);
    return paid > 0n && received > 0n && trade.txnTimestamp > 0
      ? [{ paid, received, at: trade.txnTimestamp, digest: trade.txnDigest }] : [];
  }).sort((a, b) => a.at - b.at);
}

function isBuy(input: string, output: string, coin?: string) {
  const difference = quotePriority(input) - quotePriority(output);
  return difference === 0 && coin ? sameCoin(output, coin) : difference >= 0;
}

function orderStatus(limit: LimitOrder | null, dca: DcaOrder | null, paid: bigint, active: boolean) {
  if (!limit) return active ? "Active" : dca?.overview.tradesRemaining === 0 ? "Completed" : "Ended";
  if (limit.status === "Active") return paid ? "Partly filled" : "Waiting";
  return limit.status === "StopLossTriggered" ? "Stopped out" : limit.status;
}

export function limitDistance(buy: boolean, target: number, price: number) {
  const gap = (target / price - 1) * 100;
  if (buy ? gap >= 0 : gap <= 0) return "At limit or better";
  return (Math.abs(gap) < .1 ? "<0.1" : Math.abs(gap).toFixed(1)) + (buy ? "% drop needed" : "% rise needed");
}

export function describeOrder(raw: DcaOrder | LimitOrder, active: boolean, coin?: string) {
  const dca = "overview" in raw ? raw : null;
  const limit = "overview" in raw ? null : raw;
  const info = "overview" in raw ? raw.overview : raw;
  const input = normalizeStructTag(info.allocatedCoin.coin);
  const output = normalizeStructTag(info.buyCoin.coin);
  const buy = isBuy(input, output, coin);
  const fills = dca ? executions(dca) : [];
  const paid = "overview" in raw ? raw.overview.totalSpent : raw.currentAmountSold;
  const received = limit ? limit.currentAmountBought : info.buyCoin.amount;
  const status = orderStatus(limit, dca, paid, active);
  return {
    id: raw.objectId, kind: dca ? "DCA" as const : "Limit" as const, buy, status, active,
    asset: buy ? output : input, quote: buy ? input : output, created: info.created,
    recipient: info.recipient, remaining: info.allocatedCoin.amount > paid ? info.allocatedCoin.amount - paid : 0n,
    allocation: info.allocatedCoin.amount, paid, received, fills, dca, limit,
  };
}

export function orderList(dca: readonly DcaOrder[], limits: readonly LimitOrder[], active: boolean, coin?: string) {
  return [...dca, ...limits].filter(raw => {
    const info = "overview" in raw ? raw.overview : raw;
    return !coin || sameCoin(info.allocatedCoin.coin, coin) || sameCoin(info.buyCoin.coin, coin);
  }).map(raw => describeOrder(raw, active, coin)).sort((a, b) => b.created.timestamp - a.created.timestamp);
}

/** Ratios for display only. Divide the summed base units once, including unequal fills. */
export function orderPrices(order: Order, assetDecimals: number, quoteDecimals: number) {
  const price = (paid: bigint, received: bigint) => {
    if (paid <= 0n || received <= 0n) return null;
    return Number(order.buy ? paid : received) / Number(order.buy ? received : paid) * 10 ** (assetDecimals - quoteDecimals);
  };
  const average = price(order.paid, order.received);
  const target = order.limit ? price(order.allocation, order.limit.buyCoin.amount) : null;
  const fills = order.fills.map(fill => ({ ...fill, value: price(fill.paid, fill.received)! }));
  return { average, target, fills };
}

export type Point = Readonly<{ at: number; value: number }>;

/** Compare like units only. Never convert historical prices with today's quote. */
export function marketPoints(asset: SocialPriceHistory | undefined, quote: SocialPriceHistory | undefined, quoteType: string): Point[] {
  if (!asset) return [];
  if (asset.quote && sameCoin(asset.quote.coin_type, quoteType)) {
    return asset.quote.points.map(([at, value]) => ({ at, value: Number(value) }));
  }
  if (!quote) return [];
  const span = Math.max(PRICE_TIER_SPAN_MS[asset.tier], PRICE_TIER_SPAN_MS[quote.tier]);
  const bucket = (at: number) => Math.floor(at / span);
  const rates = new Map(quote.points.map(([at, value]) => [bucket(at), Number(value)]));
  return asset.points.flatMap(([at, price]) => {
    const rate = rates.get(bucket(at));
    return rate && rate > 0 && Number(price) > 0 ? [{ at, value: Number(price) / rate }] : [];
  });
}

export function orderTitle(order: Order, asset: string, quote: string) {
  if (order.active) return order.buy ? "Buying " + asset : "Sell " + asset + " for " + quote;
  if (!order.paid) return (order.buy ? "Buy " : "Sell ") + asset;
  return (order.buy ? "Bought " : "Sold ") + asset;
}
