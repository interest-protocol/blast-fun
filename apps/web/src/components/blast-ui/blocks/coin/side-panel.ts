import { createContext, type ReactNode } from "react";

/**
 * What a coin page opens in the trade box's place, such as one trader. The trade box stays mounted under it, so a typed
 * amount is still there when the panel closes. A page with no trade box beside the chart shows it as a sheet instead.
 */
export type CoinSidePanelState = Readonly<{
  /** The open panel, or null while the trade box shows. */
  panel: ReactNode;
  /** Called by the trade box's column: whether it is there to hold the panel. */
  place: (beside: boolean) => void;
  /** Gives the trade box its place back, when something on the page asks for the ticket itself. */
  close: () => void;
}>;

export const CoinSidePanel = createContext<CoinSidePanelState | null>(null);
