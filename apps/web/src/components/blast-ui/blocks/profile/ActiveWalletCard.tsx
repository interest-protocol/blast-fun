"use client";

import { useId, useState, type ReactNode } from "react";
import { WalletIcon } from "../../Icons.tsx";
import { shortAddress } from "@blast/core/web/format.ts";
import { CopyAddress } from "../../CopyAddress.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import { Switch } from "../../kit/Switch.tsx";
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

/** Whether visitors see this portfolio on the profile: the Settings privacy switch, where the owner looks at it. */
export type PortfolioVisibility = Readonly<{
  /** Null while the setting loads. */
  on: boolean | null;
  busy?: boolean;
  /** A private account hides everything: the switch is off and says why. */
  locked?: boolean;
  onChange(on: boolean): void;
}>;

function VisibilitySwitch({ visibility }: Readonly<{ visibility: PortfolioVisibility }>) {
  const labelId = useId();
  // A switch that cannot move reads as broken: a private account says what hides the portfolio instead.
  if (visibility.locked) return <span className={styles.visibility}>Hidden from visitors: private account</span>;
  return (
    <span className={styles.visibility}>
      <span id={labelId}>Visitors see portfolio</span>
      <Switch aria-labelledby={labelId} busy={visibility.busy} checked={visibility.on === true} disabled={visibility.on === null} onCheckedChange={visibility.onChange} size="sm" />
    </span>
  );
}

function Holdings({ holdings }: Readonly<{ holdings: readonly WalletHolding[] }>) {
  if (!holdings.length) return null;
  return (
    <dl className={styles.holdings}>
      {holdings.map(item => <div key={item.key} className={styles.holding}>
        <dt>{item.label}</dt>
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
 * is and how to fund it, third what it holds. Comparing wallets and the value history fold away.
 */
export function ActiveWalletCard({ address, value, approx = false, today, holdings, actions, details, visibility }: Readonly<{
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
  /** The owner's show-or-hide switch for visitors. */
  visibility?: PortfolioVisibility;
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
      <Holdings holdings={holdings} />
      {details || visibility ? <div className={styles.foot}>
        {details ? <DisclosureButton aria-controls={open ? detailsId : undefined} aria-expanded={open} className={styles.more} onClick={() => setOpen(!open)} size="sm" variant="ghost">Wallet details</DisclosureButton> : <span />}
        {visibility ? <VisibilitySwitch visibility={visibility} /> : null}
      </div> : null}
      {details && open ? <div className={styles.details} id={detailsId}>{details}</div> : null}
    </section>
  );
}
