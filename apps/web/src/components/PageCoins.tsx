"use client";

import { coinCatalogSlot } from "@blast/core/modules/social/coins/coin-catalog-slot.ts";
import { PAGE_COINS_ID, pageCoinsJson } from "#web/lib/page-coins.ts";

/**
 * Hands the server's coin list to the browser (`page-coins.ts`). A client component, so the page's flight data does not
 * carry the list a second time.
 */
export function PageCoins() {
  const json = typeof document === "undefined" ? coinCatalogSlot.held?.source.replace(/</g, "\\u003c") : pageCoinsJson();
  return <script id={PAGE_COINS_ID} type="application/json" dangerouslySetInnerHTML={{ __html: json ?? "" }} />;
}
