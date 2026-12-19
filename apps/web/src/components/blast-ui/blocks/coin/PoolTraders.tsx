"use client";

import Link from "next/link";
import { exactText } from "@blast/core/lib/exact-amount.ts";
import type { Participant, rankPoolTraders } from "./pool-traders.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { EmptyState } from "../../EmptyState.tsx";
import { PendingPanel } from "../../PendingPanel.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { useShellPrefs } from "../../use-shell-prefs.ts";
import { useWalletExplorer } from "../../use-wallet-explorer.ts";
import styles from "./coin-top-traders.module.css";

function Identity({ actor }: Pick<Participant, "actor">) {
  const explorer = useWalletExplorer(actor.type === "address" ? actor.address : null);
  if (actor.type === "account") return <Link className={styles.name} href={actor.path}>{actor.callsign}</Link>;
  return <a className={styles.name} href={explorer?.url} target="_blank" rel="noopener noreferrer">{actor.short}</a>;
}

type Ranked = ReturnType<typeof rankPoolTraders>;

export function PoolTraders({ rows, partial, pending, retry, swapCount }: Readonly<{
  rows?: Ranked; swapCount?: number; partial?: boolean; pending?: boolean; retry?: () => void;
}>) {
  const { amountsHidden } = useShellPrefs();
  if (pending) return <PendingPanel label="Loading top traders" />;
  if (!rows) return <EmptyState title="Traders unavailable" action={<KitButton onClick={retry}>Retry</KitButton>} />;
  if (!rows.length && swapCount !== undefined) return <EmptyState title={swapCount ? "No fully priced wallets in recent swaps" : "No swaps available to rank"} />;
  if (!rows.length) return <EmptyState title={partial ? "No recent traders with fully priced volume" : "No traders with fully priced volume in 24h"} />;
  const amount = (value: Ranked[number]["total"]) => amountsHidden ? HIDDEN_AMOUNT : readableUsd(exactText(value));
  return <div className={styles.board}>
    <div className={styles.scope}>{swapCount !== undefined ? `Volume · last ${swapCount} ${swapCount === 1 ? "swap" : "swaps"}` : partial ? "24h volume · Latest participants" : "24h volume"}</div>
    <div className={styles.columns} aria-hidden="true">
      <span>#</span><span>Trader</span><span>Trades</span><span>Bought</span><span>Sold</span><span>Volume</span>
    </div>
    <ol>{rows.map((row, i) => <li key={row.key} className={styles.row} data-ui-row="">
      <span className={styles.rank}>{i + 1}</span><Identity actor={row.actor} />
      <span className={styles.figures}>
        <span className={styles.amount}>{row.count}<span>{row.count === 1 ? " trade" : " trades"}</span></span>
        <span className={styles.amount} data-leg={row.bought.n ? "buy" : "none"}><span>Bought </span>{amount(row.bought)}</span>
        <span className={styles.amount} data-leg={row.sold.n ? "sell" : "none"}><span>Sold </span>{amount(row.sold)}</span>
      </span>
      <span className={styles.result}>
        <strong><span className="sr">Volume </span>{amount(row.total)}</strong>
        <span className={styles.sides}>
          {!!row.bought.n && <span data-leg="buy">Bought</span>}
          {!!row.sold.n && <span data-leg="sell">Sold</span>}
        </span>
      </span>
    </li>)}</ol>
  </div>;
}
