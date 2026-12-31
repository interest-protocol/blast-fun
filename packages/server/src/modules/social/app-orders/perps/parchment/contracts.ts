import contracts from "./contracts.json" with { type: "json" };

export type SharedObject = Readonly<{ objectId: string; initialSharedVersion: number }>;
export type Category = "crypto" | "stock" | "index" | "commodity" | "currency";
export type Market = SharedObject & Readonly<{ symbol: string; name: string; category: Category }>;

/** The markets the app knows, read on 27 December 2026. Parchment's answers carry no names. */
export const MARKETS = contracts.markets as readonly Market[];
