// A process reads the coin list as it starts. A test process has no database to read it from and starts with the
// made-up list instead, so no test depends on which coins Blast lists today.
import { installCoinCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { LISTED_COIN_ROWS } from "../packages/core/test/fixtures/modules/social/listed-coins.ts";

installCoinCatalog(LISTED_COIN_ROWS);
