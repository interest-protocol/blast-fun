import { compareExact, divideExact, exactDecimal, exactText, multiplyExact } from "@blast/core/lib/exact-amount.ts";
import { fieldNumber } from "@blast/core/lib/format.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { CREATE_QUOTE_TYPE, createQuoteOf, presaleMaxTarget, type CreateDraft, type CreateIssue } from "@blast/core/modules/social/contracts/create.ts";

/** One bitcoin is worth so much that a target in cents of it would be too coarse. No target is finer than the coin's atoms. */
export function presaleTargetDecimals(quoteType: string): number {
  const coin = coreCoin(quoteType);
  return coin?.category === "Bitcoin" ? Math.min(4, coin.decimals) : 2;
}

/** Round up at the precision the draft and the final transaction both accept. */
export function minimumPresaleTarget(quoteType: string, quoteUsd: string | null): number | null {
  const price = exactDecimal(quoteType === CREATE_QUOTE_TYPE ? "1" : quoteUsd);
  if (!price?.n) return null;
  const usd = { n: 1_000n, scale: 0 };
  const down = divideExact(usd, price, presaleTargetDecimals(quoteType))!;
  const n = compareExact(multiplyExact(down, price), usd) < 0 ? down.n + 1n : down.n;
  const target = Number(exactText({ n, scale: down.scale }));
  return Number.isFinite(target) ? target : null;
}

export function minimumRaiseIssue(draft: Pick<CreateDraft, "target" | "quote_type">, quoteUsd: string | null): CreateIssue | null {
  const minimum = minimumPresaleTarget(draft.quote_type, quoteUsd);
  if (minimum === null) {
    return { section: "raise", path: "target", message: "Wait for a price or choose another raise coin." };
  }
  // So cheap a coin that no allowed target is worth the minimum.
  if (minimum > presaleMaxTarget(draft.quote_type)) return { section: "raise", path: "target", message: "Use another raise coin." };
  if (draft.target >= minimum) return null;

  const symbol = createQuoteOf(draft.quote_type)?.symbol;
  const amount = fieldNumber(minimum, presaleTargetDecimals(draft.quote_type));
  return { section: "raise", path: "target", message: `Set a target of at least ${amount}\u00a0${symbol === "TEST_SUI" ? "TSUI" : symbol}.` };
}
