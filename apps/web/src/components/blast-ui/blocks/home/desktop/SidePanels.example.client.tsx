"use client";

import { SidePanels, type SideCoin, type SideTrade } from "./SidePanels.tsx";
import styles from "./example-home.module.css";

const noop = () => undefined;

/** Catalog only: both panels in the side's own width, with buttons that go nowhere. */
export function SidePanelsExample({ coins, following = false, trades }: Readonly<{
  coins?: Readonly<{ rows: readonly SideCoin[] | null; total: string | null; note?: string | null; more: number }>;
  following?: boolean;
  trades: readonly SideTrade[] | null;
}>) {
  return (
    <div className={styles.side}>
      <SidePanels coins={coins && { ...coins, onMore: noop }} onHide={noop} trades={{ rows: trades, following, onFollowing: noop, onHold: noop }} />
    </div>
  );
}
