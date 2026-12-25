"use client";

import Link from "next/link";
import { exactText } from "@blast/core/lib/exact-amount.ts";
import { isOwnRow, type OwnKeys } from "./holders-tape.ts";
import type { Participant, rankPoolTraders } from "./pool-traders.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { EmptyState } from "../../EmptyState.tsx";
import { SkeletonRegion, SkeletonText } from "../../Skeleton.tsx";
import { RetryButton } from "../../kit/RetryButton.tsx";
import { useShellPrefs } from "../../use-shell-prefs.ts";
import { useWalletExplorer } from "../../use-wallet-explorer.ts";
import styles from "./coin-top-traders.module.css";

function Identity({ actor }: Pick<Participant, "actor">) {
  const explorer = useWalletExplorer(actor.type === "address" ? actor.address : null);
  if (actor.type === "account") return <Link className={styles.name} href={actor.path}>{actor.callsign}</Link>;
  return <a className={styles.name} href={explorer?.url} target="_blank" rel="noopener noreferrer">{actor.short}</a>;
}

type Ranked = ReturnType<typeof rankPoolTraders>;

const COLUMNS = <div className={styles.columns} aria-hidden="true">
  <span>#</span><span>Trader</span><span>Trades</span><span>Bought</span><span>Sold</span><span>Volume</span>
</div>;

/** One figure on its way. The label and the figure keep their own boxes: a narrow row stacks them. */
const pendingFigure = (label: string, figure: string) => <span className={styles.amount}>
  <span><SkeletonText>{label}</SkeletonText></span><bdi><SkeletonText>{figure}</SkeletonText></bdi>
</span>;

/** The ranking on its way, in a row's own columns. */
function PendingTraders() {
  return <SkeletonRegion label="Loading top traders" className={styles.board}>
    <div className={styles.scope} aria-hidden="true"><SkeletonText>24h volume</SkeletonText></div>
    {COLUMNS}
    <ol aria-hidden="true">{[1, 2, 3, 4, 5, 6].map(n => <li key={n} className={styles.row}>
      <span className={styles.rank}>{n}</span><span className={styles.name}><SkeletonText>0x0000…0000</SkeletonText></span>
      <span className={styles.figures}>
        <span className={styles.amount}><bdi><SkeletonText>00 trades</SkeletonText></bdi></span>
        {pendingFigure("Bought", "$000.00")}
        {pendingFigure("Sold", "$000.00")}
      </span>
      <span className={styles.result}><strong><SkeletonText>$0,000.00</SkeletonText></strong></span>
    </li>)}</ol>
  </SkeletonRegion>;
}

/** `own`: the viewer's own rows (`ownKeys`), whose money hides with their balances. */
export function PoolTraders({ rows, own, partial, pending, retry, swapCount }: Readonly<{
  rows?: Ranked; own?: OwnKeys; swapCount?: number; partial?: boolean; pending?: boolean; retry?: () => unknown;
}>) {
  const { amountsHidden } = useShellPrefs();
  if (pending) return <PendingTraders />;
  if (!rows) return <EmptyState role="alert" title="Traders couldn’t load" action={retry && <RetryButton retry={retry} />} />;
  if (!rows.length && swapCount !== undefined) return <EmptyState title={swapCount ? "No fully priced wallets in recent swaps" : "No swaps available to rank"} />;
  if (!rows.length) return <EmptyState title={partial ? "No recent traders with fully priced volume" : "No traders with fully priced volume in 24h"} />;
  const amount = (row: Ranked[number], leg: "bought" | "sold" | "total") => amountsHidden && isOwnRow(own, row.actor) ? HIDDEN_AMOUNT : readableUsd(exactText(row[leg]));
  return <div className={styles.board}>
    <div className={styles.scope}>{swapCount !== undefined ? `Volume · last ${swapCount} ${swapCount === 1 ? "swap" : "swaps"}` : partial ? "24h volume · Latest participants" : "24h volume"}</div>
    {COLUMNS}
    <ol>{rows.map((row, i) => <li key={row.key} className={styles.row} data-ui-row="">
      <span className={styles.rank}>{i + 1}</span><Identity actor={row.actor} />
      <span className={styles.figures}>
        <span className={styles.amount}>{row.count}<span>{row.count === 1 ? " trade" : " trades"}</span></span>
        <span className={styles.amount} data-leg={row.bought.n ? "buy" : "none"}><span>Bought </span>{amount(row, "bought")}</span>
        <span className={styles.amount} data-leg={row.sold.n ? "sell" : "none"}><span>Sold </span>{amount(row, "sold")}</span>
      </span>
      <span className={styles.result}>
        <strong><span className="sr">Volume </span>{amount(row, "total")}</strong>
        <span className={styles.sides}>
          {!!row.bought.n && <span data-leg="buy">Bought</span>}
          {!!row.sold.n && <span data-leg="sell">Sold</span>}
        </span>
      </span>
    </li>)}</ol>
  </div>;
}
