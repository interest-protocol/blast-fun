/** What `CoinFlow` draws, and the windows it draws it for. */
export const FLOW_WINDOWS = ["5m", "1h", "6h", "24h"] as const;
export type FlowWindow = (typeof FLOW_WINDOWS)[number];

/** Dollars on each side, where the page knows them: as they are written, and as they size the bar. */
export type FlowDollars = Readonly<{
  bought: number; sold: number; boughtText: string; soldText: string;
  /** Bought less sold, with its own sign: "Net +$4.1K". */
  netText: string;
  /** The wallets behind them; null where nobody counted them. */
  buyers: number | null; sellers: number | null;
  /** Each trade at the rate of its own time, and not all of them at today's. */
  ownRates: boolean;
}>;
/** One window. A reading is undefined on its way and null without an answer. */
export type FlowReading = Readonly<{
  /** The price's move, in basis points. Absent where the window stands alone, without its button. */
  move?: number | null;
  trades: Readonly<{ buys: number; sells: number }> | null | undefined;
  dollars?: FlowDollars | null;
  /** How many of the trades nobody priced: the dollars are without them, so they do not weigh the bar. */
  unpriced?: number;
  /** The time the server counted to, "09:05", unless that is now. */
  asOf?: string;
}>;
/** All four windows, or only the day of a coin whose others nobody counts. None draws nothing. */
export type CoinFlowModel = Readonly<Partial<Record<FlowWindow, FlowReading>>>;
