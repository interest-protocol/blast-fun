import type { ReactNode } from "react";
import { LiveFigureCue } from "#web/components/blast-ui/LiveFigureCue.tsx";
import { MissingFigure, WaitingFigure } from "./WaitingFigure.tsx";
import styles from "./bonding-coin.module.css";

export type HeaderFact = Readonly<{ label: string; value: ReactNode; timing?: Readonly<{ pending: boolean; asOf?: number | null; maxAgeMs?: number }>; settled?: boolean }>;

/** About the width each figure lands at. */
const SAMPLES: Readonly<Record<string, string>> = { Holders: "0,000" };

function FactFigure({ label, value, timing, settled, tradeId }: HeaderFact & Readonly<{ tradeId: string | null }>) {
  if (value === undefined) return settled || timing?.pending === false ? <MissingFigure /> : <WaitingFigure sample={SAMPLES[label] ?? "00.0K"} />;
  return typeof value === "string" && label !== "24h volume" ? <LiveFigureCue tradeId={tradeId} value={value}>{value}</LiveFigureCue> : value;
}

function FactCell({ fact, tradeId }: Readonly<{ fact: HeaderFact; tradeId: string | null }>) {
  const { label, timing } = fact;
  return <div data-market-fact={label}
    data-timing-state={timing && (timing.pending ? "pending" : "settled")}
    data-timing-as-of={timing?.asOf ?? undefined} data-timing-max-age-ms={timing?.maxAgeMs}>
    <dt>{label}</dt>
    <dd><FactFigure {...fact} tradeId={tradeId} /></dd>
  </div>;
}

/**
 * A coin header's market facts, one wrapping line under the cap: a short muted label beside each figure. A figure on
 * its way (`undefined`) holds its place with a skeleton, and with a dash once its read ended without one (`settled`);
 * one the coin can never have (`null`) is left out with its label.
 * A string figure pulses when a trade moves it; the day's volume does not, since every trade moves it.
 */
export function HeaderFacts({ facts, tradeId = null }: Readonly<{ facts: readonly HeaderFact[]; tradeId?: string | null }>) {
  const shown = facts.filter((fact) => fact.value !== null);
  if (!shown.length) return null;
  return <dl className={styles.headerFacts} data-header-facts="">
    {shown.map((fact) => <FactCell key={fact.label} fact={fact} tradeId={tradeId} />)}
  </dl>;
}
