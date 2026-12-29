import contracts from "./contracts.json" with { type: "json" };

export type SharedObject = Readonly<{ objectId: string; initialSharedVersion: number }>;
export type Category = "crypto" | "stock" | "index" | "commodity" | "currency";
export type Market = SharedObject & Readonly<{ symbol: string; name: string; category: Category }>;

/** Parchment's contracts on Sui, read on 27 December 2026. Its upgrades change the two packages, and never the shared objects. */
export const PACKAGES = contracts.packages;
export type Packages = Readonly<typeof PACKAGES>;
export const EXCHANGE: SharedObject = contracts.exchange;
export const CONFIG: SharedObject = contracts.config;
/** The exchange's table of what is free in each account. */
export const FREE_BALANCES = contracts.freeBalances;
export const CLOCK: SharedObject = { objectId: "0x6", initialSharedVersion: 1 };

/** The packages that first defined the types. They never change. */
export const ACCOUNT_CAP_TYPE = `${contracts.types}::account::AccountCap`;
export const EVENTS = `${contracts.types}::events`;
/** A part that closed. Its event came with an upgrade, so another package defines it. */
export const PARTIAL_CLOSE_EVENT = `${contracts.partialCloseTypes}::trade::PartialCloseEventV1`;

/** The markets the app offers. Parchment's answers carry no names, and a market that isn't here is never traded. */
export const MARKETS = contracts.markets as readonly Market[];
