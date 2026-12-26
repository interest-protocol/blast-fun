import { formatVestingAmount } from "@blast/core/modules/vesting/model.ts";
import { groupedExact, shortFloorExact } from "@blast/core/lib/exact-amount.ts";

export function exactAmount(
  value: bigint | string,
  decimals: number | null,
): string {
  const raw = formatVestingAmount(value, decimals);
  const [whole, fraction] = raw.replace(/ atoms$/, "").split(".");
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${grouped}${fraction ? `.${fraction}` : ""}${decimals === null ? " atoms" : ""}`;
}

/** Display only; transaction amounts and editable inputs retain their exact atoms. */
export function displayVestingAmount(
  value: bigint | string,
  decimals: number | null,
): string {
  const atoms = BigInt(value);
  if (decimals === null) {
    return `${groupedExact({ n: atoms, scale: 0 }, 0)} atoms`;
  }
  const amount = groupedExact({ n: atoms, scale: decimals }, 2, "floor");
  return atoms > 0n && amount === "0" ? "<0.01" : amount;
}

/** A list's figure. Without the coin's decimals its size is not known, so the row shows a dash, never raw units. */
export const listVestingAmount = (value: bigint | string, decimals: number | null) =>
  decimals === null ? "—" : compactVestingAmount(value, decimals);

/** The list floors compact figures. The detail and signing flow keep every atom. */
export function compactVestingAmount(value: bigint | string, decimals: number | null) {
  const n = BigInt(value);
  return decimals !== null && n >= 1000n * 10n ** BigInt(decimals)
    ? shortFloorExact({ n, scale: decimals })
    : displayVestingAmount(n, decimals);
}
