import type { SocialPresaleDetail } from "@blast/core/modules/social/contracts/presales.ts";
import type { SocialSaleMetadata } from "@blast/core/web/contracts/sales.ts";
import { useBoughtName } from "#web/components/social/coin-names/use-coin-name.ts";
import type { PromotedCoin } from "#web/components/social/promotions/promoted-coin.ts";
import { coinLink } from "#web/lib/coin-link.ts";
import { presalePreviewUrl } from "#web/modules/presale/share/metadata.ts";

type Sale = SocialPresaleDetail["presale"];

/** What the Promote card sells for a presale: keyed by its presale id, the key its page reads, from the first day of the raise. */
export function promotedSale(sale: Sale): PromotedCoin {
  return { key: sale.presale_id, symbol: sale.symbol, coinType: sale.sale_token || undefined, iconUrl: sale.icon_url, quoteType: sale.quote_type, quoteSymbol: sale.quote_symbol };
}

/** The link a presale is shared by (`coinLink`). `offered`: false where nothing shares it now, so its name is not read. */
export function useSaleLink(sale: Sale, metadata: SocialSaleMetadata | null, offered = true): string {
  return coinLink(useBoughtName(offered ? promotedSale(sale) : null), presalePreviewUrl({ ...sale, metadata }));
}
