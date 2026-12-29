import contracts from "./contracts.json" with { type: "json" };

/**
 * Aftermath's perps on mainnet, read on chain on 27 December 2026. Calls go to the newest package; types keep the first
 * one's name. An upgrade needs new samples and a new list in the phone before `package` changes.
 */
export const AFTERMATH_PACKAGE = contracts.package;
export const AFTERMATH_TYPES = contracts.types;
/** Where a position's own numbers are read. */
export const AFTERMATH_POSITIONS = contracts.positions;

/** The right of an account's owner. The contract's other right, `ASSISTANT`, is a delegate's, and the app never makes one. */
export const ADMIN_TYPE = `${contracts.authority}::authority::ADMIN`;
export const ACCOUNT_CAP_TYPE = `${contracts.authority}::authority::AuthorityCap<${AFTERMATH_TYPES}::authority::ACCOUNT, ${ADMIN_TYPE}>`;
export const INTEGRATOR_INFO_TYPE = `${AFTERMATH_TYPES}::account::IntegratorInfo`;

/** An object that many may use at once: a shared one, or the account's key, which stays its owner's. */
export type SharedRef = Readonly<{ objectId: string; initialSharedVersion: string }>;

/** Blast's fee: the number that Aftermath gave us, and billionths of the size. */
export type PartnerFee = Readonly<{ integratorId: number; fee: number }>;

export const REGISTRY: SharedRef = contracts.registry;
/** The price of USDC, which every market counts and pays in. */
export const MONEY_PRICE: SharedRef = contracts.money_price;
export const CLOCK: SharedRef = { objectId: "0x6", initialSharedVersion: "1" };
