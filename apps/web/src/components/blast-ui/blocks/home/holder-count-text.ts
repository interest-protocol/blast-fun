import { shortQty } from "@blast/core/lib/format.ts";

export type RecentHolderChange = Readonly<{ count: number; expiresAtMs: number }>;

const fullCount = new Intl.NumberFormat("en-US");

/** "1,204 holders", or "23 backers" for a presale, whose coin nobody holds yet. */
export function holdersLabel(count: number, noun: "holder" | "backer" = "holder"): string {
  return `${fullCount.format(count)} ${noun}${count === 1 ? "" : "s"}`;
}

/** A count the way the whole board writes it, cards and List alike: grouped to 9,999 ("4,100"), then short ("18.4K"). */
export function holdersText(count: number): string {
  return count < 10_000 ? fullCount.format(count) : shortQty(count);
}

export function holderChangeLabel(change: number): string {
  const noun = Math.abs(change) === 1 ? "holder" : "holders";
  return `${Math.abs(change).toLocaleString("en-US")} ${change > 0 ? "more" : "fewer"} ${noun} over 5 minutes`;
}

/**
 * Holders arriving fast: at least 10 holders (the lane minimum), at least 3 new holders in five
 * minutes, and at least 5% of the count. The
 * row emphasizes the count, as it does a standout volume. Extra weight indicates
 * "this one is moving".
 */
export function fastHolderGrowth(holders: number | null | undefined, change: RecentHolderChange | undefined): boolean {
  return Boolean(holders && holders >= 10 && change && change.count >= 3 && change.count >= holders * 0.05);
}
