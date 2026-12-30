/** What `CoinFlow` draws, and the windows it draws it for. */
export const FLOW_WINDOWS = ["5m", "1h", "6h", "24h"] as const;
export type FlowWindow = (typeof FLOW_WINDOWS)[number];

/** Dollars on each side, where the page knows them: as they are written, and as they size the bar. */
export type FlowDollars = Readonly<{ bought: number; sold: number; boughtText: string; soldText: string; partial?: boolean }>;
/** One window. A reading is undefined on its way and null without an answer. */
export type FlowReading = Readonly<{
  /** The price's move, in basis points. */
  move: number | null | undefined;
  trades: Readonly<{ buys: number; sells: number }> | null | undefined;
  dollars?: FlowDollars | null;
}>;
export type CoinFlowModel = Readonly<Record<FlowWindow, FlowReading>>;
