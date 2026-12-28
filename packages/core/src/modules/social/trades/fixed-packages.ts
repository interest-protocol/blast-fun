import { AFTERMATH_DAO_PACKAGE } from "../../sponsor/aftermath-dao.ts";
import addresses from "./fixed-packages.json" with { type: "json" };

/** Aftermath's own order contracts: mainnet packages, read 2026-12-17. */
export const LIMIT_ORDER_PACKAGE = addresses.aftermath_limit_orders;
export const DCA_ORDER_PACKAGE = addresses.aftermath_dca_orders;
/** Mayan's bridge out of Sui. */
export const SUI_FAST_MCTP_PACKAGE = addresses.mayan_fast_mctp;

export type FixedPackage = Readonly<{ name: string; package: string }>;

/**
 * The other teams' Move packages that Blast calls, or lets a wallet sign, at
 * one address of its own. An upgrade is published at a new address, and its
 * team can then close the old one, so the social worker tells us of each new
 * version (`package-upgrades.ts`). Cetus's router and adapters are not here:
 * Cetus names those itself (`trade-packages.ts`).
 */
export const FIXED_PACKAGES: readonly FixedPackage[] = Object.freeze([
  { name: "Aftermath DAO-fee pools", package: AFTERMATH_DAO_PACKAGE },
  { name: "Aftermath limit orders", package: LIMIT_ORDER_PACKAGE },
  { name: "Aftermath DCA orders", package: DCA_ORDER_PACKAGE },
  { name: "Mayan bridge", package: SUI_FAST_MCTP_PACKAGE },
]);
