import { exactAtoms, groupedExact } from "@blast/core/web/exact-amount.ts";
import type { SocialPresaleSummary } from "@blast/core/web/contracts/presales.ts";

export function fundingCap(sale: Pick<SocialPresaleSummary, "target_atoms" | "quote_decimals" | "quote_symbol">): string | null {
  const target = exactAtoms(sale.target_atoms, sale.quote_decimals);
  return target === null || target.n <= 0n ? null : `${groupedExact(target, sale.quote_decimals)} ${sale.quote_symbol}`;
}
