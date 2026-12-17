"use client";

import { useState } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ProgressBar } from "#web/components/blast-ui/ProgressBar.tsx";
import { SkeletonBox, SkeletonRegion } from "#web/components/blast-ui/Skeleton.tsx";

import styles from "./orders-card.module.css";

/** One open order, as the card shows it: what it is, when it acts, how much, and what a cancel returns. */
export type OrderRowView = Readonly<{
  id: string;
  side: "buy" | "sell";
  /** "Limit buy", "DCA sell". */
  title: string;
  /** "6d left", "2 of 5 · next 34m". */
  status: string;
  /** "At $10.3K MC", "Every 1 hour". */
  trigger: string;
  /** "Stop $9.6K", only on a sell with a stop loss. */
  stop?: string | null;
  /** "10 SUI". */
  amount: string;
  /** DCA only: the share of its buys done, 0–100. */
  progress?: number | null;
  /** What goes back to the wallet on cancel: "6 SUI". */
  refund: string;
}>;

export type OrderMode = "limit" | "dca";

/**
 * The coin's open limit and DCA orders, under the position: each row reads
 * type and time left, then trigger and amount, then Cancel. A cancel confirms
 * in the row and says what comes back. No orders: two counts at zero and the
 * two ways to start one.
 */
export function OrdersCard({ rows, limitHidden = false, onShowLimit, onCancel, onNew, error = null, initialConfirming = null }: Readonly<{
  /** Null while the first read is out. */
  rows: readonly OrderRowView[] | null;
  /** Limit orders need the wallet's one free signature before they can be read. */
  limitHidden?: boolean;
  onShowLimit?: () => void;
  onCancel: (id: string) => Promise<void>;
  onNew: (mode: OrderMode) => void;
  error?: string | null;
  /** Catalog only: open one row's cancel confirmation. */
  initialConfirming?: string | null;
}>) {
  const [confirming, setConfirming] = useState<string | null>(initialConfirming);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const count = rows?.length ?? 0;
  const heading = <h2>Your orders{count > 0 && <span className={styles.count}>{count} open</span>}</h2>;
  if (rows === null) {
    return <section data-coin-surface="" className={styles.card} aria-label="Your orders" aria-busy="true">
      {heading}
      <SkeletonRegion label="Loading your orders"><SkeletonBox className={styles.skeleton} /></SkeletonRegion>
    </section>;
  }
  const cancel = async (id: string) => {
    setCancelling(id);
    setFailed(null);
    try {
      await onCancel(id);
      setConfirming(null);
    } catch {
      setFailed(id);
    }
    setCancelling(null);
  };
  return <section data-coin-surface="" className={styles.card} aria-label="Your orders">
    {heading}
    {count === 0 ? <Empty onNew={onNew} limitHidden={limitHidden} onShowLimit={onShowLimit} /> : <ul className={styles.rows}>
      {rows.map((row) => <li key={row.id} className={styles.row} data-confirming={confirming === row.id || undefined}>
        <span className={styles.what}>
          <strong data-side={row.side}>{row.title}</strong>
          <span>{row.status}</span>
        </span>
        <span className={styles.terms}>
          <strong>{row.amount}</strong>
          <span>{row.trigger}{row.stop ? ` · ${row.stop}` : ""}</span>
        </span>
        {confirming === row.id ? null : <KitButton size="sm" variant="line" onClick={() => setConfirming(row.id)} aria-label={`Cancel ${row.title.toLowerCase()}`}>Cancel</KitButton>}
        {row.progress == null ? null : <ProgressBar small pct={row.progress} className={styles.progress} label={`${row.title} progress`} />}
        {confirming === row.id && <span className={styles.confirm} role="group" aria-label={`Cancel ${row.title.toLowerCase()}?`}>
          <span>{failed === row.id ? "The cancel did not go through. Try again." : `Cancel ${row.title.toLowerCase()}? ${row.refund} goes back to your wallet.`}</span>
          <KitButton size="sm" variant="text" onClick={() => setConfirming(null)} disabled={cancelling === row.id}>Keep</KitButton>
          <KitButton size="sm" variant="line" danger status={cancelling === row.id ? "busy" : "idle"} onClick={() => void cancel(row.id)}>Cancel order</KitButton>
        </span>}
      </li>)}
    </ul>}
    {limitHidden && count > 0 && <p className={styles.note}>Limit orders show after one free signature. <KitButton size="xs" variant="text" onClick={onShowLimit}>Show</KitButton></p>}
    {error && <p className={styles.note} role="alert">{error}</p>}
  </section>;
}

function Empty({ onNew, limitHidden, onShowLimit }: Readonly<{ onNew: (mode: OrderMode) => void; limitHidden: boolean; onShowLimit?: () => void }>) {
  return <div className={styles.empty}>
    <dl>
      <div><dt>Limit orders</dt><dd>{limitHidden ? <KitButton size="xs" variant="text" onClick={onShowLimit} aria-label="Show limit orders, one free signature">Show</KitButton> : 0}</dd></div>
      <div><dt>DCA</dt><dd>0</dd></div>
    </dl>
    <p>Buy or sell at a market cap you choose, or spread a trade over time. Orders fill even with Blast closed.</p>
    <span className={styles.actions}>
      <KitButton size="sm" variant="line" onClick={() => onNew("limit")}>Set a limit</KitButton>
      <KitButton size="sm" variant="line" onClick={() => onNew("dca")}>Start DCA</KitButton>
    </span>
  </div>;
}
