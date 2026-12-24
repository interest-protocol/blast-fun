/** SUI-quoted Cetus listings. See scripts/external-coins/README.md.
 * Keep the first historical price separate from the live indexer's checkpoint. */
export const EXTERNAL_COINS = [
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
  {
    symbol: "HIPPO",
    name: "sudeng",
    decimals: 9,
    category: "Sui ecosystem",
    coinType: "0x8993129d72e733985f7f1a00396cbd055bad6f817fee36576ce483c8bbb8b87b::sudeng::SUDENG",
    logoUrl: "https://statics.noodles.fi/logo/12367217475693369235.png",
    poolKey: "cetus:0xb785e6eed355c1f8367c06d2b0cb9303ab167f8359a129bb003891ee54c6fce0",
    // An old coin listed without its past: tracking starts at the checkpoint below.
    trackingStartedAtMs: 1_797_965_982_837,
    holderCoverage: "untracked",
    verifiedCommunity: true,
    indexFromCheckpoint: 358_830_000,
  },
] as const;
