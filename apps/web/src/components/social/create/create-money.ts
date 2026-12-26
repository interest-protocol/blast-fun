import { exactDecimal, groupedExact } from "@blast/core/web/exact-amount.ts";
import { usd } from "@blast/core/web/format.ts";
import type { CreateDraft } from "@blast/core/web/contracts/create.ts";
import { draftQuote } from "@blast/core/modules/social/create/model.ts";
import { presaleTargetDecimals } from "@blast/core/modules/social/create/minimum-raise.ts";

/** A draft amount in full, as the presale takes it, without its coin: `400,000`, `10.50`, `0.9259`. */
export function draftNumber(draft: Pick<CreateDraft, "quote_type">, amount: number): string {
  const digits = presaleTargetDecimals(draft.quote_type);
  const smallest = 10 ** -digits;
  if (amount > 0 && amount < smallest / 2) return `<${smallest}`;
  // Whole dollars read without cents; an amount that has cents always shows them.
  if (draftQuote(draft).symbol === "USDC") return usd(amount, Math.round(amount * 100) % 100 === 0 ? 0 : 2).slice(1);
  const value = exactDecimal(Math.max(0, amount).toFixed(digits));
  return value === null ? "0" : groupedExact(value, digits);
}
