export type RecentHolderChange = Readonly<{ count: number; expiresAtMs: number }>;

const compactCount = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 2 });
const fullCount = new Intl.NumberFormat("en-US");

export function holdersLabel(count: number): string {
  return `${fullCount.format(count)} ${count === 1 ? "holder" : "holders"}`;
}

export function holdersText(count: number): string {
  return count < 1000 ? fullCount.format(count) : compactCount.format(count);
}

export function holderChangeLabel(change: number): string {
  const noun = Math.abs(change) === 1 ? "holder" : "holders";
  return `${Math.abs(change).toLocaleString("en-US")} ${change > 0 ? "more" : "fewer"} ${noun} over 5 minutes`;
}

/**
 * Holders arriving fast: at least 3 new holders in five minutes, and at least 5% of the count. The
 * row draws the count pink, the same colour as a standout volume: pink on a row always means
 * "this one is moving".
 */
export function fastHolderGrowth(holders: number | null | undefined, change: RecentHolderChange | undefined): boolean {
  return Boolean(holders && change && change.count >= 3 && change.count >= holders * 0.05);
}
