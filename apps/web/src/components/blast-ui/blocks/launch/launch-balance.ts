import { atLeastPow10, groupedExact, shiftExact, shortFloorExact, type Exact } from "@blast/core/lib/exact-amount.ts";

/** Display only. Never round a holding up to a spendable amount or show dust as zero. */
export function balanceLabel(value: Exact): string {
  if (value.n > 0n && !atLeastPow10(value, -2)) return "<0.01";
  if (atLeastPow10(value, 12)) return groupedExact(shiftExact(value, 12), atLeastPow10(value, 15) ? 0 : 2, "floor") + "T";
  if (atLeastPow10(value, 3)) return shortFloorExact(value);
  return groupedExact(value, 2, "floor");
}
