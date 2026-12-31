import { bpsPercent } from "@blast/core/lib/bps.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import type { HomeHolder } from "@blast/core/web/contracts/home.ts";

/** The day's move from the coin's market read (`windows["24h"]`), in basis points. */
export type PriceMove = Readonly<{ bps: number }>;

export { priceDirection, formatChange } from "#web/components/blast-ui/blocks/coin/price-change.ts";

/** The day's move of a dollar price shown now against the read's price 24 hours back, so the move ticks with the price. */
export function liveDayMove(usdNow: string | null, openUsd: string | null): PriceMove | null {
  const bps = changeBps(usdNow, openUsd);
  return bps === null ? null : { bps };
}

export function presaleHolderShare(holder: HomeHolder) {
  if (holder.share_bps === null) return null;
  if (holder.share_bps === 0 && holder.balance !== "0") return "<0.01%";
  return bpsPercent(BigInt(holder.share_bps));
}
