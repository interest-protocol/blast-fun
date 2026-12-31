"use client";

import { useState } from "react";

import type { TradeLineModel } from "../TradeLine.tsx";
import { LiveLane } from "./LiveLane.tsx";
import styles from "./example-home.module.css";

const noop = () => undefined;

/** Catalog only: the column with trades that stand still. */
export function LiveLaneExample({ following: first = false, rows }: Readonly<{ following?: boolean; rows: readonly TradeLineModel[] | null }>) {
  const [following, setFollowing] = useState(first);
  return <div data-density="standard"><div className={styles.lane} data-desktop-home="">
    <LiveLane following={following} onFollowing={setFollowing} onHold={noop} pick={{ onPick: noop, onRemove: noop }} rows={rows} />
  </div></div>;
}
