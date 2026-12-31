import type { ReactNode } from "react";
import { shareText, TOP10_SERVICES_NOTE, TOP10_SERVICES_WORD } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { MarketFact, Pressure } from "./CoinPageParts.tsx";

type Side = Readonly<{ usd: number; unpriced: number; priced: number; wallets: number | null }>;
/**
 * Both sides as the bar shows them. A side that traded but cannot be priced is not a side that traded nothing. Counting
 * its null prices as zero printed "100% buying / 4 wallets selling 0%" over a window where four wallets sold -- a false
 * number on a figure people act on. With nothing to weigh it against, the split is not a fact, so no bar is drawn.
 */
function pressureOf(bought: Side, sold: Side, window: string): Pressure | null {
  const mute = (side: Side) => side.unpriced > 0 && side.priced === 0;
  if (mute(bought) || mute(sold) || bought.usd + sold.usd <= 0) return null;
  return { bought: bought.usd, sold: sold.usd, buyers: bought.wallets, sellers: sold.wallets, unpriced: bought.unpriced + sold.unpriced, window };
}

type Swap = Readonly<{ side: "buy" | "sell"; usd_value: string | null; sender: string | null; timestamp_ms: number }>;

/** A fixed sample keeps its value as it ages. Its newest trade dates the result. A trade recorded with $0 has no price. */
export function tapePressure(swaps: readonly Swap[], window: string): Pressure | null {
  const side = (which: Swap["side"]): Side => {
    const traded = swaps.filter((swap) => swap.side === which);
    const priced = traded.filter(({ usd_value }) => Number(usd_value) > 0);
    return {
      usd: priced.reduce((sum, { usd_value }) => sum + Number(usd_value), 0), priced: priced.length, unpriced: traded.length - priced.length,
      wallets: traded.some(({ sender }) => !sender) ? null : new Set(traded.map(({ sender }) => sender)).size,
    };
  };
  return pressureOf(side("buy"), side("sell"), window);
}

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

/** The header's own places after market cap and price, in its order, that the row under the chart would repeat. */
export const HEADER_FACT_LABELS: ReadonlySet<string> = new Set(["24h volume", "Liquidity", "Holders"]);

/** Keep the overview from repeating facts already in the chart header. */
export function rowFacts(facts: readonly MarketFact[], inHeader: boolean): readonly MarketFact[] {
  return facts.filter(({ value }) => value !== null).map((fact) => inHeader && HEADER_FACT_LABELS.has(fact.label) ? { ...fact, inHeader } : fact);
}
