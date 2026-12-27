import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

/**
 * Aftermath's perps on mainnet, read on chain on 27 December 2026. Calls go to the newest package; types keep the first
 * one's name. An upgrade needs new samples and a new list in the phone before `AFTERMATH_PACKAGE` changes.
 */
export const AFTERMATH_PACKAGE = "0xe54757433d663835bda85cfc89c6c44bc8d952e941affa5ae57bba0baa226c1b";
export const AFTERMATH_TYPES = "0x3ec740df8428aa9c93aaef7f8cc1542ac3194fd014826b51bfe245346d64efc7";
const AUTHORITY_PACKAGE = "0x4e2df80a5e2fd0392878298c51ce15164222111ccea05504b9291b158f552677";

/** The right of an account's owner. The contract's other right, `ASSISTANT`, is a delegate's, and the app never makes one. */
export const ADMIN_TYPE = `${AUTHORITY_PACKAGE}::authority::ADMIN`;
export const ACCOUNT_CAP_TYPE = `${AUTHORITY_PACKAGE}::authority::AuthorityCap<${AFTERMATH_TYPES}::authority::ACCOUNT, ${ADMIN_TYPE}>`;
export const INTEGRATOR_INFO_TYPE = `${AFTERMATH_TYPES}::account::IntegratorInfo`;

/** An object that many may use at once: a shared one, or the account's key, which stays its owner's. */
export type SharedRef = Readonly<{ objectId: string; initialSharedVersion: string }>;

export const REGISTRY: SharedRef = { objectId: "0xda0bd7a60182efd662b70e0de99218bbd2b6c4bbe9de23c0bb5a87ec52b37c37", initialSharedVersion: "964249054" };
/** The price of USDC, the money of every market. */
export const USDC_PRICE: SharedRef = { objectId: "0x96ea92a33842446845c38992f5de53971471156e26b269c19a1f5864109ada03", initialSharedVersion: "964249068" };
export const CLOCK: SharedRef = { objectId: "0x6", initialSharedVersion: "1" };

export const PERPS_MONEY = USDC_COIN_TYPE;
