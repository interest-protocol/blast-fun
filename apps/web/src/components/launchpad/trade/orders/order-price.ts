import type { ClientWithCoreApi } from "@mysten/sui/client";
import { normalizeStructTag, parseStructTag } from "@mysten/sui/utils";

import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
import { createMainnetClient } from "#web/components/social/sponsored-transaction.ts";
import { fetchPrices, pricesByKey } from "#web/components/social/prices/price-client.ts";

import { sameCoin } from "./aftermath-orders.ts";
import { capTexts, type OrderMarket } from "./order-math.ts";
import { correctMarket, rateHeldMs, rateSince } from "./order-store.ts";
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

/** What a fraction may lose in the arithmetic: a target this near the price is at it. */
const ROUNDING = 1e-9;

/** Two market caps closer than this read as one, so a message never names both. */
const SAME_CAP = 0.001;

/** A node that has not answered by then is not going to: the trader gets the button back. */
const READ_MS = 5_000;

/** A node this far behind answers with an old price. Sui's clock moves several times a second. */
const NODE_BEHIND_MS = 15_000;
/** Sui's own clock, read with the pool: it says how current the node is. */
const CLOCK = "0x6";

/** A market cap an order holds to. One typed in dollars leans on the quote coin's dollar rate too; a percent does not. */
export type SignedCap = Readonly<{ cap: number; inDollars: boolean }>;

/** Whole quote coins per whole coin in the pool the page charts, as Sui has it now. `now` is the time by our server. Throws when it cannot be read. */
export async function readPoolPrice(client: ClientWithCoreApi, market: Pick<OrderMarket, "poolKey" | "coinType" | "decimals" | "quoteType" | "quoteDecimals">, now: () => number): Promise<number> {
  const [venue, objectId] = market.poolKey.split(":");
  const { objects } = await client.core.getObjects({ objectIds: [objectId!, CLOCK], include: { json: true }, signal: AbortSignal.timeout(READ_MS) });
  const [object, clock] = objects;
  if (!object || !clock || object instanceof Error || clock instanceof Error) throw new Error("No pool");
  if (!(Math.abs(now() - atomsIn(clock.json?.timestamp_ms)) <= NODE_BEHIND_MS)) throw new Error("The node is behind");
  const pair = parseStructTag(object.type).typeParams.map((type) => normalizeStructTag(type));
  const coinFirst = sameCoin(pair[0]!, market.coinType);
  if (!sameCoin(pair[coinFirst ? 0 : 1]!, market.coinType) || !sameCoin(pair[coinFirst ? 1 : 0]!, market.quoteType)) throw new Error("Another pair's pool");
  const state = object.json ?? {};
  const curve = venue === "blast_curve";
  // A curve trades only while it is live: a graduated one keeps its unsold coins, and they price nothing.
  if (curve ? !JSON.stringify(state.lifecycle ?? null).includes('"Live"') : state.is_pause === true || state.is_paused === true || !(atomsIn(state.liquidity) > 0)) throw new Error("The pool is closed");
  const atoms = curve
    ? (atomsIn(state.virtual_quote) + atomsIn(state.real_quote_reserve)) / atomsIn(state.meme_reserve)
    // Cetus and Bluefin both keep the square root of coin B per coin A, times 2^64.
    : ((atomsIn(state.current_sqrt_price) / 2 ** 64) ** 2) ** (coinFirst ? 1 : -1);
  const price = atoms * 10 ** (market.decimals - market.quoteDecimals);
  if (!(price > 0 && Number.isFinite(price))) throw new Error("No price in the pool");
  return price;
}

/**
 * Our server's clock, as a device's own may be wrong. It counts from the question, so a slow answer puts it ahead,
 * never behind: a node or a dollar rate then looks older than it is, not newer.
 */
async function serverClock(): Promise<() => number> {
  const asked = performance.now();
  const response = await fetch("/api/launchpad/market/clock", { cache: "no-store", signal: AbortSignal.timeout(READ_MS) });
  const time = response.ok ? Number(await response.text()) : Number.NaN;
  return () => time + performance.now() - asked;
}

/** A whole number in an object's fields. A node may write a balance as its number or as `{ value }`. */
function atomsIn(field: unknown): number {
  const value = typeof field === "object" && field !== null && "value" in field ? field.value : field;
  return typeof value === "string" && /^\d+$/.test(value) ? Number(value) : Number.NaN;
}

