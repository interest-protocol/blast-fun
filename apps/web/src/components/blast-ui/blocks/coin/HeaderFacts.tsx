import type { ReactNode } from "react";
import { LiveFigureCue } from "#web/components/blast-ui/LiveFigureCue.tsx";
import styles from "./bonding-coin.module.css";

export type HeaderFact = Readonly<{ label: string; value: ReactNode; timing?: Readonly<{ pending: boolean; asOf?: number | null; maxAgeMs?: number }> }>;

/**
 * A coin header's market facts, one wrapping line under the cap: a short muted label beside each figure. A figure on
 * its way (`undefined`) holds its place with a dash; one the coin can never have (`null`) is left out with its label.
 * A string figure pulses when a trade moves it; the day's volume does not, since every trade moves it.
 */
export function HeaderFacts({ facts, tradeId = null }: Readonly<{ facts: readonly HeaderFact[]; tradeId?: string | null }>) {
  const shown = facts.filter((fact) => fact.value !== null);
  if (!shown.length) return null;
  return <dl className={styles.headerFacts} data-header-facts="">
    {shown.map(({ label, value, timing }) => <div key={label} data-market-fact={label}
      data-timing-state={timing && (timing.pending ? "pending" : "settled")}
      data-timing-as-of={timing?.asOf ?? undefined} data-timing-max-age-ms={timing?.maxAgeMs}>
      <dt>{label}</dt>
      <dd>{value === undefined ? <><span aria-hidden="true">&mdash;</span><span className="sr">No figure</span></>
        : typeof value === "string" && label !== "24h volume" ? <LiveFigureCue tradeId={tradeId} value={value}>{value}</LiveFigureCue> : value}</dd>
    </div>)}
  </dl>;
}
