import type { ComponentProps, ReactNode } from "react";
import { NO_VALUE } from "@blast/core/lib/format.ts";

import { CoinMark } from "../../CoinMark.tsx";
import { AlertCircleIcon, CheckIcon } from "../../Icons.tsx";
import { ProgressBar } from "../../ProgressBar.tsx";
import styles from "./Airdrop.module.css";

/** What the line under the headline means: amber needs the trader, red failed, done is every wallet paid. */
export type AirdropNoteTone = "muted" | "warn" | "down" | "done";

/**
 * The airdrop card, the same rows before, during and after sending so it never changes height:
 * the coin and the headline first (the total, once there is one), then one
 * status line, a progress track that fills once sending starts, and the facts. Amounts arrive
 * formatted with their unit.
 */
export function AirdropSummary({ coin = null, headline, note = null, tone = "muted", progress = null, wallets, transactions, approvals = null, gas }: Readonly<{
  coin?: ComponentProps<typeof CoinMark>["coin"] | null;
  /** "51,200 PIP", or "Nothing to send yet": the main button says the next step. */
  headline: string;
  /** What needs reading: a shortfall, or how the sending goes. */
  note?: string | null;
  tone?: AirdropNoteTone;
  /** Percent of wallets paid once sending starts; null before, and the track keeps its place. */
  progress?: number | null;
  /** "1,240", or "640 of 1,240" while sending. */
  wallets: string | null;
  transactions: string | null;
  /** Approvals an external wallet asks for (one per transaction); null when the wallet signs without asking. */
  approvals?: number | null;
  /** The gas ceiling, a skeleton while estimating, or null before there is anything to estimate. */
  gas: ReactNode;
}>) {
  return (
    <div className={styles.summaryBody}>
      <div className={styles.summaryHeading}>
        <h2>Your airdrop</h2>
        <span>Sui Mainnet</span>
      </div>
      <p className={styles.headline}>
        {coin ? <CoinMark coin={coin} size={34} /> : null}
        <span>{headline}</span>
      </p>
      <p className={styles.note} data-tone={tone}>
        {tone === "warn" || tone === "down" ? <AlertCircleIcon aria-hidden="true" /> : tone === "done" ? <CheckIcon aria-hidden="true" /> : null}
        <span aria-live="polite">{note}</span>
      </p>
      <div className={styles.track} data-idle={progress === null || undefined}>
        <ProgressBar label="Wallets paid" pct={progress ?? 0} smooth />
      </div>
      <dl className={styles.facts}>
        <div><dt>Wallets</dt><dd>{wallets ?? NO_VALUE}</dd></div>
        <div><dt>Transactions</dt><dd>{transactions ?? NO_VALUE}</dd></div>
        {approvals ? <div><dt>Approvals in your wallet</dt><dd>{approvals.toLocaleString("en-US")}</dd></div> : null}
        <div><dt>Network gas</dt><dd>{gas ?? NO_VALUE}</dd></div>
        <div><dt>Blast fee</dt><dd>None</dd></div>
      </dl>
    </div>
  );
}
