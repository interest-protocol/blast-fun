import type { FeedItemPresale } from "@blast/core/web/contracts/items.ts";
import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";

/** The presale page a post falls back to. */
export function presaleHref(presaleId: string): string {
  return `/presale/${presaleId}`;
}

/** A sale's coin as its links pass it on. The page opens on a market, and so with a loading picture, only once the sale migrated. */
export function saleCoin({ symbol, name, icon_url: logo, coin_type: address, lifecycle }: FeedItemPresale): OpeningCoin {
  return { symbol, name, logo: logo || null, ...(address ? { address } : {}), ...(lifecycle === "migrated" ? { kind: "graduated" } : {}) };
}
