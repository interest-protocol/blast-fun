/**
 * A presale raising now, as a Home row shows it: what it raised and its target, compact in the
 * raise coin ("$7.3K" of "$10K", "1.2K SUI"), and its backers. A presale is a normal lane row
 * (Jose, 2026-12-17): it moves New → Bonding by its fill like a curve, and its one action is commit.
 */
export type SaleRaise = Readonly<{ raised: string; target: string; backers: number }>;

/** What a presale row says to assistive tech after its name: "presale, 42% raised, $4.2K of $10K, 12 backers". */
export function saleRaiseWords(presale: SaleRaise, progress: number | null): readonly string[] {
  return [
    "presale",
    ...(progress === null ? [] : [`${Math.floor(progress)}% raised`]),
    `${presale.raised} of ${presale.target}`,
    `${presale.backers} ${presale.backers === 1 ? "backer" : "backers"}`,
  ];
}
