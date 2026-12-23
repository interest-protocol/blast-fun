"use client";

import { Fragment, useId, useState, type ReactNode } from "react";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { Collapse } from "../../Collapse.tsx";
import { CopyValue } from "../../kit/CopyValue.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import styles from "./CoinQuote.module.css";

type RouteCoin = Readonly<{ coinType: string; symbol: string; iconUrl: string | null }>;

/** What the trade passes through. A curve trade has no steps, only its name ("Blast curve"). */
type QuoteRoute = Readonly<{
  /** The route in words, for a hover and a screen reader: "SUI → USDC → JOEY · Cetus". */
  label: string;
  coins: readonly RouteCoin[];
  steps: readonly Readonly<{ from: RouteCoin; to: RouteCoin; venue: string }>[];
}>;

export type QuoteFacts = Readonly<{
  minimum: { text: string; exact: string } | null;
  blastFee: string | null;
  network: string | null;
  rate: string | null;
  impact: { value: string; tone: "warn" | "down" | null } | null;
  slippage: string | null;
  route: string | QuoteRoute | null;
}>;

function Fact({ label, children, tone }: Readonly<{
  label: string;
  children: ReactNode;
  tone?: "warn" | "down" | null;
}>) {
  return <div><dt>{label}</dt><dd data-tone={tone}>{children ?? NO_VALUE}</dd></div>;
}

function CopyFact({ label, value }: Readonly<{ label: string; value: string | null }>) {
  return <Fact label={label}>
    {value && <CopyValue value={value} label={label}>
      <span className={styles.singleLine}>{value}</span>
    </CopyValue>}
  </Fact>;
}

const mark = (coin: RouteCoin) => <CoinMark coin={{ key: coin.coinType, coinType: coin.coinType, symbol: coin.symbol, iconUrl: coin.iconUrl }} size={16} showInitial />;
const arrow = <span aria-hidden="true" className={styles.arrow}>→</span>;

/** Coins on the one line before the middle folds into "+3"; the steps under it always show them all. */
const ROUTE_COINS = 4;

/** The route as its coins on one line, however long it is; a press opens every step with its venue (Jose, 2026-12-23). */
function RouteFact({ route }: Readonly<{ route: QuoteRoute }>) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const { coins, steps, label } = route;
  const folded = coins.length > ROUTE_COINS;
  const shown = folded ? [coins[0]!, coins.at(-1)!] : coins;
  return <div>
    <dt>Route</dt>
    <dd>
      <DisclosureButton aria-controls={id} aria-expanded={open} aria-label={`Route: ${label}`} title={label} className={styles.routeLine}
        onClick={() => setOpen(!open)} size="sm" variant="ghost">
        <span className={styles.path}>
          {shown.map((coin, index) => <Fragment key={coin.coinType}>
            {index > 0 && arrow}
            {folded && index > 0 && <>+{coins.length - 2}{arrow}</>}
            {mark(coin)}
          </Fragment>)}
        </span>
      </DisclosureButton>
    </dd>
    <dd className={styles.steps}>
      <Collapse id={id} open={open}>
        <ol>{steps.map(({ from, to, venue }) => <li key={from.coinType + to.coinType}>
          <span className={styles.path}>{mark(from)}{from.symbol}{arrow}{mark(to)}{to.symbol}</span>
          <span>{venue}</span>
        </li>)}</ol>
      </Collapse>
    </dd>
  </div>;
}

/** A fact only some trades have (a curve's "Bonded after buy", "Burned"), listed under Trade details. */
export type QuoteExtra = Readonly<{ label: string; value: ReactNode }>;

/** The cost rows alone, for a ticket that is not a quote (a limit order, a DCA). */
export function TradeFacts({ label, rows }: Readonly<{ label: string; rows: readonly QuoteExtra[] }>) {
  return <dl className={styles.facts} aria-label={label}>
    {rows.map((row) => <Fact key={row.label} label={row.label}>{row.value}</Fact>)}
  </dl>;
}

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
        {minimum && <CopyValue value={minimum.exact} label="minimum received">
          <span className={styles.minimum}>{minimum.text}</span>
        </CopyValue>}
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
          <CopyFact label="Exchange rate" value={rate} />
          <Fact label="Price impact" tone={impact?.tone}>{impact?.value}</Fact>
          {slippageControl ? null : <Fact label="Max slippage">{slippage}</Fact>}
          {route && typeof route === "object" ? <RouteFact route={route} /> : <Fact label="Route">{route}</Fact>}
          {extra.map(({ label, value }) => <Fact key={label} label={label}>{value}</Fact>)}
        </dl>
        {slippageControl ? <div className={styles.settings}><span aria-hidden="true">Max slippage</span>{slippageControl}</div> : null}
      </Collapse>
    </div>
    {children}
  </>;
}
