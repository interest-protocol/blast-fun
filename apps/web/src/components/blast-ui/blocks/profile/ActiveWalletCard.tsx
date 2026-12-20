"use client";

import type { ReactNode } from "react";
import { EyeIcon, EyeOffIcon, WalletIcon } from "../../Icons.tsx";
import { shortAddress } from "@blast/core/web/format.ts";
import { PayMark } from "../trade/PayMark.tsx";
import { CopyAddress } from "../../CopyAddress.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import styles from "./ActiveWalletCard.module.css";

export type WalletHolding = Readonly<{
  key: string;
  /** "SUI", "USDC", "Coins". */
  label: string;
  /** Whole units ("1.25"); left out for a dollar-only bucket such as Coins. */
  amount?: string;
  /** Its dollar value ("$2.10"); left out when unpriced. */
  value?: string | null;
}>;

function Holdings({ holdings }: Readonly<{ holdings: readonly WalletHolding[] }>) {
  if (!holdings.length) return null;
  return (
    <dl className={styles.holdings}>
      {holdings.map(item => <div key={item.key} className={styles.holding}>
        <dt>{item.key === "sui" || item.key === "usdc"
          ? <span role="img" aria-label={item.label} title={item.label}><PayMark pay={item.key} size={16} /></span>
          : item.label}</dt>
        <dd>
          {item.value ? <b>{item.value}</b> : null}
          {item.amount ? <span>{item.amount}</span> : null}
        </dd>
      </div>)}
    </dl>
  );
}

/**
 * The wallet this portfolio reads, as the first thing on the Portfolio tab (Jose, 2026-12-17: the
 * active wallet should never feel like an afterthought). First its value, second which wallet it
 * is and how to fund it, third what it holds. Nothing folds away: the eye hides amounts in place.
 */
export function ActiveWalletCard({ address, value, approx = false, today, holdings, actions, hidden = false, onHide }: Readonly<{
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
  /** Amounts are hidden on this device. */
  hidden?: boolean;
  /** The eye beside the value: hide or show amounts everywhere. */
  onHide?: () => void;
}>) {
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
        {onHide ? <KitButton aria-label={hidden ? "Show amounts" : "Hide amounts"} aria-pressed={hidden} className={styles.eye} icon={hidden ? <EyeOffIcon /> : <EyeIcon />} onClick={onHide} size="sm" variant="text" /> : null}
        {today ? <span className={styles.today}><span className={styles.todayLabel}>24h</span> <span data-tone={today.tone ?? undefined}>{today.text}</span></span> : null}
      </div>
      <Holdings holdings={holdings} />
    </section>
  );
}
