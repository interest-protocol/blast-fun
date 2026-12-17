"use client";

import { useId, useState, type ReactNode } from "react";
import { WalletIcon } from "../../Icons.tsx";
import { shortAddress } from "@blast/core/web/format.ts";
import { CopyAddress } from "../../CopyAddress.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import styles from "./ActiveWalletCard.module.css";

export type WalletHolding = Readonly<{
  key: string;
  /** "SUI", "USDC", "Coins". */
  label: string;
  /** Whole units ("1.25 SUI"); left out for a dollar-only bucket such as Coins. */
  amount?: string;
  /** Its dollar value ("$2.10"); left out when unpriced. */
  value?: string | null;
}>;

/**
 * The wallet this portfolio reads, as the first thing on the Portfolio tab (Jose, 2026-12-17: the
 * active wallet should never feel like an afterthought). First its value, second which wallet it
 * is and how to fund it, third what it holds. Comparing wallets and the value history fold away.
 */
export function ActiveWalletCard({ address, value, approx = false, today, holdings, actions, details }: Readonly<{
  address: string;
  /** The wallet's value ("$3.82"), or null while unknown. */
  value: string | null;
  /** Some holdings have no price, so the value counts only the priced ones. */
  approx?: boolean;
  /** The 24-hour move, "+$0.41 (11%)", in its colour. */
  today?: Readonly<{ text: string; tone: "up" | "down" | null }> | null;
  holdings: readonly WalletHolding[];
  /** Deposit and Withdraw. */
  actions?: ReactNode;
  /** Comparing wallets, value history and Hide amounts, folded under the card. */
  details?: ReactNode;
}>) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  return (
    <section aria-label="Active wallet" className={styles.card}>
      <div className={styles.who}>
        <span aria-hidden="true" className={styles.mark}><WalletIcon /></span>
        <div className={styles.name}>
          <span className={styles.label}>Active wallet</span>
          <span className={styles.address}>
            <CopyAddress inline title copyLabel="Copy active wallet address" name={shortAddress(address)} value={address} />
          </span>
        </div>
      </div>
      {actions ? <div className={styles.actions}>{actions}</div> : null}
      <div className={styles.worth}>
        <span className={styles.value} data-empty={value === null || undefined}>{value === null ? null : <>{approx ? "≈" : null}{value}</>}</span>
        {today ? <span className={styles.today}><span className={styles.todayLabel}>24h</span> <span data-tone={today.tone ?? undefined}>{today.text}</span></span> : null}
      </div>
      {holdings.length ? <dl className={styles.holdings}>
        {holdings.map(item => <div key={item.key} className={styles.holding}>
          <dt>{item.label}</dt>
          <dd>
            {item.value ? <b>{item.value}</b> : null}
            {item.amount ? <span>{item.amount}</span> : null}
          </dd>
        </div>)}
      </dl> : null}
      {details ? <>
        <DisclosureButton aria-controls={open ? detailsId : undefined} aria-expanded={open} className={styles.more} onClick={() => setOpen(!open)} size="sm" variant="ghost">Wallet details</DisclosureButton>
        {open ? <div className={styles.details} id={detailsId}>{details}</div> : null}
      </> : null}
    </section>
  );
}
