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
  /** Trades nobody priced: how many, or `true` where only that there are some is known. */
  unpriced?: number | true;
}>;
/** One window. A reading is undefined on its way and null without an answer. */
export type FlowReading = Readonly<{
  /** The price's move, in basis points. */
  move: number | null | undefined;
  /** The coin the move is measured in, where that is not dollars. */
  moveIn?: string;
  trades: Readonly<{ buys: number; sells: number }> | null | undefined;
  dollars?: FlowDollars | null;
  /** The figures are of the coin's last trades, this many, and not of the window. */
  lastTrades?: number;
  /** The time the window ended, "09:05": later trades may have been missed, so none is counted. */
  upTo?: string;
}>;
export type CoinFlowModel = Readonly<Record<FlowWindow, FlowReading>>;
