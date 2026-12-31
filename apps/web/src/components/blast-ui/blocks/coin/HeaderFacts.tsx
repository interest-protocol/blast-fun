import type { ReactNode } from "react";
import { LiveFigureCue } from "#web/components/blast-ui/LiveFigureCue.tsx";
import { MissingFigure, WaitingFigure } from "./WaitingFigure.tsx";
import styles from "./bonding-coin.module.css";

/** `place`: the fact whose place in the row it takes, for one that goes by another name there. */
export type HeaderFact = Readonly<{ label: string; place?: string; value: ReactNode; timing?: Readonly<{ pending: boolean; asOf?: number | null; maxAgeMs?: number }> }>;

type Reading = Readonly<{ tradeId: string | null; waiting: boolean }>;

function FactFigure({ label, value, tradeId, waiting }: HeaderFact & Reading) {
  if (value === undefined) return waiting ? <WaitingFigure sample="00.0K" /> : <MissingFigure />;
  return typeof value === "string" && label !== "24h volume" ? <LiveFigureCue tradeId={tradeId} value={value}>{value}</LiveFigureCue> : value;
}

function FactCell({ fact, ...reading }: Readonly<{ fact: HeaderFact }> & Reading) {
  const { label, place = label, timing } = fact;
  return <div data-market-fact={place}
    data-timing-state={timing && (timing.pending ? "pending" : "settled")}
    data-timing-as-of={timing?.asOf ?? undefined} data-timing-max-age-ms={timing?.maxAgeMs}>
    <dt>{label}</dt>
    <dd><FactFigure {...fact} {...reading} /></dd>
  </div>;
}

/**
 * A coin header's market facts, beside the cap and the price: a short muted label over each figure, or before it on a phone's one line. A figure on
 * its way is a `WaitingFigure`; one its read had no answer for (`undefined`) holds its place with a dash, or with a
 * skeleton where the whole row still waits for its reads (`waiting`); one the coin can never have (`null`) is left out,
 * and the stylesheet gives each label its own place, so the others stay where every coin has them.
 * A string figure pulses when a trade moves it; the day's volume does not, since every trade moves it.
 */
export function HeaderFacts({ facts, tradeId = null, waiting = false }: Readonly<{ facts: readonly HeaderFact[]; tradeId?: string | null; waiting?: boolean }>) {
  const shown = facts.filter((fact) => fact.value !== null);
  if (!shown.length) return null;
  return <dl className={styles.headerFacts} data-header-facts="">
    {shown.map((fact) => <FactCell key={fact.label} fact={fact} tradeId={tradeId} waiting={waiting} />)}
  </dl>;
}
