const compactCount = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 2 });
const fullCount = new Intl.NumberFormat("en-US");

export function holdersLabel(count: number): string {
  return `${fullCount.format(count)} ${count === 1 ? "holder" : "holders"}`;
}

export function holdersText(count: number): string {
  return count < 1000 ? fullCount.format(count) : compactCount.format(count);
}
