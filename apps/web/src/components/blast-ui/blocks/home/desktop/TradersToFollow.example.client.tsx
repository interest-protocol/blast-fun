"use client";

import { CoinFollow } from "../../coin/CoinMetadataRow.tsx";
import { TradersToFollow, type TraderToFollow } from "./TradersToFollow.tsx";
import styles from "./example-home.module.css";

const noop = () => undefined;

/** Catalog only: in its own width, with buttons that go nowhere. */
export function TradersToFollowExample({ traders }: Readonly<{
  /** Null while they load. */
  traders: readonly Omit<TraderToFollow, "follow">[] | null;
}>) {
  return <div className={styles.side}>
    <TradersToFollow allHref="#ranking" rows={traders && traders.map((trader, index) => ({ ...trader, follow: <CoinFollow callsign={trader.key} following={index === 1} onToggle={noop} /> }))} />
  </div>;
}