/** Dollars per quote coin, read again, and when that was its price. */
async function readQuoteUsd({ quoteType, quoteSymbol }: OrderMarket): Promise<Readonly<{ usd: number; at: number }>> {
  const type = quotePriceType(quoteType);
  const answer = await fetchPrices({ coins: [type], window: "1h" }, AbortSignal.timeout(READ_MS));
  if (!answer || !(answer.as_of.lag_ms <= PORTFOLIO_PRICE_MAX_AGE_MS)) throw new Error("No current dollar rate");
  const read = pricesByKey(answer).get(type);
  const usd = Number(read?.price_usd ?? Number.NaN);
  if (!(usd > 0)) throw noRate(quoteSymbol);
  return { usd, at: read?.price_as_of_ms ?? 0 };
}

type PriceNow = Readonly<{ quotePerToken: number; rate: Readonly<{ usd: number; ageMs: number }> | null }>;

/** The pool is read last, so its price never ages while the dollar rate or the time is awaited. */
async function readNow(market: OrderMarket, inDollars: boolean): Promise<PriceNow> {
  const [now, rate] = await Promise.all([serverClock(), inDollars ? readQuoteUsd(market) : null]);
  const quotePerToken = await readPoolPrice(createMainnetClient(), market, now);
  if (!rate) return { quotePerToken, rate };
  const ageMs = now() - rate.at;
  if (!(ageMs <= PORTFOLIO_PRICE_MAX_AGE_MS && ageMs >= -NODE_BEHIND_MS)) throw noRate(market.quoteSymbol);
  return { quotePerToken, rate: { usd: rate.usd, ageMs: Math.max(0, ageMs) } };
}

const apart = (ratio: number) => !(Math.abs(ratio - 1) <= MOST_APART);

const noPrice = () => new OrderSignError("Couldn’t check the price. Try again.");

/** A quiet coin's dollar price can stay old for hours, so trying again would not help: a percent needs none. */
const noRate = (quoteSymbol: string) => new OrderSignError(`No fresh dollar price for ${quoteSymbol}. Set a percent instead.`);

/**
 * Throws, in words for the ticket, unless the price the order is worked out from is still the coin's price.
 * A price that is not goes to the ticket, so the next press starts from the right one.
 */
export async function checkOrderPrice(market: OrderMarket, caps: readonly SignedCap[]): Promise<void> {
  if (caps.length === 0) return;
  const { quotePerToken, rate } = await readNow(market, caps.some(({ inDollars }) => inDollars))
    .catch((error: unknown) => { throw error instanceof OrderSignError ? error : noPrice(); });
  const moved = quotePerToken / market.quotePerToken;
  const rateMoved = rate ? rate.usd / (market.quoteUsd ?? Number.NaN) : 1;
  // A target the price has reached would fill at once, however small the move.
  const reached = (cap: number, now: number) => (cap < market.cap ? cap / market.cap >= now * (1 - ROUNDING) : cap / market.cap <= now * (1 + ROUNDING));
  const priceLeft = apart(moved) || caps.some(({ cap }) => reached(cap, moved));
  const leftAt = (dollars: number) => apart(dollars) || caps.some(({ cap, inDollars }) => inDollars && reached(cap, moved * dollars));
  const rateLeft = leftAt(rateMoved);
  // The page's own dollar rate may have moved since the press, and its ticket with it.
  const pageLeft = rate !== null && leftAt(rateSince(market));
  if (!priceLeft && !rateLeft && !pageLeft) return;
  // The page may have had its dollar rate after this one was made. Then neither is known to be the newer.
  const newer = rate !== null && rate.ageMs < rateHeldMs(market) ? rate : null;
  if (!priceLeft && !pageLeft && !newer) throw noPrice();
  // In words, the cap the ticket shows from here on.
  const now = correctMarket(market, quotePerToken, newer) ?? market.cap * moved * (newer ? rateMoved : 1);
  if (!(now > 0)) throw noPrice();
  const [is, was] = capTexts(now, market.cap);
  throw new OrderSignError(Math.abs(now / market.cap - 1) < SAME_CAP ? "The price just moved. Check the order, then try again." : `Market cap is now ${is}, not ${was}. Check the order, then try again.`);
}
