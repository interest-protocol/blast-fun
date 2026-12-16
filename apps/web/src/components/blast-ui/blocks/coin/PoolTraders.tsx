"use client";

import Link from "next/link";
import { addExact, compareExact, exactDecimal, exactText } from "@blast/core/lib/exact-amount.ts";
import type { HomeThreadPage } from "@blast/core/web/contracts/home.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { EmptyState } from "../../EmptyState.tsx";
import { PendingPanel } from "../../PendingPanel.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { useShellPrefs } from "../../use-shell-prefs.ts";
import { useWalletExplorer } from "../../use-wallet-explorer.ts";
import styles from "./coin-top-traders.module.css";

type Participant = HomeThreadPage["participants"][number];

function volume(side: Participant["buys"]) {
  let total = exactDecimal("0")!;
  if (side && !side.amounts.length) return null;
  for (const amount of side?.amounts ?? []) {
    const usd = amount.usd_complete && exactDecimal(amount.usd);
    if (!usd) return null;
    total = addExact(total, usd);
  }
  return total;
}

// Listed pools may start mid-position. Rank measured activity without inventing a cost basis.
export function rankPoolTraders(participants: readonly Participant[]) {
  return participants.flatMap(({ key, actor, buys, sells }) => {
    const bought = volume(buys);
    const sold = volume(sells);
    if (!bought || !sold || (!buys && !sells)) return [];
    return [{ key, actor, bought, sold, count: (buys?.count ?? 0) + (sells?.count ?? 0), total: addExact(bought, sold) }];
  }).sort((a, b) => compareExact(b.total, a.total));
}

function Identity({ actor }: Pick<Participant, "actor">) {
  const explorer = useWalletExplorer(actor.type === "address" ? actor.address : null);
  if (actor.type === "account") return <Link className={styles.name} href={actor.path}>{actor.callsign}</Link>;
  return <a className={styles.name} href={explorer?.url} target="_blank" rel="noopener noreferrer">{actor.short}</a>;
}

type Ranked = ReturnType<typeof rankPoolTraders>;

export function PoolTraders({ rows, partial, pending, retry }: Readonly<{
  rows?: Ranked; partial?: boolean; pending?: boolean; retry?: () => void;
}>) {
  const { amountsHidden } = useShellPrefs();
  if (pending) return <PendingPanel label="Loading top traders" />;
  if (!rows) return <EmptyState title="Traders unavailable" action={<KitButton onClick={retry}>Retry</KitButton>} />;
  if (!rows.length) return <EmptyState title="No ranked trades in 24h" />;
  const amount = (value: Ranked[number]["total"]) => amountsHidden ? HIDDEN_AMOUNT : readableUsd(exactText(value));
  return <div className={styles.board}>
    <div className={styles.scope}>24h volume{partial ? " · Latest participants" : ""}</div>
    <div className={styles.columns} aria-hidden="true">
      <span>#</span><span>Trader</span><span>Trades</span><span>Bought</span><span>Sold</span><span>Volume</span>
    </div>
    <ol>{rows.map((row, i) => <li key={row.key} className={styles.row} data-ui-row="">
      <span className={styles.rank}>{i + 1}</span><Identity actor={row.actor} />
      <span className={styles.figures}>
        <span className={styles.amount}>{row.count}<span>{row.count === 1 ? " trade" : " trades"}</span></span>
        <span className={styles.amount}><span>Bought </span>{amount(row.bought)}</span>
        <span className={styles.amount}><span>Sold </span>{amount(row.sold)}</span>
      </span>
      <span className={styles.result}><strong>{amount(row.total)}</strong></span>
    </li>)}</ol>
  </div>;
}
