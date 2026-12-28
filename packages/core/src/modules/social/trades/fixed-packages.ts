import { AFTERMATH_DAO_PACKAGE } from "../../sponsor/aftermath-dao.ts";

/** Aftermath's own order contracts: mainnet packages, read 2026-12-17. */
export const LIMIT_ORDER_PACKAGE = "0xe57ee3613b7dece546f8a2d8a53145cbab41d32b86037b94f9ebfcbcfa66885a";
export const DCA_ORDER_PACKAGE = "0x409e2ace51cc5821be41a667e4cb9afa64cde49a7f940c68109db24b39ca93b8";
/** Mayan's bridge out of Sui. */
export const SUI_FAST_MCTP_PACKAGE = "0x1d2e4a268caf2c9a6cca996f9dfb5590b02628e8da5d5c92de89b386a3770af1";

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
