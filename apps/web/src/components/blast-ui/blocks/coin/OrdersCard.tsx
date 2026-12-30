"use client";

import { useState, type ReactNode } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";

import styles from "./orders-card.module.css";

/** One open order. The row reads what it does, its size and how it stands; everything else opens with a tap. */
export type OrderRowView = Readonly<{
  id: string;
  side: "buy" | "sell";
  kind: "Limit" | "DCA";
  /** What it waits for: "at $10.3K MC", "2 SUI every hour". */
  title: string;
  /** How it stands, one short line: "−25% · 6d left", "2 of 5 done · next in 34m". */
  status: string;
  /** "10 SUI", "6 SUI left". */
  amount: string;
  /** Behind the tap, label and value: "Expires", "Dec 24". */
  facts: readonly Readonly<{ label: string; value: string }>[];
  /** What a cancel returns: "6 SUI". */
  refund: string;
  /** For screen readers and the cancel question: "limit buy", "DCA buy". */
  name: string;
}>;

export type OrderMode = "limit" | "dca";

/** Rows before "Show all": a long list must not push the trader's own trades away. */
const SHOWN = 3;

/**
 * The coin's open limit and DCA orders, in the You tab. Each row says what it does, its size and how it stands,
 * with Cancel at its end, which confirms and says what comes back; a tap on the rest opens its facts.
 */
export function OrdersCard({ rows, history, limitHidden = false, onShowLimit, onCancel, onNew, error = null, initialOpen = null, initialConfirming = false }: Readonly<{
  history?: ReactNode;
  /** Null while the first read is out. */
  rows: readonly OrderRowView[] | null;
  /** Limit orders need the wallet's one free signature before they can be read. */
  limitHidden?: boolean;
  onShowLimit?: () => void;
  onCancel: (id: string) => Promise<void>;
  onNew: (mode: OrderMode) => void;
  error?: string | null;
  /** Catalog only: the row open at first, and whether its cancel is confirming. */
  initialOpen?: string | null;
  initialConfirming?: boolean;
}>) {
  const count = rows?.length ?? 0;
  // Nothing open is one line: most traders have no order, and their trades under it matter more.
  const quiet = rows === null || (count === 0 && !limitHidden && !error);
  // One tree for every state: the history's open sheet stays open when the last order fills.
  return <section className={styles.orders} aria-label="Your orders" aria-busy={rows === null || undefined}>
    <OrdersHead count={count} history={history} loading={rows === null} onNew={onNew} quiet={quiet} />
    {rows === null || quiet ? null : <OrdersList rows={rows} limitHidden={limitHidden} onShowLimit={onShowLimit} onCancel={onCancel} onNew={onNew} initialOpen={initialOpen} initialConfirming={initialConfirming} />}
    {error && <p className={styles.note} role="alert">{error}</p>}
  </section>;
}

/** The one line of an empty card, or the heading over its rows. */
function OrdersHead({ loading, quiet, count, history, onNew }: Readonly<{ loading: boolean; quiet: boolean; count: number; history: ReactNode; onNew: (mode: OrderMode) => void }>) {
  return <div className={styles.head}>
    {loading
      ? <SkeletonRegion label="Loading your orders"><SkeletonText>No open orders</SkeletonText></SkeletonRegion>
      : <h3>{quiet ? "No open orders" : "Open orders"}{count > 0 && <span className={styles.count}>{count}</span>}</h3>}
    {quiet && !loading && <KitButton size="xs" variant="text" onClick={() => onNew("limit")}>Set a limit</KitButton>}
    <span className={styles.history}>{history}</span>
  </div>;
}

/** The open orders, three at first, and what is not read yet. */
function OrdersList({ rows, limitHidden, onShowLimit, onCancel, onNew, initialOpen, initialConfirming }: Readonly<{
  rows: readonly OrderRowView[];
  limitHidden: boolean;
  onShowLimit?: () => void;
  onCancel: (id: string) => Promise<void>;
  onNew: (mode: OrderMode) => void;
  initialOpen: string | null;
  initialConfirming: boolean;
}>) {
  const [all, setAll] = useState(false);
  if (rows.length === 0) return <Empty onNew={onNew} limitHidden={limitHidden} onShowLimit={onShowLimit} />;
  return <>
    <ul className={styles.rows}>
      {(all ? rows : rows.slice(0, SHOWN)).map((row) => <li key={row.id}>
        <OrderRow row={row} onCancel={onCancel} open={initialOpen === row.id} confirming={initialOpen === row.id && initialConfirming} />
      </li>)}
    </ul>
    {rows.length > SHOWN && <KitButton size="sm" variant="text" block aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${rows.length}`}</KitButton>}
    {limitHidden && <p className={styles.note}>Limit orders show after one free signature. <KitButton size="xs" variant="text" onClick={onShowLimit}>Show them</KitButton></p>}
  </>;
}

function OrderRow({ row, onCancel, open, confirming: startConfirming }: Readonly<{
  row: OrderRowView; onCancel: (id: string) => Promise<void>; open: boolean; confirming: boolean;
}>) {
  const [confirming, setConfirming] = useState(startConfirming);
  const [cancelling, setCancelling] = useState(false);
  const [failed, setFailed] = useState(false);
  const cancel = async () => {
    setCancelling(true);
    setFailed(false);
    try {
      await onCancel(row.id);
      setConfirming(false);
    } catch {
      setFailed(true);
    }
    setCancelling(false);
  };
  return <div className={styles.row}>
    <details open={open || undefined}>
      <summary aria-label={`${row.name}, ${row.title}, ${row.amount}. ${row.status}`}>
        <b className={styles.side} data-side={row.side}>{row.side === "buy" ? "Buy" : "Sell"}</b>
        <span className={styles.kind}>{row.kind}</span>
        <span className={styles.title}>{row.title}</span>
        <span className={styles.amount}>{row.amount}</span>
        <span className={styles.status}>{row.status}</span>
      </summary>
      <dl>{row.facts.map((fact) => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>
    </details>
    <KitButton size="sm" aria-expanded={confirming} aria-label={`Cancel this ${row.name}`} disabled={cancelling} onClick={() => setConfirming(!confirming)}>Cancel</KitButton>
    {confirming && <div className={styles.confirm} role="group" aria-label={`Cancel this ${row.name}?`}>
      <p role={failed ? "alert" : undefined}>{failed ? "Cancellation unconfirmed. Check the order before retrying." : `${row.refund} reserved. Unspent funds return to your wallet. Trades can still happen until cancellation.`}</p>
      <KitButton size="sm" variant="text" onClick={() => setConfirming(false)} disabled={cancelling}>Keep</KitButton>
      <KitButton size="sm" variant="line" danger status={cancelling ? "busy" : "idle"} onClick={() => void cancel()}>Cancel order</KitButton>
    </div>}
  </div>;
}

function Empty({ onNew, limitHidden, onShowLimit }: Readonly<{ onNew: (mode: OrderMode) => void; limitHidden: boolean; onShowLimit?: () => void }>) {
  return <p className={styles.empty}>
    {limitHidden ? <>No DCA orders. Limit orders show after one free signature. <KitButton size="xs" variant="text" onClick={onShowLimit}>Show them</KitButton></>
      : <>No open orders. <KitButton size="xs" variant="text" onClick={() => onNew("limit")}>Set a limit</KitButton></>}
  </p>;
}
