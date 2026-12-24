import { installCoinCatalog, withSitePictures } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { LISTED_COIN_ROWS } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";

// The catalog check has no API, so its frames show the made-up coins of the tests. Every other build shows these pages
// with the real list: dev.blast.fun trades real money in the same process.
if (webConfig().catalogCheck) installCoinCatalog(withSitePictures(LISTED_COIN_ROWS));

export default function CatalogLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
