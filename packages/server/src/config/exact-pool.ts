import { coreCoin, INDEXED_POOL_COINS, SUI_POOL_QUOTE } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { exactPoolFromEnvironment } from "./runtime-config.ts";

export const exactPool = exactPoolFromEnvironment();

/** Metadata for data already selected by id. Never a source for lists, searches or ranking. */
export const poolDetails = exactPool ? [...INDEXED_POOL_COINS, exactPool] : INDEXED_POOL_COINS;

// Dev reads main's market data before its coin catalog ships. Keep these out
// of public lists and let the catalog take over each pair on release.
const previewMarkets = [
  {
    coinType: "0xf37a4ca45f2e1f14352c24485aa774888ccb6ac969cde3ef3443ba7d9e957bba::pop::POP",
    poolKey: "cetus:0xc2dcaf39fd9e34a6f5ec0df8db731b8050282a5622764b11edd7c17e215ee5df",
    decimals: 6, quote: SUI_POOL_QUOTE, preview: true,
  },
  {
    coinType: "0x55b19f3453bfc7f92d3721f80d3cade2679b45a429d964ea7fd87a7d550355f8::qcat::QCAT",
    poolKey: "cetus:0x0c178b8e4ded48117cf910f68ed69d9615d2587389cbb069d17bb2cd9adb10d4",
    decimals: 6, quote: SUI_POOL_QUOTE, preview: true,
  },
] as const;

export const marketPools = [
  ...INDEXED_POOL_COINS,
  ...previewMarkets.filter((pair) => !coreCoin(pair.coinType)),
];
