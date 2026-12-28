/* The Trade page's figures: the wallet in parts, what waits in orders, and each type's one line. */
import { divideExact, exactAtoms, exactText } from "@blast/core/lib/exact-amount.ts";
import { atomsValue, HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import { headerDollars } from "#web/components/blast-ui/header-figures.ts";
import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import type { KeyLevel } from "#web/components/charts/kline/key-levels.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { sameCoin, type LimitOrder } from "#web/components/launchpad/trade/orders/aftermath-orders.ts";
import { orderList, type Order } from "#web/components/launchpad/trade/orders/order-history.ts";

import { holdingUsd } from "../app-home/desktop/desktop-home-model.ts";
import { dollarCoin } from "../coins/swap-model.ts";

/** A dollar figure in parts; null where a coin in it has no price right now. */
export type WalletParts = Readonly<{ coins: number | null; presales: number }>;

/** The header's total, in its parts: every coin, SUI and USDC too, and money in presales. */
export function walletParts(state: PortfolioSummaryState): WalletParts | null {
  if (state.status !== "ready") return null;
  const { breakdown, known_breakdown: known, wallet } = state.summary;
  if (!breakdown || !wallet) return null;
  return {
    // A coin without a price is left out of the known part.
    coins: breakdown.coins ?? known?.coins ?? null,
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

/**
 * What an order still holds, in dollars. That money has left the wallet, so it stands beside the wallet's own total. Null
 * without a price.
 */
export function orderUsd({ buy, asset, quote, remaining }: Order, rates: Rates): number | null {
  const rate = rates.get(coinKey(buy ? quote : asset) ?? "");
  const held = rate && atomsValue(remaining, rate.decimals);
  return rate && held != null ? held * rate.usd : null;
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

/** The coins the wallet has money in, held or in an order, by how much: the page opens on the first. Not on its cash. */
export function dearestFirst(coins: readonly PortfolioCoin[], orders: readonly Order[], rates: Rates): readonly string[] {
  return [
    ...coins.map((coin) => ({ type: coinKey(coin.coin_type), usd: holdingUsd(coin) ?? 0 })).filter(({ type }) => type !== SUI_COIN_TYPE),
    ...orders.map((order) => ({ type: coinKey(order.asset), usd: orderUsd(order, rates) ?? 0 })),
  ].sort((a, b) => b.usd - a.usd)
    .flatMap(({ type }) => type !== null && opensOn(type) ? type : []);
}

/** Written as the total is, so a trader can add the rows up. */
export function moneyText(usd: number | null, hidden: boolean): string {
  return hidden ? HIDDEN_AMOUNT : headerDollars(usd) ?? "Unpriced";
}

/** A sum in a few characters, or how many are in it while the money is hidden or has no price. */
export function sizeText({ usd, more }: Readonly<{ usd: number | null; more: boolean }>, count: number, hidden: boolean): string {
  const size = hidden ? null : headerDollars(usd, true);
  return size ? size + (more ? "+" : "") : String(count);
}

/** A sum in dollars, with a "+" when something in it could not be counted. */
export const sumText = ({ usd, more }: Readonly<{ usd: number | null; more: boolean }>, hidden: boolean): string => moneyText(usd, hidden) + (more && usd !== null && !hidden ? "+" : "");
