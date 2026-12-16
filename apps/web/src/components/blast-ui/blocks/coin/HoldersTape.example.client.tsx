"use client";

import type { ComponentProps, ReactNode } from "react";
import styles from "./bonding-coin.module.css";
import { HoldersTape } from "./HoldersTape.tsx";
import { VestedWallets } from "./vested-wallets.ts";

// The table adapts its columns to the trading panel's container width.
export function HoldersPanelExample({ children }: Readonly<{ children: ReactNode }>) {
  return <div className={styles.page} data-coin-page=""><div className={styles.activityPanel} data-activity-panel="holders">{children}</div></div>;
}

type Props = Pick<ComponentProps<typeof HoldersTape>, "holders" | "tags" | "supply" | "stale"> & { vested?: string };

export function HoldersExample({ vested, ...props }: Props) {
  const table = <HoldersTape {...props} emptyNote="No holders reported." />;
  return <HoldersPanelExample>
    {vested ? <VestedWallets.Provider value={new Set([vested])}>{table}</VestedWallets.Provider> : table}
  </HoldersPanelExample>;
}
