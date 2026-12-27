"use client";

import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { useState, type ReactNode } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";

import styles from "./orders-card.module.css";

/**
 * One open order. The row reads what it does and its size; how it stands sits
 * under that; everything else opens with a tap.
 */
export type OrderRowView = Readonly<{
  id: string;
  side: "buy" | "sell";
  /** The coloured verb: "Buy", "Sell", "DCA buy". */
  verb: string;
  /** What it waits for, after the verb: "at $10.3K MC", "2 of 5 done". */
  title: string;
  /** How it stands, one short line: "−25% · 6d left", "Every hour · next in 34m". */
  status: string;
  /** "10 SUI". */
  amount: string;
  /** Under the amount, when there is one: "6 SUI left". */
  amountNote?: string | null;
  /** Behind the tap, label and value: "Expires", "Dec 24". */
  facts: readonly Readonly<{ label: string; value: string }>[];
  /** What a cancel returns: "6 SUI". */
  refund: string;
  /** For screen readers and the cancel question: "limit buy", "DCA buy". */
  name: string;
}>;

export type OrderMode = "limit" | "dca";

/** Rows before "Show all": a long list must not push the rest of the page away. */
const SHOWN = 3;

/**
 * The coin's open limit and DCA orders, under the position. Each row is one
 * line of what it does (verb, trigger, size) over one line of how it stands;
 * a tap opens its facts and Cancel, which confirms and says what comes back.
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
  // Nothing open is one line, not a card: most traders have no order, and the page under it matters more.
  const quiet = rows === null || (count === 0 && !error);
  // One tree for every state: the history's open sheet stays open when the last order fills.
  return <section data-coin-surface="" className={quiet ? styles.quiet : styles.card} aria-label="Your orders" aria-busy={rows === null || undefined}>
    <OrdersHead count={count} history={history} limitHidden={limitHidden} loading={rows === null} onNew={onNew} onShowLimit={onShowLimit} quiet={quiet} />
    {rows === null || quiet ? null : <OrdersList rows={rows} limitHidden={limitHidden} onShowLimit={onShowLimit} onCancel={onCancel} onNew={onNew} initialOpen={initialOpen} initialConfirming={initialConfirming} />}
    {error && <p className={styles.note} role="alert"><DiagnosticText message={error} /></p>}
  </section>;
}

/**
 * The one line of an empty card, or the heading over its rows. Limit orders nobody could read yet are not called none:
 * the button that reads them is the line, as the ticket's column has no room for more words beside it.
 */
function OrdersHead({ loading, quiet, count, limitHidden, history, onNew, onShowLimit }: Readonly<{ loading: boolean; quiet: boolean; count: number; limitHidden: boolean; history: ReactNode; onNew: (mode: OrderMode) => void; onShowLimit?: () => void }>) {
  return <div className={styles.head}>
    {loading
      ? <SkeletonRegion label="Loading your orders"><SkeletonText>No open orders</SkeletonText></SkeletonRegion>
      : <h2 className={quiet && limitHidden ? "sr-only" : undefined}>{quiet ? limitHidden ? "No DCA orders" : "No open orders" : "Your orders"}</h2>}
    {quiet && !loading && (limitHidden
      ? <KitButton size="xs" variant="text" onClick={onShowLimit}>Sign to show limit orders</KitButton>
      : <KitButton size="xs" variant="text" onClick={() => onNew("limit")}>Set a limit</KitButton>)}
    {count > 0 && <span className={styles.count}>{count} open</span>}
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
    {limitHidden && <KitButton size="sm" variant="text" block onClick={onShowLimit}>Sign to show limit orders</KitButton>}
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
  return <details className={styles.row} open={open || undefined}>
    <summary aria-label={`${row.name}, ${row.title}, ${row.amount}. ${row.status}`}>
      <span className={styles.lead}><b data-side={row.side}>{row.verb}</b> {row.title}</span>
      <span className={styles.amount}>{row.amount}</span>
      <span className={styles.status}>{row.status}</span>
      <span className={styles.amountNote}>{row.amountNote}</span>
    </summary>
    <div className={styles.more}>
      <dl>{row.facts.map((fact) => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>
      {confirming ? <div className={styles.confirm} role="group" aria-label={`Cancel this ${row.name}?`}>
        <p>{failed ? "Cancellation unconfirmed. Check the order before retrying." : `${row.refund} reserved. Unspent funds return to your wallet. Trades can still happen until cancellation.`}</p>
        <KitButton size="lg" variant="text" onClick={() => setConfirming(false)} disabled={cancelling}>Keep</KitButton>
        <KitButton size="lg" danger loading={cancelling} onClick={() => void cancel()}>Cancel order</KitButton>
      </div> : <KitButton size="lg" block onClick={() => setConfirming(true)}>Cancel {row.name}</KitButton>}
    </div>
  </details>;
}

function Empty({ onNew, limitHidden, onShowLimit }: Readonly<{ onNew: (mode: OrderMode) => void; limitHidden: boolean; onShowLimit?: () => void }>) {
  return <p className={styles.empty}>
    {limitHidden ? <>No DCA orders. <KitButton size="xs" variant="text" onClick={onShowLimit}>Sign to show limit orders</KitButton></>
      : <>No open orders. <KitButton size="xs" variant="text" onClick={() => onNew("limit")}>Set a limit</KitButton></>}
  </p>;
}
