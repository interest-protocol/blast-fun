/** Sample cash rows for the desktop portfolio drawer examples (catalog only). */
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";

import { PAY_COIN_ICON } from "../../../coin-brand.ts";
import type { DesktopPortfolioCoin } from "./DesktopPortfolio.tsx";

export const SUI_ROW = { key: SUI_COIN_TYPE, symbol: "SUI", name: "Sui", logo: PAY_COIN_ICON.SUI, href: coinPagePath(SUI_COIN_TYPE) } as const;
export const USDC_ROW = { key: USDC_COIN_TYPE, symbol: "USDC", name: "USD Coin", logo: PAY_COIN_ICON.USDC, href: coinPagePath(USDC_COIN_TYPE) } as const;

const NO_CASH_GAIN = "Cash in your wallet, so there is no gain to measure.";
/** The wallet's own cash, first in the drawer, with Swap. */
export const BOARD_CASH: readonly DesktopPortfolioCoin[] = [
  { ...SUI_ROW, toneKey: SUI_COIN_TYPE, value: "$507.16", amount: "140.1 SUI", gain: null, gainMissing: { note: NO_CASH_GAIN } },
  { ...USDC_ROW, toneKey: USDC_COIN_TYPE, value: "$1,930.12", amount: "1,930.12 USDC", gain: null, gainMissing: { note: NO_CASH_GAIN } },
];
