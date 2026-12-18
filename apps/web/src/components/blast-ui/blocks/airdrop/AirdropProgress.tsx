"use client";

import { useState } from "react";

import { AlertCircleIcon, CheckIcon, ExternalIcon } from "../../Icons.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import { LoadingIndicator } from "../../LoadingIndicator.tsx";
import { ProgressBar } from "../../ProgressBar.tsx";
import styles from "./Airdrop.module.css";

export type AirdropBatchPhase = "waiting" | "signing" | "sending" | "sent" | "failed" | "unconfirmed";

export type AirdropBatchRow = Readonly<{
  index: number;
  recipients: number;
  phase: AirdropBatchPhase;
  digest: string | null;
}>;

const PHASE_TEXT: Readonly<Record<AirdropBatchPhase, string>> = {
  waiting: "Waiting",
  signing: "Approve in wallet",
  sending: "Sending",
  sent: "Sent",
  failed: "Failed",
  unconfirmed: "Not confirmed",
};

/** Batches worth a look: being approved or sent, or needing the trader. */
const LIVE = new Set<AirdropBatchPhase>(["signing", "sending", "failed", "unconfirmed"]);

/**
 * A running or finished airdrop, read in order: how much has gone out of the total, then how
 * many wallets are paid, then the transactions being approved, sent or needing attention. The
 * rest wait behind "All transactions". Amounts arrive formatted with their unit.
 */
export function AirdropProgress({ sent, total, rows, explorerUrl }: Readonly<{
  /** "12,000 PIP" landed so far. */
  sent: string;
  /** "51,200 PIP", the whole airdrop. */
  total: string;
  rows: readonly AirdropBatchRow[];
  explorerUrl: (digest: string) => string | null;
}>) {
  const [all, setAll] = useState(false);
  const wallets = rows.reduce((sum, row) => sum + row.recipients, 0);
  const paid = rows.reduce((sum, row) => sum + (row.phase === "sent" ? row.recipients : 0), 0);
  const done = paid === wallets;
  const live = rows.filter((row) => LIVE.has(row.phase));
  const listed = all ? rows : live;
  return (
    <div className={styles.summaryBody}>
      <p className={styles.kicker}>{done ? "Airdrop sent" : "Sending airdrop"}</p>
      <p className={styles.hero}>{sent}<span className={styles.heroOf}> of {total}</span></p>
      <p aria-live="polite" className={styles.paid}><b>{paid.toLocaleString("en-US")}</b> of {wallets.toLocaleString("en-US")} wallets paid</p>
      <ProgressBar label="Wallets paid" pct={wallets ? (paid / wallets) * 100 : 0} smooth />
      {listed.length ? (
        <ol className={styles.batches} aria-label="Transactions">
          {listed.map((row) => <BatchRow key={row.index} row={row} url={row.digest ? explorerUrl(row.digest) : null} />)}
        </ol>
      ) : null}
      {rows.length > live.length ? (
        <DisclosureButton aria-expanded={all} className={styles.details} onClick={() => setAll(!all)} type="button">
          All transactions · {rows.length.toLocaleString("en-US")}
        </DisclosureButton>
      ) : null}
    </div>
  );
}

function BatchRow({ row, url }: Readonly<{ row: AirdropBatchRow; url: string | null }>) {
  const text = PHASE_TEXT[row.phase];
  const busy = row.phase === "signing" || row.phase === "sending";
  return (
    <li className={styles.batch}>
      <span className={styles.batchName}>Transaction {row.index + 1} <span>· {row.recipients.toLocaleString("en-US")} wallets</span></span>
      <span className={styles.state} data-phase={row.phase}>
        {busy ? <LoadingIndicator label={text}>{text}</LoadingIndicator> : <>
          {row.phase === "sent" ? <CheckIcon /> : row.phase === "failed" || row.phase === "unconfirmed" ? <AlertCircleIcon /> : null}
          {text}
        </>}
        {url ? <a aria-label={`Transaction ${row.index + 1} on the explorer`} href={url} rel="noopener noreferrer" target="_blank"><ExternalIcon /></a> : null}
      </span>
    </li>
  );
}
