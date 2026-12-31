"use client";

import type { TradeLineModel } from "../TradeLine.tsx";
import { CoinFollow } from "../../coin/CoinMetadataRow.tsx";
import { SidePanels, type SideCoin, type SideTrader } from "./SidePanels.tsx";
import styles from "./example-home.module.css";

const noop = () => undefined;

/** Catalog only: both panels in the side's own width, with buttons that go nowhere. */
export function SidePanelsExample({ coins, following = false, trades, traders }: Readonly<{
  coins?: Readonly<{ rows: readonly SideCoin[] | null; total: string | null; note?: string | null; more: number }>;
  following?: boolean;
  trades?: readonly TradeLineModel[] | null;
  /** Null while they load. */
  traders?: readonly Omit<SideTrader, "follow">[] | null;
}>) {
  return (
    <div className={styles.side}>
      <SidePanels coins={coins && { ...coins, onMore: noop }} onHide={noop}
        trades={trades === undefined ? undefined : { rows: trades, following, onFollowing: noop, onHold: noop }}
        traders={traders === undefined ? undefined : {
          rows: traders && traders.map((trader, index) => ({ ...trader, follow: <CoinFollow callsign={trader.key} following={index === 1} onToggle={noop} /> })), allHref: "#ranking",
        }} />
    </div>
  );
}
