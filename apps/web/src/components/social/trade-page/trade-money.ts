/* The Trade page's figures: the wallet in parts, what waits in orders, and each type's one line. */
import { divideExact, exactAtoms, exactText } from "@blast/core/lib/exact-amount.ts";
import { atomsValue } from "@blast/core/lib/format.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import type { KeyLevel } from "#web/components/charts/kline/key-levels.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { sameCoin, type LimitOrder } from "#web/components/launchpad/trade/orders/aftermath-orders.ts";
import { orderList, type Order } from "#web/components/launchpad/trade/orders/order-history.ts";
import { shortSpan } from "#web/components/launchpad/trade/orders/order-math.ts";
import type { OpenOrders } from "#web/components/launchpad/trade/orders/use-orders.ts";

import { holdingUsd } from "../app-home/desktop/desktop-home-model.ts";
import { dollarCoin } from "../coins/swap-model.ts";

/** A dollar figure in parts; null where a coin in it has no price right now. */
export type WalletParts = Readonly<{ coins: number | null; cash: number | null; presales: number }>;

/** The header's total, in its parts: coins, the SUI and USDC to trade with, and money in presales. */
export function walletParts(state: PortfolioSummaryState): WalletParts | null {
  if (state.status !== "ready") return null;
  const { breakdown, known_breakdown: known, wallet } = state.summary;
  if (!breakdown || !wallet) return null;
  const { sui, usdc } = wallet;
  // `coins` counts the SUI and USDC too. A coin without a price is left out of the known part.
  const all = breakdown.coins ?? known?.coins ?? null;
  return {
    coins: all === null ? null : Math.max(0, all - (sui.usd ?? 0) - (usdc.usd ?? 0)),
    cash: sui.usd === null || usdc.usd === null ? null : sui.usd + usdc.usd,
    presales: (breakdown.committed ?? known?.committed ?? 0) + (breakdown.claimable ?? known?.claimable ?? 0),
  };
}

type Rate = Readonly<{ decimals: number; usd: number }>;
type Rates = ReadonlyMap<string, Rate>;

/** What one whole coin is worth: SUI, USDC and every coin the wallet holds with a price. */
export function coinRates(coins: readonly PortfolioCoin[], suiUsd: number | null | undefined): Rates {
  const rates = new Map<string, Rate>([[USDC_COIN_TYPE, { decimals: 6, usd: 1 }]]);
  if (suiUsd) rates.set(SUI_COIN_TYPE, { decimals: 9, usd: suiUsd });
  for (const coin of coins) {
    const held = atomsValue(coin.balance, coin.decimals);
    const value = holdingUsd(coin);
    const type = coinKey(coin.coin_type);
    if (type && held && value !== null && coin.decimals != null) rates.set(type, { decimals: coin.decimals, usd: value / held });
  }
  return rates;
}

/** `more`: there is more in orders than `usd` says, in a coin without a price or in limit orders not read yet. */
export type OrderMoney = Readonly<{ usd: number | null; more: boolean }>;

/**
 * What the open orders still hold. That money has left the wallet, so it stands beside the total. Null when nothing is
 * known to be in an order.
 */
export function orderMoney({ dca, limit }: OpenOrders, rates: Rates): OrderMoney | null {
  const open = orderList(dca, limit ?? [], true);
  if (open.length === 0) return null;
  const values = open.map((order) => orderUsd(order, rates));
  const known = values.filter((value) => value !== null);
  return {
    usd: known.length ? known.reduce((sum, value) => sum + value, 0) : null,
    more: limit === null || known.length < values.length,
  };
}

function orderUsd({ buy, asset, quote, remaining }: Order, rates: Rates): number | null {
  const rate = rates.get(buy ? quote : asset);
  const held = rate && atomsValue(remaining, rate.decimals);
  return rate && held != null ? held * rate.usd : null;
}

/** "2 open", and for DCA when the next trade comes: "next in 4h". Null with nothing to say. */
export function typeNote(kind: Order["kind"], orders: OpenOrders | undefined, now: number): string | null {
  if (!orders) return null;
  if (kind === "Limit") return orders.limit?.length ? `${orders.limit.length} open` : null;
  const next = orders.dca.flatMap(({ overview }) => overview.nextTrade?.timestamp ?? []).filter((at) => at > now);
  if (next.length) return `next in ${shortSpan(Math.min(...next) - now)}`;
  return orders.dca.length ? `${orders.dca.length} open` : null;
}

/** A coin's open limits as lines on its chart, in the chart's own unit: quote atoms for one coin atom. */
export function limitLines(limits: readonly LimitOrder[], coin: string, quote: string): readonly KeyLevel[] {
  return orderList([], limits, true, coin).flatMap((order) => {
    if (!order.limit || !sameCoin(order.asset, coin) || !sameCoin(order.quote, quote)) return [];
    const asked = order.limit.buyCoin.amount;
    const [quoteAtoms, coinAtoms] = order.buy ? [order.allocation, asked] : [asked, order.allocation];
    const price = divideExact(exactAtoms(quoteAtoms, 0)!, exactAtoms(coinAtoms, 0)!, 30);
    return price?.n ? [{ id: "orders" as const, price: exactText(price), label: order.buy ? "Buy" : "Sell" }] : [];
  });
}

/** Whether the page may open on a coin by itself: not on a dollar, nor on a listed coin whose market Blast doesn't chart. */
export function opensOn(coinType: string): boolean {
  const listed = coreCoin(coinType);
  return !dollarCoin(coinType) && (listed === undefined || listed.poolKey !== undefined);
}

/** The wallet's coins by what they are worth, for the coin the page opens on. */
export function dearestFirst(coins: readonly PortfolioCoin[]): readonly string[] {
  return coins.map((coin) => ({ type: coinKey(coin.coin_type), usd: holdingUsd(coin) ?? 0 }))
    .sort((a, b) => b.usd - a.usd)
    .flatMap(({ type }) => type !== null && opensOn(type) ? type : []);
}
