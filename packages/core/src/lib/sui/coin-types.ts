import { normalizeStructTag, SUI_TYPE_ARG } from "@mysten/sui/utils";

/** SUI's coin type, normalized (`0x0…02::sui::SUI`). */
export const SUI_COIN_TYPE = normalizeStructTag(SUI_TYPE_ARG);

/**
 * SUI a wallet keeps back for network fees when it spends its SUI (0.02 SUI;
 * a transfer costs about a tenth of it). The server never routes a wallet's
 * SUI below it, even when Blast pays the step's gas (`launch/route.ts`).
 * The web's withdraw sheet still keeps its own copy (`coins/coin-model.ts`).
 */
export const SUI_FEE_RESERVE_ATOMS = 20_000_000n;

/** Mainnet native USDC's coin type, normalized. */
export const USDC_COIN_TYPE = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";

/** Mainnet suiUSDT's coin type, normalized. */
export const SUI_USDT_COIN_TYPE = "0x375f70cf2ae4c00bf37117d0c85a2c71545e6ee05c4a5c7d282cd66a4504b068::usdt::USDT";

/** The key a coin has among the wallet's rows and in a trade's pair: SUI and USDC are short, any other coin is its type. */
export function walletCoinKey(coinType: string): string {
  if (coinType === SUI_COIN_TYPE) return "sui";
  return coinType === USDC_COIN_TYPE ? "usdc" : coinType;
}

/** Sui's minimum gasless transfer is 0.01 native USDC (six decimals). */
export const USDC_MIN_WITHDRAW_ATOMS = 10_000n;
