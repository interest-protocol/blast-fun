/** SUI-quoted Cetus listings. See scripts/external-coins/README.md.
 * Keep the first historical price separate from the live indexer's checkpoint. */
export const EXTERNAL_COINS = [
  {
    symbol: "POP",
    name: "POPULAR",
    decimals: 6,
    category: "Sui ecosystem",
    coinType: "0xf37a4ca45f2e1f14352c24485aa774888ccb6ac969cde3ef3443ba7d9e957bba::pop::POP",
    logoUrl: "https://statics.noodles.fi/logo/11638760033470815880.png",
    poolKey: "cetus:0xc2dcaf39fd9e34a6f5ec0df8db731b8050282a5622764b11edd7c17e215ee5df",
    additionalTapePool: "cetus:0x69e18a8227bcb5638d6afd6f76349d2ae8ac21b48214f0f1d95c9d3ac01aad72",
    trackingStartedAtMs: 1_789_976_654_287,
    holderCoverage: "untracked",
    verifiedCommunity: true,
    indexFromCheckpoint: 358_309_130,
  },
  {
    symbol: "QCAT",
    name: "Schrödinger Cat",
    decimals: 6,
    category: "Sui ecosystem",
    coinType: "0x55b19f3453bfc7f92d3721f80d3cade2679b45a429d964ea7fd87a7d550355f8::qcat::QCAT",
    logoUrl: "https://statics.noodles.fi/logo/16919013843586945298",
    poolKey: "cetus:0x0c178b8e4ded48117cf910f68ed69d9615d2587389cbb069d17bb2cd9adb10d4",
    additionalTapePool: "cetus:0x3a62d1492045f0ff81859463831a48c081bc97a82221eb324971a6c90b037b3d",
    trackingStartedAtMs: 1_797_133_665_554,
    holderCoverage: "untracked",
    verifiedCommunity: true,
    postQuantum: "ByN9BCxtGcUCd1Gn9a6rVYTN6nzCheUrksNyydQu1gKq",
    indexFromCheckpoint: 358_309_130,
  },
] as const;
