"use client";

import { Fragment, useId, useState, type ReactNode } from "react";
import { CoinMark } from "../../CoinMark.tsx";
import { Collapse } from "../../Collapse.tsx";
import { CopyValue } from "../../kit/CopyValue.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import type { FormFact } from "../../kit/TransactionForm.tsx";
import { OwnAmount } from "../../use-shell-prefs.ts";
import styles from "./quote-rows.module.css";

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
  /** The SUI a wallet holds that cannot pay the network fee: `network` says what it needs. */
  networkHeld?: string;
  rate: string | null;
  /** Left out where the trade has none, as on a curve. */
  impact?: Readonly<{ value: string; tone: "warn" | "down" | null }> | null;
  slippage: string | null;
  route: string | QuoteRoute | null;
}>;

const mark = (coin: RouteCoin) => <CoinMark coin={{ key: coin.coinType, coinType: coin.coinType, symbol: coin.symbol, iconUrl: coin.iconUrl }} size={16} showInitial />;
const arrow = <span aria-hidden="true" className={styles.arrow}>→</span>;

/** Coins on the one line before the middle folds into "+3"; the steps under it always show them all. */
const ROUTE_COINS = 4;

/** The route as its coins on one line, however long it is; a press opens every step with its venue (Jose, 2026-12-23). */
function RouteValue({ route }: Readonly<{ route: QuoteRoute }>) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const { coins, steps, label } = route;
  const folded = coins.length > ROUTE_COINS;
  const shown = folded ? [coins[0]!, coins.at(-1)!] : coins;
  return <>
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
    <Collapse id={id} open={open}>
      <ol className={styles.steps}>{steps.map(({ from, to, venue }) => <li key={from.coinType + to.coinType}>
        <span className={styles.path}>{mark(from)}{from.symbol}{arrow}{mark(to)}{to.symbol}</span>
        <span>{venue}</span>
      </li>)}</ol>
    </Collapse>
  </>;
}

/** What a quote has to say, before the form places it. */
export type QuoteRows = Readonly<{
  facts: QuoteFacts;
  /** "Blast fee" for a routed trade; a curve names its own fee ("Curve fee"). */
  feeLabel?: string;
  /** What the minimum is of: a swap into a presale commits it ("You commit at least"). */
  leastLabel?: string;
  /** Every digit of a Max, when the field above shows fewer than are traded. */
  pays?: Readonly<{ label: string; exact: string }> | null;
  /** The minimum is not the one the trader pressed on. */
  priceChanged?: boolean;
  /** What only this trade costs the trader ("Low payout"): never behind Details. */
  warnings?: readonly FormFact[];
  /** What only some trades have ("Bonded after buy", "Burned"), under Details. */
  extra?: readonly FormFact[];
}>;

/** An amount on one line; a press copies every digit. */
const figure = (text: string, exact: string, label: string) => <CopyValue value={exact} label={label}><span className={styles.minimum}>{text}</span></CopyValue>;

/** The terms that turned against the trader, in words: a new minimum, then each such row. */
function saidTerms(leastLabel: string, newMinimum: string | undefined, against: readonly FormFact[]): string {
  const terms = against.flatMap(({ label, value }) => typeof value === "string" ? [`${label}: ${value}`] : []);
  return [...(newMinimum ? [`Price changed. ${leastLabel} ${newMinimum}`] : []), ...terms].join(". ");
}

/**
 * A quote as the rows of a `TransactionForm`, the same ones in the same order on every trade: the least you get and
 * the two fees, then under Details the rate, the slippage and the route. A price impact that costs the trader moves up.
 * `slippage` is the choice that sets it, left out where it is fixed.
 */
export function quoteRows(
  { facts, feeLabel = "Blast fee", leastLabel = "You get at least", priceChanged = false, pays = null, warnings = [], extra = [] }: QuoteRows, slippage?: ReactNode,
): Readonly<{ facts: readonly FormFact[]; details: readonly FormFact[]; said: string }> {
  const { minimum, blastFee, network, networkHeld, rate, impact, route } = facts;
  const impactRow: FormFact = { label: "Price impact", value: impact?.value ?? null, tone: impact?.tone ?? undefined };
  const costly = impactRow.tone !== undefined;
  const networkRow: FormFact = { label: "Network fee", value: network, tone: networkHeld ? "down" : undefined };
  return {
    said: saidTerms(leastLabel, priceChanged ? minimum?.text : undefined, [...(networkHeld ? [networkRow] : []), ...(costly ? [impactRow] : []), ...warnings]),
    facts: [
      ...(pays ? [{ label: pays.label, value: figure(pays.exact, pays.exact, "the exact amount") }] : []),
      { label: leastLabel, tone: priceChanged ? "warn" : undefined, value: minimum && figure(minimum.text, minimum.exact, "the least you get") },
      { label: feeLabel, value: blastFee },
      networkRow,
      ...(networkHeld ? [{ label: "SUI you have", value: <OwnAmount text={networkHeld} />, tone: "down" as const }] : []),
      ...(costly ? [impactRow] : []),
      ...warnings,
    ],
    details: [
      { label: "Exchange rate", value: rate && <CopyValue value={rate} label="Exchange rate">{rate}</CopyValue> },
      ...(costly || impact === undefined ? [] : [impactRow]),
      { label: "Max slippage", value: slippage ?? facts.slippage },
      { label: "Route", value: route && typeof route === "object" ? <RouteValue route={route} /> : route },
      ...extra,
    ],
  };
}
