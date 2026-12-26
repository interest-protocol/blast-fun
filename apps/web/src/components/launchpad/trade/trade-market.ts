import { answerSection, parseCurveBody } from "@blast/core/modules/launchpad-coin/market-sections.ts";
import { witnessVenue } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { readCoinMarketSummary, type CoinSummary } from "@blast/core/modules/launchpad-contract/coin.ts";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";
import { readV1 } from "@blast/core/modules/launchpad-contract/v1.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { indexedPoolCoin, type PoolQuote } from "@blast/core/modules/social/coins/coin-catalog.ts";

import { fetchCoinMarket } from "../../social/blast-mode/workspace/panels/coin-market-reads.ts";
import { WorkspaceDataUnavailable } from "../../social/blast-mode/workspace/live-read.ts";
import { chartedPoolKey, type ChartPage } from "../coin/coin-chart-options.ts";
import { sectionData } from "../coin/coin-view.ts";

const CURVE_POOL = "blast_curve:";

/**
 * Where a coin trades, and what its chart reads:
 * - `launch`: a Blast launch, filling or graduated. `page` is what the coin page hands its chart (`coinChartOptions`).
 * - `pool`: a presale's or a listed coin's pool. `poolKey` is null for a pool with no price history.
 * - `untracked`: no pool Blast follows. It trades by its best route, without a chart.
 */
export type TradeMarket =
  | Readonly<{ kind: "launch"; onCurve: boolean; page: ChartPage }>
  | Readonly<{ kind: "pool"; presaleId: string | null; poolKey: string | null; decimals: number; quote: PoolQuote }>
  | Readonly<{ kind: "untracked" }>;

/**
 * The coin page's server knows this before it answers. Here the browser finds it from the coin's type alone, so a pressed
 * row and a cold link give the same answer. A read that fails throws: a coin with an unknown market is never taken for one
 * with no pool, which would send a curve coin down another route.
 */
export async function readTradeMarket(coinType: string, market: MarketDataDependencies, signal: AbortSignal): Promise<TradeMarket> {
  // A listed coin has a pool on a venue, so it is on no curve, and its row in the coin list names that pool.
  const listed = indexedPoolCoin(coinType);
  if (listed) return { kind: "pool", presaleId: null, poolKey: listed.poolKey, decimals: listed.decimals, quote: listed.quote };
  const read = await readCoinMarketSummary(coinType, market);
  if (read.status !== "unavailable" && read.data.kind === "refused" && read.data.httpStatus === 404) return readSale(coinType, signal);
  const coin = answerSection(read);
  const summary = sectionData(coin);
  if (!summary) throw unread();
  const launchId = summary.pools.find((pool) => pool.startsWith(CURVE_POOL))?.slice(CURVE_POOL.length);
  // A coin that is known and was on no curve is a sale's, or one that only trades on a venue.
  return launchId ? readLaunch(coinType, launchId, summary, coin, market) : readSale(coinType, signal);
}

const unread = () => new Error("Where this coin trades couldn’t load.");

async function readLaunch(coinType: string, launchId: string, summary: CoinSummary, coin: Section<CoinSummary>, market: MarketDataDependencies): Promise<TradeMarket> {
  const curve = answerSection(await readV1("market", `/v1/pools/blast_curve/${launchId}`, (body) => parseCurveBody(body, launchId), market));
  const launch = sectionData(curve)?.launch;
  if (launch?.coinType !== coinType) throw unread();
  // Either read can be the first to know of a graduation.
  const venuePool = launch.migration?.poolKey ?? (summary.currentPool.startsWith(CURVE_POOL) ? null : summary.currentPool);
  const onCurve = launch.lifecycle !== "migrated" && venuePool === null;
  return {
    kind: "launch",
    onCurve,
    page: {
      launchId,
      curve,
      coin,
      // The launch object is read from the node by the trade form, before it signs.
      fresh: { status: "unavailable", reason: "not read" },
      confirmed: true,
      source: onCurve
        ? { kind: "curve", poolKey: `${CURVE_POOL}${launchId}` }
        : { kind: "venue", venue: witnessVenue(launch.launch.migrationWitness) ?? "venue", poolKey: venuePool },
    },
  };
}

async function readSale(coinType: string, signal: AbortSignal): Promise<TradeMarket> {
  const sale = await fetchCoinMarket(coinType, signal).catch((error: unknown) => {
    if (error instanceof WorkspaceDataUnavailable) return null;
    throw error;
  });
  if (!sale) return { kind: "untracked" };
  // Home's read knows launches too. One that blast-infra does not name yet has just been made.
  if (sale.presale_id === null) throw unread();
  const { type: quoteType, symbol, decimals } = sale.quote;
  return { kind: "pool", presaleId: sale.presale_id, poolKey: chartedPoolKey(sale.pool), decimals: sale.decimals, quote: { coinType: quoteType, symbol, decimals } };
}
