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
