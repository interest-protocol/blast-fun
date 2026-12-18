"use client";

import { useState } from "react";

import { NO_VALUE } from "@blast/core/lib/format.ts";

import { AlertCircleIcon } from "../../Icons.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import styles from "./Airdrop.module.css";

/**
 * What the airdrop costs, read in order: the total sent first, then how many wallets and the
 * network gas, then (behind Details) transactions, wallet approvals and the Blast fee, which is
 * none. Amounts arrive formatted with their unit. A shortfall shows in amber under the total.
 */
export function AirdropSummary({ total, wallets, gas, shortfall = null, transactions, approvals = null }: Readonly<{
  /** "51,200 PIP", or null before a coin and an amount make a total. */
  total: string | null;
  wallets: number;
  /** "up to 0.42 SUI", "Estimating", or null before there is anything to estimate. */
  gas: string | null;
  /** "You have 40,000 PIP, 11,200 short" when the wallet holds less than the total. */
  shortfall?: string | null;
  transactions: number;
  /** Approvals an external wallet asks for (one per transaction); null when the wallet signs without asking. */
  approvals?: number | null;
}>) {
  const [open, setOpen] = useState(false);
  return (
    <div className={styles.summaryBody}>
      <p className={styles.kicker}>You send</p>
      <p className={styles.hero}>{total ?? NO_VALUE}</p>
      {shortfall ? <p className={styles.short}><AlertCircleIcon />{shortfall}</p> : null}
      <dl className={styles.facts}>
        <div><dt>Wallets</dt><dd>{wallets ? wallets.toLocaleString("en-US") : NO_VALUE}</dd></div>
        <div><dt>Network gas</dt><dd>{gas ?? NO_VALUE}</dd></div>
      </dl>
      <DisclosureButton aria-controls="airdrop-details" aria-expanded={open} className={styles.details} onClick={() => setOpen(!open)} type="button">
        Details
      </DisclosureButton>
      {open ? (
        <dl className={styles.facts} id="airdrop-details">
          <div><dt>Transactions</dt><dd>{transactions ? transactions.toLocaleString("en-US") : NO_VALUE}</dd></div>
          {approvals ? <div><dt>Approvals in your wallet</dt><dd>{approvals.toLocaleString("en-US")}</dd></div> : null}
          <div><dt>Blast fee</dt><dd>None</dd></div>
        </dl>
      ) : null}
    </div>
  );
}
