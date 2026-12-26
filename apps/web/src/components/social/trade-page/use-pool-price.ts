import { useEffect } from "react";

import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { atCheckpoint, browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { chartTailRequest, readChartPool } from "#web/components/launchpad/chart/chart-client.ts";
import { DEFAULT_CHART_CONTROLS } from "#web/components/launchpad/chart/chart-model.ts";
import { ChartStream } from "#web/components/launchpad/chart/chart-stream.ts";
import { useLiveScreen } from "#web/components/launchpad/coin/LiveScreen.tsx";

/**
 * Keeps a pool's price coming where no chart is drawn: the page's market cap is the chart's own last price, and a chart
 * brings it only while it is on screen. `useChartPriceRead` reads it. Never beside a chart of the same pool.
 */
export function useChartlessPrice(poolKey: string | null, coin: string, expected: ExpectedDeployment | null): void {
  const live = useLiveScreen();
  useEffect(() => {
    if (poolKey === null) return;
    const market = browserMarketDependencies(expected);
    const stream = new ChartStream({
      pools: [poolKey], coin, expected, migration: () => null, livePolls: !live,
      request: () => chartTailRequest(DEFAULT_CHART_CONTROLS, Date.now()),
      load: (pool, checkpoint) => readChartPool(pool, DEFAULT_CHART_CONTROLS, atCheckpoint(market, checkpoint), Date.now()),
      onSection: () => undefined,
    });
    stream.start();
    return () => stream.stop();
  }, [poolKey, coin, expected, live]);
}
