/** Sample cash rows for the desktop portfolio drawer examples (catalog only). */
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { PAY_COIN_ICON } from "../../../coin-brand.ts";
import type { DesktopPortfolioCoin } from "./DesktopPortfolio.tsx";

const NO_CASH_GAIN = "Cash in your wallet, so there is no gain to measure.";
/** The wallet's own cash, first in the drawer, with Swap. */
export const BOARD_CASH: readonly DesktopPortfolioCoin[] = [
  { key: SUI_COIN_TYPE, symbol: "SUI", name: "Sui", logo: PAY_COIN_ICON.SUI, toneKey: SUI_COIN_TYPE, value: "$507.16", amount: "140.1 SUI", gain: null, gainMissing: { note: NO_CASH_GAIN } },
  { key: USDC_COIN_TYPE, symbol: "USDC", name: "USD Coin", logo: PAY_COIN_ICON.USDC, toneKey: USDC_COIN_TYPE, value: "$1,930.12", amount: "1,930.12 USDC", gain: null, gainMissing: { note: NO_CASH_GAIN } },
];
