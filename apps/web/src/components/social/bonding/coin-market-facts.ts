import type { ReactNode } from "react";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { shareText, TOP10_SERVICES_NOTE, TOP10_SERVICES_WORD } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { MarketFact } from "./CoinPageParts.tsx";

/**
 * The window's buying against its selling: dollars on each side, and the wallets behind them.
 *
 * The dollars are summed as numbers because they size a bar, not a trade. Every figure the bar
 * prints keeps the exact string the read sent.
 */
export function windowPressure(activity: HomeCoin["activity"] | null) {
  if (!activity) return null;
  const side = (rows: ReadonlyArray<{ usd: string | null }>) => ({
    usd: rows.reduce((sum, row) => sum + (row.usd === null ? 0 : Number(row.usd)), 0),
    priced: rows.filter((row) => row.usd !== null).length,
    unpriced: rows.filter((row) => row.usd === null).length,
  });
  const bought = side(activity.bought);
  const sold = side(activity.sold);
  // A side that traded but cannot be priced is not a side that traded nothing. Counting its null
  // prices as zero printed "100% buying / 4 wallets selling 0%" over a window where four wallets
  // sold -- a false number on a figure people act on. With nothing to weigh it against, the split
  // is not a fact, so the bar is not drawn at all.
  const mute = (one: typeof bought) => one.unpriced > 0 && one.priced === 0;
  if (mute(bought) || mute(sold)) return null;
  if (bought.usd + sold.usd <= 0) return null;
  return {
    bought: bought.usd,
    sold: sold.usd,
    buyers: activity.buyers,
    sellers: activity.sellers,
    unpriced: bought.unpriced + sold.unpriced,
    // The window these figures are of, named from the read itself rather than from whatever range
    // the chart is showing. A trader reading "net +$4.1K" under a 1W chart will take it for the
    // week unless the line says otherwise, and the read answers one window, not the chart's.
    window: activity.window,
  };
}

/**
 * Keep the same columns across launch types. The first three are visible on phones. `topExcludesServices`
 * (the read's `top10_excludes_services`) makes Top 10's label state that service wallets are left out.
 */
export function coinMarketFacts({ liquidity, volume, buyers, holders, top, topExcludesServices = false, fdv, waiting, holdersWaiting = waiting, timing, fdvTiming, holdersFirst }: Readonly<{
  liquidity: ReactNode; volume: ReactNode; buyers?: number | null; holders?: number | null;
  top?: number | null; topExcludesServices?: boolean; fdv: ReactNode; waiting?: ReactNode; holdersWaiting?: ReactNode; holdersFirst: boolean;
  timing?: MarketFact["timing"]; fdvTiming?: MarketFact["timing"];
}>): readonly MarketFact[] {
  const buyerCount = { label: "Buyers", value: buyers?.toLocaleString("en-US") ?? waiting };
  const holderCount = { label: "Holders", value: holders === null ? null : holders?.toLocaleString("en-US") ?? holdersWaiting };
  return [
    { label: "Liquidity", value: liquidity },
    { label: "24h volume", value: volume, timing },
    ...(holdersFirst ? [holderCount, buyerCount] : [buyerCount, holderCount]),
    topExcludesServices
      ? { label: TOP10_SERVICES_WORD, value: shareText(top) ?? waiting, note: TOP10_SERVICES_NOTE }
      : { label: "Top 10", value: shareText(top) ?? waiting },
    { label: "FDV", value: fdv, timing: fdvTiming },
  ];
}

/** The facts a desktop coin header shows beside the cap and the price; the row under the chart leaves them out. */
export const HEADER_FACT_LABELS: ReadonlySet<string> = new Set(["24h volume", "Holders"]);

/**
 * The cells of the row under the chart: every figure this coin can have, less those a desktop header shows.
 * `moved` counts the latter, and the stylesheet keeps their room on a narrow screen, where they come down on hydration.
 */
export function rowFacts(facts: readonly MarketFact[], inHeader: boolean): Readonly<{ cells: readonly MarketFact[]; moved: number | undefined }> {
  const available = facts.filter(({ value }) => value !== null);
  const cells = inHeader ? available.filter(({ label }) => !HEADER_FACT_LABELS.has(label)) : available;
  return { cells, moved: available.length - cells.length || undefined };
}
