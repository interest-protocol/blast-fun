import { createContext } from "react";
import type { KeyLevelId } from "#web/components/blast-ui/blocks/coin/overlay-choices.ts";
import { compareExact, divideExact, exactAtoms, exactDecimal, exactText, multiplyExact } from "@blast/core/lib/exact-amount.ts";

export { KEY_LEVEL_HINTS, KEY_LEVEL_IDS, KEY_LEVEL_LABELS, type KeyLevelId } from "#web/components/blast-ui/blocks/coin/overlay-choices.ts";

/**
 * Horizontal reference prices on the coin chart. Each `price` is in quote atoms per coin atom, the unit candle
 * prices arrive in, so the chart scales it to price or market cap exactly as it scales the candles. `usd`, in dollars
 * per coin atom, is what a past price was worth then; without it a dollar chart uses the quote coin's price now.
 */
export type KeyLevel = Readonly<{ id: KeyLevelId; price: string; usd?: number | null; note?: string; /** Its own name, where one switch draws several lines. */ label?: string }>;

/** The reference lines the chart draws, already resolved from their sources and the viewer's switches. */
export const KeyLevels = createContext<readonly KeyLevel[]>([]);
/** Whether the viewer wants the chart's high named, also where no read knows it and the candles alone say it. */
export const NameChartHigh = createContext(true);
/** The viewer's open limit orders on the coin, on a page that reads them. */
export const OrderLevels = createContext<readonly KeyLevel[]>([]);
/**
 * A bonding coin page's graduation: the projected price (`graduationPrice`) and the raise it completes at, in the words
 * the bonding bar uses ("1,420 SUI"), so the chart's line and the bar name one target. Null off a curve.
 */
export type Graduation = Readonly<{ price: string; target: string | null }>;
export const GraduationLevel = createContext<Graduation | null>(null);

/** The graduation line's name: the raise it completes at, as the bonding bar counts it, beside its market cap. */
export function graduationNote(target: string | null) {
  return target ? `${target} raised` : undefined;
}

type CurveReserves = Readonly<{
  memeReserve: bigint | null; virtualQuote: bigint | null; quoteReserve: bigint | null; graduationTarget: bigint | null;
}>;

/**
 * The curve's price when its raise completes, in quote atoms per coin atom.
 *
 * The curve is constant product over virtual plus real quote: k = memeReserve × (virtualQuote + quoteReserve).
 * It completes when real quote reaches the target, so the quote side is then `virtualQuote + graduationTarget`
 * and the coin left on the curve is k divided by that, rounded up as the contract rounds. The price there is the
 * quote side over the coin side. Projecting from the reserves now along buys alone accounts for every sell so far,
 * including its 5% burn, which leaves fewer coins on the curve; a later sell moves the projection again.
 * Null once the target is reached or when a reserve is unknown.
 */
export function graduationPrice(curve: CurveReserves | null | undefined): string | null {
  if (!curve) return null;
  const { memeReserve, virtualQuote, quoteReserve, graduationTarget } = curve;
  if (memeReserve === null || virtualQuote === null || quoteReserve === null || graduationTarget === null) return null;
  if (memeReserve <= 0n || quoteReserve >= graduationTarget) return null;
  const terminal = virtualQuote + graduationTarget;
  const left = (memeReserve * (virtualQuote + quoteReserve) + terminal - 1n) / terminal;
  if (left <= 0n) return null;
  const price = divideExact(exactAtoms(terminal, 0)!, exactAtoms(left, 0)!, 30);
  return price ? exactText(price) : null;
}

/** The highest of some decimal prices, exactly; null for none. */
export function highestPrice(prices: Iterable<string>): string | null {
  let best: { text: string; value: NonNullable<ReturnType<typeof exactDecimal>> } | null = null;
  for (const text of prices) {
    const value = exactDecimal(text);
    if (value && (!best || compareExact(value, best.value) > 0)) best = { text, value };
  }
  return best?.text ?? null;
}

/**
 * The holder's average entry in quote atoms per coin atom: the USD cost of the coins their history accounts for,
 * over those coins, at the quote coin's dollar rate now. Null when the cost or the rate is unknown.
 */
export function entryPrice(basisUsd: string | null | undefined, trackedAtoms: string | bigint | null | undefined, quoteUsd: string | null | undefined, quoteDecimals: number | null): string | null {
  const basis = exactDecimal(basisUsd);
  const held = exactAtoms(trackedAtoms ?? null, 0);
  const rate = exactDecimal(quoteUsd);
  if (!basis?.n || !held?.n || !rate?.n || quoteDecimals === null) return null;
  const price = divideExact(multiplyExact(basis, exactAtoms(10n ** BigInt(quoteDecimals), 0)!), multiplyExact(held, rate), 30);
  return price?.n ? exactText(price) : null;
}
