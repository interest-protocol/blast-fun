/** One coin a dev made, and what they did with their own part of it. Whatever is not known is null. */
export type DevCoin = Readonly<{
  coinType: string; symbol: string; iconUrl: string | null;
  launchedMs: number | null; graduated: boolean;
  capUsd: string | null; highUsd: string | null;
  bag: "holds" | "sold_part" | "sold_all" | null;
  soldBps: number | null; lastSellMs: number | null;
}>;

const DAY = 86_400_000;

/** `Sold all, day 1`: a dev who left, and how soon. Selling a part says how much. */
export function bagText({ bag, soldBps, launchedMs, lastSellMs }: DevCoin): string | null {
  if (bag === null) return null;
  if (bag === "holds") return "Still holds";
  if (bag === "sold_part") return soldBps === null ? "Sold some" : soldBps < 100 ? "Sold under 1%" : `Sold ${Math.floor(soldBps / 100)}%`;
  return launchedMs === null || lastSellMs === null || lastSellMs < launchedMs ? "Sold all" : `Sold all, day ${(Math.floor((lastSellMs - launchedMs) / DAY) + 1).toLocaleString("en-US")}`;
}
