import pg from "pg";
import { INDEXED_POOL_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
console.log("CREATE SCHEMA bench;\nCREATE TABLE bench.tracked (coin_type text PRIMARY KEY, symbol text, pool_key text, quote_type text, decimals int);\nINSERT INTO bench.tracked VALUES\n" +
  INDEXED_POOL_COINS.map((c) => `(${[c.coinType, c.symbol, c.poolKey, c.quote.coinType].map(pg.escapeLiteral).join(",")},${c.decimals})`).join(",\n") + ";");
