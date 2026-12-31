import type { ReactNode } from "react";
import { shareText, TOP10_SERVICES_NOTE, TOP10_SERVICES_WORD } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { HeaderFact } from "#web/components/blast-ui/blocks/coin/HeaderFacts.tsx";
import type { MarketFact } from "./CoinPageParts.tsx";

/**
 * Keep the same columns across launch types and widths: the first three fit above Trade on a phone. `topExcludesServices`
 * (the read's `top10_excludes_services`) makes Top 10's label state that service wallets are left out.
 */
export function coinMarketFacts({ liquidity, volume, buyers, holders, top, topExcludesServices = false, fdv, waiting, holdersWaiting = waiting, timing, fdvTiming }: Readonly<{
  liquidity: ReactNode; volume: ReactNode; buyers?: number | null; holders?: number | null;
  top?: number | null; topExcludesServices?: boolean; fdv: ReactNode; waiting?: ReactNode; holdersWaiting?: ReactNode;
  timing?: MarketFact["timing"]; fdvTiming?: MarketFact["timing"];
}>): readonly MarketFact[] {
  return [
    { label: "Liquidity", value: liquidity },
    { label: "24h volume", value: volume, timing },
    { label: "Holders", value: holders === null ? null : holders?.toLocaleString("en-US") ?? holdersWaiting },
    { label: "Buyers", value: buyers?.toLocaleString("en-US") ?? waiting },
    topExcludesServices
      ? { label: TOP10_SERVICES_WORD, value: shareText(top) ?? waiting, note: TOP10_SERVICES_NOTE }
      : { label: "Top 10", value: shareText(top) ?? waiting },
    { label: "FDV", value: fdv, timing: fdvTiming },
  ];
}

/** The highest market cap. Blast has the whole history of its own launches; of a listed coin it knows only since it began tracking the pool. */
export function highFact(listed: boolean, value: ReactNode): HeaderFact {
  return { label: listed ? "High" : "ATH", place: "ATH", value };
}

/** The header's own places after market cap and price, in its order, that the row under the chart would repeat. */
export const HEADER_FACT_LABELS: ReadonlySet<string> = new Set(["24h volume", "Liquidity", "Holders"]);

/** Keep the overview from repeating facts already in the chart header. */
export function rowFacts(facts: readonly MarketFact[], inHeader: boolean): readonly MarketFact[] {
  return facts.filter(({ value }) => value !== null).map((fact) => inHeader && HEADER_FACT_LABELS.has(fact.label) ? { ...fact, inHeader } : fact);
}
