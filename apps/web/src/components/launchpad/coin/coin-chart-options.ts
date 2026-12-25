import { curvePrice, formatPrice } from "@interest-protocol/blast-sdk/launchpad";

import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { MIGRATOR_POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";

import type { VenuePoolKey } from "../activity/activity-live.ts";
import type { ChartSource } from "../chart/chart-client.ts";
import { DEFAULT_CHART_CONTROLS, type ChartControls } from "../chart/chart-model.ts";
import { coinIdentity, describeReason, pageLifecycle, sectionData, venueRoute } from "./coin-view.ts";

/**
 * Market data as the browser reaches it: through this app's
 * `/api/launchpad/market` routes, for the deployment the page serves. It
 * never names blast-infra's origin: the browser does not talk to blast-infra.
 */
export type BrowserMarket = Readonly<{ expected: ExpectedDeployment | null }>;

/** What the chart takes from a coin page. The Trade page reads the same parts itself, in the browser. */
export type ChartPage = Pick<CoinPage, "launchId" | "curve" | "coin" | "fresh" | "confirmed" | "source">;

/** Where the browser reads the coin's chart, or why it cannot. */
function chartSource(page: ChartPage, market: BrowserMarket | null): (ChartSource & { coinType: string }) | string {
  if (!market) return "this app's live data connection is not configured";
  if (!page.confirmed) return "neither live data nor the node confirms this launch";
  const identity = coinIdentity(page);
  if (!identity.coinType) return describeReason("coin type unknown");
  const curve = sectionData(page.curve);
  const virtualQuote = curve?.launch.economics.inputs.virtualQuote;
  const opening = curve?.economics && virtualQuote != null
    ? curvePrice({ virtualQuote, realQuoteReserve: 0n, memeReserve: curve.economics.curveMeme })
    : null;
  const curvePoolKey = `blast_curve:${page.launchId}`;
  // The committed migration, as the curve's summary records it: the marker and the venue pool it opened.
  const route = venueRoute(page);
  const migration = route?.migration ?? null;
  const venuePoolKey = route?.poolKey ?? null;
  return {
    coinType: identity.coinType,
    expected: market.expected,
    curvePoolKey,
    venuePoolKey,
    migration: migration && { cursor: migration.cursor, timestampMs: migration.timestampMs, curvePoolKey, venuePoolKey: migration.poolKey },
    symbol: identity.symbol,
    quoteSymbol: identity.quoteSymbol,
    quoteType: identity.quoteType,
    launchAt: curve?.launch.createdAtMs,
    opening: curve && opening ? { timestampMs: curve.launch.createdAtMs, price: formatPrice(opening) } : undefined,
    memeDecimals: identity.memeDecimals,
    quoteDecimals: identity.quoteDecimals,
  };
}

/**
 * The chart slot: each source pool's own candles, which the browser reads
 * through this app's market routes, around the committed migration. Without
 * blast-infra, a confirmed launch or a known coin type, it is Unavailable.
 */
export function coinChartOptions(page: ChartPage, market: BrowserMarket | null, controls: ChartControls) {
  const source = chartSource(page, market);
  if (typeof source === "string") return source;
  const { coinType, ...chart } = source;
  const graduated = pageLifecycle(page) === "migrated" || page.source.kind === "venue" || chart.migration !== null;
  const livePreset = graduated
    ? chart.venuePoolKey !== null && MIGRATOR_POOL_KEY.test(chart.venuePoolKey)
    : page.source.kind === "curve";
  const initialControls: ChartControls = controls.range === "live" && !livePreset
    ? graduated ? { interval: "15m", range: "24h" } : DEFAULT_CHART_CONTROLS
    : controls;
  return { coinType, source: chart, livePreset, initialControls };
}

/** A venue pool's key, or null for a pool blast-infra keeps no price history of. */
export function chartedPoolKey(pool: Readonly<{ venue: string; id: string }> | null | undefined): VenuePoolKey | null {
  if (!pool) return null;
  const key = `${pool.venue}:${pool.id}`;
  return MIGRATOR_POOL_KEY.test(key) ? key as VenuePoolKey : null;
}
