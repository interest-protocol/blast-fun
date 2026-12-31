"use client";

import type { TradeLineModel } from "../TradeLine.tsx";
import { CoinFollow } from "../../coin/CoinMetadataRow.tsx";
import { SidePanel, type SideTrader } from "./SidePanel.tsx";
import styles from "./example-home.module.css";

const noop = () => undefined;

/** Catalog only: either panel in the side's own width, with buttons that go nowhere. */
export function SidePanelExample({ following = false, trades, traders }: Readonly<{
  following?: boolean;
  trades?: readonly TradeLineModel[] | null;
  /** Null while they load. */
  traders?: readonly Omit<SideTrader, "follow">[] | null;
}>) {
  return (
    <div className={styles.side}>
      <SidePanel onHide={noop}
        trades={trades === undefined ? undefined : { rows: trades, following, onFollowing: noop, onHold: noop }}
        traders={traders === undefined ? undefined : {
          rows: traders && traders.map((trader, index) => ({ ...trader, follow: <CoinFollow callsign={trader.key} following={index === 1} onToggle={noop} /> })), allHref: "#ranking",
        }} />
    </div>
  );
}
