import type { Frozen } from "./plan.ts";

export const DAY_MS = 86_400_000n;
export const MINIMUM_PAYOUT_USD = 100;

/** Compare the USD value of the holder budget without rounding either asset. */
export function meetsPayoutMinimum(
  quote: bigint,
  quotePrice: Frozen["quotePrice"],
  minimumUsd: number,
  meme = 0n,
  memePrice: Frozen["memePrice"] = null,
): boolean {
  if (quote < 0n || meme < 0n) return false;
  if (quote === 0n) return memePrice !== null &&
    meme * BigInt(memePrice.numerator) >= BigInt(minimumUsd) * BigInt(memePrice.denominator);
  if (quotePrice === null) return false;
  const quoteNumerator = quote * BigInt(quotePrice.numerator);
  const quoteDenominator = BigInt(quotePrice.denominator);
  const minimum = BigInt(minimumUsd);
  if (memePrice === null) return quoteNumerator >= minimum * quoteDenominator;
  const memeNumerator = meme * BigInt(memePrice.numerator);
  const memeDenominator = BigInt(memePrice.denominator);
  return quoteNumerator * memeDenominator + memeNumerator * quoteDenominator >=
    minimum * quoteDenominator * memeDenominator;
}

type Budget = Pick<Frozen, "grossMeme" | "grossQuote" | "reserve" | "memePrice" | "quotePrice" | "endMs" | "payoutAnchorMs">;

/** The clock follows funded periods. Skips carry the original anchor and the unspent fees. */
export function payoutDue(budget: Budget): boolean {
  const { payoutAnchorMs, endMs, memePrice, quotePrice } = budget;
  if (payoutAnchorMs === undefined || !memePrice) return false;
  const meme = BigInt(budget.grossMeme);
  const quote = BigInt(budget.grossQuote) - BigInt(budget.reserve);
  if (quote < 0n || meme + quote === 0n) return false;
  // Reimbursing gas also needs a Quote price, even on the weekly path.
  if (BigInt(budget.reserve) > 0n && !quotePrice) return false;
  return BigInt(endMs) >= BigInt(payoutAnchorMs) + 7n * DAY_MS ||
    meetsPayoutMinimum(quote, quotePrice, MINIMUM_PAYOUT_USD, meme, memePrice);
}

export function canPublish(f: Frozen): boolean {
  return f.payoutPolicy === "weekly-or-usd" && payoutDue(f);
}
