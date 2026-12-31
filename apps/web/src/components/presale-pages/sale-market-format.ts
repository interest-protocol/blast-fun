import { bpsPercent } from "@blast/core/lib/bps.ts";
import type { HomeHolder } from "@blast/core/web/contracts/home.ts";

/** The day's move from the coin's market read (`windows["24h"]`), in basis points. */
export type PriceMove = Readonly<{ bps: number }>;

export { priceDirection, formatChange } from "#web/components/blast-ui/blocks/coin/price-change.ts";

export function presaleHolderShare(holder: HomeHolder) {
  if (holder.share_bps === null) return null;
  if (holder.share_bps === 0 && holder.balance !== "0") return "<0.01%";
  return bpsPercent(BigInt(holder.share_bps));
}
