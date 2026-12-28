import addresses from "./fixed-packages.json" with { type: "json" };

/**
 * Other teams' Move packages that Blast calls, or lets a wallet sign, at one
 * address of its own. The social worker watches them for a newer version
 * (`package-upgrades.ts` there).
 */

/** Aftermath's own order contracts: mainnet packages, read 2026-12-17. */
export const LIMIT_ORDER_PACKAGE = addresses.aftermath_limit_orders;
export const DCA_ORDER_PACKAGE = addresses.aftermath_dca_orders;
/** Mayan's bridge out of Sui. */
export const SUI_FAST_MCTP_PACKAGE = addresses.mayan_fast_mctp;
