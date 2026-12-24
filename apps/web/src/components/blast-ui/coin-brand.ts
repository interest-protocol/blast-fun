import { normalizeStructTag } from "@mysten/sui/utils";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { fromCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";

export type PayCoin = "SUI" | "USDC";

export const PAY_COIN_ICON: Readonly<Record<PayCoin, string>> = {
  SUI: "/blast-ui/coins/sui.svg",
  USDC: "/blast-ui/coins/usdc.svg",
};

type CoinBrand = Readonly<{ src: string; shape: "glyph" | "disc" }>;

const coinBrands = fromCatalog(({ coins }): ReadonlyMap<string, CoinBrand> => new Map<string, CoinBrand>([
  [SUI_COIN_TYPE, { src: PAY_COIN_ICON.SUI, shape: "glyph" }],
  [USDC_COIN_TYPE, { src: PAY_COIN_ICON.USDC, shape: "disc" }],
  ...coins.filter((coin) => coin.kind === "blast_v1").map(({ coinType, logoUrl }) => [coinType, { src: logoUrl, shape: "disc" }] as const),
]));

export function coinBrand(coinType: string | undefined, network = "mainnet"): CoinBrand | undefined {
  if (!coinType?.includes("::") || network !== "mainnet") return undefined;
  const known = coinBrands().get(coinType);
  if (known) return known;
  try {
    return coinBrands().get(normalizeStructTag(coinType));
  } catch {
    return undefined;
  }
}
