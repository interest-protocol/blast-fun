import { Disclosure } from "../../Disclosure.tsx";
import { AlertCircleIcon, CheckIcon, ExternalIcon } from "../../Icons.tsx";
import { LoadingIndicator } from "../../LoadingIndicator.tsx";
import type { AirdropBatchPhase, AirdropBatchRow } from "./airdrop-status.ts";
import styles from "./Airdrop.module.css";

export type { AirdropBatchPhase, AirdropBatchRow } from "./airdrop-status.ts";

const PHASE_TEXT: Readonly<Record<AirdropBatchPhase, string>> = {
  waiting: "Waiting",
  signing: "Approve in wallet",
  sending: "Sending",
  sent: "Sent",
  failed: "Failed",
  unconfirmed: "Not confirmed",
};

const count = (value: number) => value.toLocaleString("en-US");

/**
 * Every transaction behind one tap, at the foot of the card so opening it moves nothing above.
 * A sent row is one link to the explorer, the whole row, not just its icon.
 */
export function AirdropTransactions({ rows, urls }: Readonly<{
  rows: readonly AirdropBatchRow[];
  /** Each row's explorer page, by its index; null before it has a digest. */
  urls: readonly (string | null)[];
}>) {
  return (
    <Disclosure flush keepMounted size="md" title={`All transactions · ${count(rows.length)}`}>
      <ol className={styles.batches} aria-label="Transactions">
        {rows.map((row) => <li key={row.index}><BatchRow row={row} url={urls[row.index] ?? null} /></li>)}
      </ol>
    </Disclosure>
  );
}

function BatchRow({ row, url }: Readonly<{ row: AirdropBatchRow; url: string | null }>) {
  const text = PHASE_TEXT[row.phase];
  const busy = row.phase === "signing" || row.phase === "sending";
  const body = (
    <>
      <span className={styles.batchName}>Transaction {count(row.index + 1)} <span>· {count(row.recipients)} wallets</span></span>
      <span className={styles.state} data-phase={row.phase}>
        {busy ? <LoadingIndicator label={text}>{text}</LoadingIndicator> : <>
          {row.phase === "sent" ? <CheckIcon /> : row.phase === "failed" || row.phase === "unconfirmed" ? <AlertCircleIcon /> : null}
          {text}
        </>}
      </span>
      <span className={styles.batchLink} aria-hidden="true">{url ? <ExternalIcon /> : null}</span>
    </>
  );
  return url ? (
    <a aria-label={`Transaction ${count(row.index + 1)}, ${text}, on the explorer`} className={styles.batch} href={url} rel="noopener noreferrer" target="_blank">{body}</a>
  ) : (
    <div className={styles.batch}>{body}</div>
  );
}
