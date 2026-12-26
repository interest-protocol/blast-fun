import { exactText, groupedExact } from "@blast/core/lib/exact-amount.ts";
import type { SellReturn } from "@blast/core/modules/social/contracts/trader-profiles.ts";

/** Drop extra digits instead of rounding a sell up to the next multiple or a partial loss to 100%. */
export function sellReturnLabel(value: SellReturn | null | undefined): string | null {
  if (!value) return null;
  const cost = BigInt(value.costAtoms);
  const proceeds = BigInt(value.proceedsAtoms);
  if (cost <= 0n || proceeds < 0n) return null;
  if (proceeds === cost) return "1×";
  if (proceeds < cost) {
    const loss = (cost - proceeds) * 1_000n / cost;
    return loss === 0n ? "−<0.1%" : `−${exactText({ n: loss, scale: 1 })}%`;
  }
  const multiple = proceeds * 100n / cost;
  if (multiple === 100n) return "+<1%";
  if (multiple >= 100_000n) return "≥1K×";
  return `${groupedExact({ n: multiple, scale: 2 }, multiple >= 10_000n ? 1 : 2, "floor")}×`;
}
