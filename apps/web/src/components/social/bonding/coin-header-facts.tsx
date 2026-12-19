import type { ReactNode } from "react";
import { HeaderFacts } from "#web/components/blast-ui/blocks/coin/HeaderFacts.tsx";
import { HoldersShortcut } from "#web/components/blast-ui/blocks/coin/HoldersShortcut.tsx";
import { poolPrices } from "#web/components/charts/candle-data.ts";
import { useMarketCapRate } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { useRaiseAllTimeHigh, useSharedAllTimeHigh } from "#web/components/launchpad/chart/use-all-time-high.ts";
import { CoinCapFigure, type MarketFact } from "./CoinPageParts.tsx";
import { HEADER_FACT_LABELS } from "./coin-market-facts.ts";

type AthUnits = Readonly<{ memeDecimals: number; quoteDecimals: number }>;

/**
 * The all-time high on the header's own scale: the highest price the coin has traded at times the supply in
 * circulation now, so it compares directly with the cap beside it. A live price above it raises the shared high, which
 * the chart's ATH line reads too, so the two never disagree.
 */
function useAthFigure(coinType: string | null, units: AthUnits | null, price: string | null | undefined, charted: boolean): ReactNode | null | undefined {
  const lifetime = useSharedAllTimeHigh(coinType);
  useRaiseAllTimeHigh(coinType, price);
  const capRate = useMarketCapRate();
  // The chart of a coin with a curve always reads it, so its place is held until then: the figures sit at the header's
  // end, and a late one would push them all aside. Any other page may never read it, so it has no ATH.
  if (lifetime === undefined && charted) return undefined;
  if (lifetime == null || !units || capRate == null) return null;
  return <CoinCapFigure cap={poolPrices(units.memeDecimals, units.quoteDecimals, capRate).price(lifetime)} tradeId={null} />;
}

/**
 * Liquidity, the day's volume, holders and the all-time high, under the cap on a desktop coin header: the same row,
 * in the same order, on every page that shows a coin with a market (a coin page and a graduated presale alike).
 * `facts` are the page's own market facts; this keeps the header's and adds the ATH.
 */
export function CoinHeaderFactRow({ facts, coinType, units, price, charted, tradeId }: Readonly<{
  facts: readonly MarketFact[]; coinType: string | null; units: AthUnits | null; price: string | null | undefined; charted: boolean; tradeId: string | null;
}>) {
  const shown = facts.filter((fact) => HEADER_FACT_LABELS.has(fact.label))
    // Holders keeps the row's shortcut to the Holders tab.
    .map((fact) => fact.label === "Holders" && typeof fact.value === "string" ? { ...fact, value: <HoldersShortcut count={fact.value} /> } : fact);
  const ath = useAthFigure(coinType, units, price, charted);
  return <HeaderFacts tradeId={tradeId} facts={[...shown, { label: "ATH", value: ath }]} />;
}
