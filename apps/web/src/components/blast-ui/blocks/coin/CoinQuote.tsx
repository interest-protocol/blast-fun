"use client";

import type { ReactNode } from "react";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { Collapse } from "../../Collapse.tsx";
import { InspectValue } from "../../InspectValue.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import styles from "./CoinQuote.module.css";

export type QuoteFacts = Readonly<{
  minimum: { text: string; exact: string } | null;
  blastFee: string | null;
  network: string | null;
  rate: string | null;
  impact: { value: string; tone: "warn" | "down" | null } | null;
  slippage: string | null;
  route: string | null;
}>;

function Fact({ label, children, tone }: Readonly<{
  label: string;
  children: ReactNode;
  tone?: "warn" | "down" | null;
}>) {
  return <div><dt>{label}</dt><dd data-tone={tone}>{children ?? NO_VALUE}</dd></div>;
}

function InspectFact({ label, value }: Readonly<{ label: string; value: string | null }>) {
  return <Fact label={label}>
    {value && <InspectValue value={value} label={label}>
      <span className={styles.singleLine}>{value}</span>
    </InspectValue>}
  </Fact>;
}

/** A fact only some trades have (a curve's "Bonded after buy", "Burned"), listed under Trade details. */
export type QuoteExtra = Readonly<{ label: string; value: ReactNode }>;

/**
 * Keep the three costs in the same place while the action requests a fresh price. Every coin page
 * shows the same three rows; what only some trades have goes under Trade details.
 */
export function CoinQuote({ id, facts, open, onOpenChange, notice, alert = false, feeLabel = "Blast fee", extra = [], slippageControl, children }: Readonly<{
  id: string;
  facts: QuoteFacts;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  notice?: ReactNode;
  alert?: boolean;
  /** "Blast fee" for a routed trade; a curve names its own fee ("Curve fee"). */
  feeLabel?: string;
  extra?: readonly QuoteExtra[];
  /** Under Trade details: the choices that set Max slippage. */
  slippageControl?: ReactNode;
  children: ReactNode;
}>) {
  const { minimum, blastFee, network, rate, impact, slippage, route } = facts;
  return <>
    <dl id={id} className={styles.facts} aria-label="Trade costs">
      <Fact label="Minimum received">
        {minimum && <InspectValue value={minimum.exact} label="minimum received">
          <span className={styles.minimum}>{minimum.text}</span>
        </InspectValue>}
      </Fact>
      <Fact label={feeLabel}>{blastFee}</Fact>
      <Fact label="Network fee">{network}</Fact>
    </dl>
    <div className={styles.details}>
      <div className={styles.summary} data-alert={alert || undefined}>
        {notice}
        <DisclosureButton aria-controls={id + "-details"} aria-expanded={open} className={styles.toggle}
          onClick={() => onOpenChange(!open)} variant="ghost">
          <span className={alert ? "sr" : undefined}>Trade details</span>
        </DisclosureButton>
      </div>
      <Collapse id={id + "-details"} open={open}>
        <dl className={styles.facts}>
          <InspectFact label="Exchange rate" value={rate} />
          <Fact label="Price impact" tone={impact?.tone}>{impact?.value}</Fact>
          {slippageControl ? null : <Fact label="Max slippage">{slippage}</Fact>}
          <InspectFact label="Route" value={route} />
          {extra.map(({ label, value }) => <Fact key={label} label={label}>{value}</Fact>)}
        </dl>
        {slippageControl ? <div className={styles.settings}><span aria-hidden="true">Max slippage</span>{slippageControl}</div> : null}
      </Collapse>
    </div>
    {children}
  </>;
}
