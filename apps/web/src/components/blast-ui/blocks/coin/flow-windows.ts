/** What `CoinFlow` draws, and the windows it draws it for. */
export const FLOW_WINDOWS = ["5m", "1h", "6h", "24h"] as const;
export type FlowWindow = (typeof FLOW_WINDOWS)[number];

/** Dollars on each side, as they are written, or null. Without a `net` some of the trades have no price, and are not in them. */
export type FlowDollars = Readonly<{
  boughtText: string | null; soldText: string | null;
  /** Both sides against each other, as they size the bar, and bought less sold with its own sign: "Net +$4.1K". Null unless both are known. */
  net: Readonly<{ bought: number; sold: number; text: string }> | null;
  /** The wallets behind them; null where nobody counted them. */
  buyers: number | null; sellers: number | null;
  /** The coin whose one price, at the time of the count (`asOf`), turns every trade into dollars: "SUI". Null where each trade has the price of its own time. */
  pricedIn: string | null;
}>;
/** One window. A reading is undefined on its way and null without an answer. */
export type FlowReading = Readonly<{
  /** The price's move, in basis points. Absent where the window stands alone, without its button. */
  move?: number | null;
  /** Null beside `dollars` where only those are known. */
  trades: Readonly<{ buys: number; sells: number }> | null | undefined;
  dollars?: FlowDollars | null;
  /** How many of the trades nobody priced: a side with one of them has no dollars. */
  unpriced?: number;
  /** When the server counted, "09:05", or "30 Dec" once that is not today. The figures always come with it, and it stays when they have outlived the window. */
  asOf?: string;
}>;
/** All four windows, or only the day of a coin whose others nobody counts. None draws nothing, and leaves no place. */
export type CoinFlowModel = Readonly<Partial<Record<FlowWindow, FlowReading>>>;
