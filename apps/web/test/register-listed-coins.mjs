// As scripts/register-listed-coins.mjs, for the website: its coins wear the site's own pictures.
import { installCoinCatalog, withSitePictures } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { LISTED_COIN_ROWS } from "../../../packages/core/test/fixtures/modules/social/listed-coins.ts";

installCoinCatalog(withSitePictures(LISTED_COIN_ROWS));
