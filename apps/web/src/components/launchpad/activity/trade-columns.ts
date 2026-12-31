import { createContext } from "react";

/** The market cap a trade was filled at, or its price for a coin whose supply is unknown. */
export type TradeWorthUnit = "MC" | "Price";
export const WORTH_NAMES: Readonly<Record<TradeWorthUnit, Readonly<{ label: string; explain: string }>>> = {
  MC: { label: "Market cap", explain: "Fill price × current circulating supply" },
  Price: { label: "Price", explain: "Dollars paid for one coin" },
};

/** Which optional parts a list's rows share, so a row with a part missing keeps every column in place. */
export type TradeColumnSet = Readonly<{ did: boolean; trader: boolean; symbol: string | null; worth: TradeWorthUnit }>;
export const TradeColumns = createContext<TradeColumnSet>({ did: false, trader: true, symbol: null, worth: "MC" });

/** Shows a trade on the chart. Null on a page without one. */
export const ShowOnChart = createContext<((trade: Readonly<{ position: string; timestampMs: number; side: "buy" | "sell" }>) => void) | null>(null);
