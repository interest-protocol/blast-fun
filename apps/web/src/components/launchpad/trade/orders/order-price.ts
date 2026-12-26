import type { ClientWithCoreApi } from "@mysten/sui/client";
import { normalizeStructTag, parseStructTag } from "@mysten/sui/utils";

import { isParQuote, quotePriceType } from "@blast/core/web/contracts/create.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
import { createMainnetClient } from "#web/components/social/sponsored-transaction.ts";
import { fetchPrices, pricesByKey } from "#web/components/social/prices/price-client.ts";

import { sameCoin } from "./aftermath-orders.ts";
import { capTexts, type OrderMarket } from "./order-math.ts";
import { OrderSignError } from "./use-orders.ts";

/**
 * An order's market caps are signed as a rate, worked out from the price on the page. A page can hold
 * an old price, so each order that signs one is checked against the coin's own pool first.
 */

/**
 * How far the pool may be from the page before nothing is signed. The nearest one-tap target is 10%
 * away, so an order let through still sits on its own side of the price, about where it was set; a
 * tighter limit would refuse orders on a busy coin for the trades of the last second.
 */
const MOST_APART = 0.03;

/** A node that has not answered by then is not going to: the trader gets the button back. */
const READ_MS = 5_000;

/** What an order signs from the page's price. */
export type SignedCaps = Readonly<{
  /** Every market cap the order holds to. */
  caps: readonly number[];
  /** One of them was typed in dollars, so the quote coin's dollar rate is signed too. */
  dollars: boolean;
}>;

/** Whole quote coins per whole coin in the pool the page charts, as Sui has it now. Throws when that cannot be read. */
export async function readPoolPrice(client: ClientWithCoreApi, market: Pick<OrderMarket, "poolKey" | "coinType" | "decimals" | "quoteType" | "quoteDecimals">): Promise<number> {
  const [venue, objectId] = market.poolKey.split(":");
  const { object } = await client.core.getObject({ objectId: objectId!, include: { json: true }, signal: AbortSignal.timeout(READ_MS) });
  const pair = parseStructTag(object.type).typeParams.map((type) => normalizeStructTag(type));
  const coinFirst = sameCoin(pair[0]!, market.coinType);
  if (!sameCoin(pair[coinFirst ? 0 : 1]!, market.coinType) || !sameCoin(pair[coinFirst ? 1 : 0]!, market.quoteType)) throw new Error("Another pair's pool");
  const state = object.json ?? {};
  // A graduated curve keeps its unsold coins, and they price nothing.
  if (JSON.stringify(state.lifecycle ?? null).includes("Migrated")) throw new Error("The curve has closed");
  const atoms = venue === "blast_curve"
    ? (atomsIn(state.virtual_quote) + atomsIn(state.real_quote_reserve)) / atomsIn(state.meme_reserve)
    // Cetus and Bluefin both keep the square root of coin B per coin A, times 2^64.
    : ((atomsIn(state.current_sqrt_price) / 2 ** 64) ** 2) ** (coinFirst ? 1 : -1);
  const price = atoms * 10 ** (market.decimals - market.quoteDecimals);
  if (!(price > 0 && Number.isFinite(price))) throw new Error("No price in the pool");
  return price;
}

/** A whole number in an object's fields. A node may write a balance as its number or as `{ value }`. */
function atomsIn(field: unknown): number {
  const value = typeof field === "object" && field !== null && "value" in field ? field.value : field;
  return typeof value === "string" && /^\d+$/.test(value) ? Number(value) : Number.NaN;
}

/** Dollars per quote coin, read again. Throws without a current one. */
async function readQuoteUsd(quoteType: string): Promise<number> {
  const type = quotePriceType(quoteType);
  const answer = await fetchPrices({ coins: [type], window: "1h" }, AbortSignal.timeout(READ_MS));
  const usd = answer && answer.as_of.lag_ms <= PORTFOLIO_PRICE_MAX_AGE_MS ? pricesByKey(answer).get(type)?.price_usd : null;
  // A dollar coin nobody prices is a dollar, as on the page.
  const rate = Number(usd ?? (isParQuote(quoteType) ? 1 : Number.NaN));
  if (!(rate > 0)) throw new Error("No dollar rate");
  return rate;
}

const apart = (ratio: number) => !(Math.abs(ratio - 1) <= MOST_APART);

/** Throws, in words for the ticket, unless the price the order is worked out from is still the coin's price. */
export async function checkOrderPrice(market: OrderMarket, { caps, dollars }: SignedCaps): Promise<void> {
  if (caps.length === 0) return;
  const [price, quoteUsd] = await Promise.all([
    readPoolPrice(createMainnetClient(), market),
    dollars ? readQuoteUsd(market.quoteType) : null,
  ]).catch(() => { throw new OrderSignError("Couldn’t check the price. Try again."); });
  const moved = price / market.quotePerToken;
  const rateMoved = quoteUsd === null ? 1 : quoteUsd / (market.quoteUsd ?? Number.NaN);
  // A target the price has already passed would fill at once, however small the move.
  const passed = caps.some((cap) => (cap < market.cap) !== (cap / market.cap < moved));
  if (!apart(moved) && !apart(rateMoved) && !passed) return;
  const now = market.cap * moved * rateMoved;
  const [is, was] = capTexts(now, market.cap);
  throw new OrderSignError(now > 0 ? `Market cap is now ${is}, not ${was}. Check the order, then try again.` : "Couldn’t check the price. Try again.");
}
