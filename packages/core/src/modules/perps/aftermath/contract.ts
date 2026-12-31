import contracts from "./contracts.json" with { type: "json" };

/** Aftermath's perps on mainnet, read on chain on 27 December 2026. Types keep the name of the package that first defined them. */
export const AFTERMATH_TYPES = contracts.types;

/** An object that many may use at once. */
export type SharedRef = Readonly<{ objectId: string; initialSharedVersion: string }>;
export type PerpsMarket = Readonly<{ clearingHouse: SharedRef; price: SharedRef }>;

/** The price of USDC, which every market counts and pays in. */
export const MONEY_PRICE: SharedRef = contracts.money_price;
