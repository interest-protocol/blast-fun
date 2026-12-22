import { holdersLabel } from "./holder-count-text.ts";

/**
 * A presale raising now, as a Home row shows it: what it raised and its target, compact in the
 * raise coin ("$7.3K" of "$10K", "1.2K SUI"), its backers, and its clock ("6h left", "Funded") where
 * a coin shows its age. A presale is a normal lane row
 * (Jose, 2026-12-17): it moves New → Bonding by its fill like a curve, and its one action is commit.
 */
export type SaleRaise = Readonly<{ raised: string; target: string; backers: number; clock: string }>;

/**
 * What a presale row says to assistive tech after its name: "presale, 42% raised, $4.2K of $10K, 12 backers, 6h left".
 * `withBackers` is false where the row's own meta line already says them (it says nothing for none).
 */
export function saleRaiseWords(presale: SaleRaise, progress: number | null, withBackers = true): readonly string[] {
  return [
    "presale",
    ...(progress === null ? [] : [`${Math.floor(progress)}% raised`]),
    `${presale.raised} of ${presale.target}`,
    ...(withBackers ? [holdersLabel(presale.backers, "backer")] : []),
    presale.clock,
  ];
}
