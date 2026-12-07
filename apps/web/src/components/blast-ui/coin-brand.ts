import { normalizeStructTag } from "@mysten/sui/utils";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { BLAST_V1_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";

export type PayCoin = "SUI" | "USDC";

export const PAY_COIN_ICON: Readonly<Record<PayCoin, string>> = {
  SUI: "/blast-ui/coins/sui.svg",
  USDC: "/blast-ui/coins/usdc.svg",
};

type CoinBrand = Readonly<{ src: string; shape: "glyph" | "disc" }>;

const BRANDS: ReadonlyMap<string, CoinBrand> = new Map([
  [SUI_COIN_TYPE, { src: PAY_COIN_ICON.SUI, shape: "glyph" }],
  [USDC_COIN_TYPE, { src: PAY_COIN_ICON.USDC, shape: "disc" }],
  ...BLAST_V1_COINS.map(({ coinType, logoUrl }) => [coinType, { src: logoUrl, shape: "disc" }] as const),
]);

export function coinBrand(coinType: string | undefined, network = "mainnet"): CoinBrand | undefined {
  if (!coinType?.includes("::") || network !== "mainnet") return undefined;
  const known = BRANDS.get(coinType);
  if (known) return known;
  try {
    return BRANDS.get(normalizeStructTag(coinType));
  } catch {
    return undefined;
  }
}
