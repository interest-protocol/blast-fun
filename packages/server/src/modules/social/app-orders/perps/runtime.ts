import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { createAftermathChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";
import { sharedSocialRouteKit, socialMainnetClient } from "@blast/server/modules/social/route-kit/shared-runtime.ts";

import { createAftermathApi } from "./aftermath/api.ts";
import { countOpenPositions } from "./aftermath/open-positions.ts";
import { createPerpsBookRoutes, type PerpsBookRoutes } from "./book-routes.ts";
import { createPerpsMarketRoutes, type PerpsMarketRoutes } from "./market-routes.ts";
import { createPerpsMarkets } from "./markets.ts";
import { createParchmentApi } from "./parchment/api.ts";
import { createMarketFacts } from "./parchment/market-facts.ts";
import { atMost, createPerpsPlaces, withinBudget, type VenueGates } from "./venue-limits.ts";

/** How often the app reads an open market, and the list. */
const READ_MS = { coin: 1_000, list: 5_000 } as const;
const SUI_MS = 4_000;
/** The app shows markets and trades none of them. */
const NO_TRADES = { aftermathOpen: false, parchmentOpen: false, maxLeverage: null } as const;

/**
 * For each process. Aftermath takes 1,000 requests in 10 seconds from all of ours together. The API runs as four processes, and as
 * eight for a moment while a release replaces them, so these reads stay under it even then. Our other quotes from Aftermath come on top.
 */
const BUDGETS = { aftermath: { most: 100, windowMs: 10_000 }, parchment: { most: 240, windowMs: 10_000 } } as const;

/** At the same time, for each venue and each process. */
const gates = (venue: string): VenueGates => ({ now: atMost(12, { venue, kind: "now" }), history: atMost(16, { venue, kind: "history" }) });

const suiClient = () => socialMainnetClient("social.app-perps-fullnode");

/** One reading of both venues for everybody on this process. Nothing is read before the first person looks. */
function reads() {
  return processSingleton("social.app-perps-reads", () => {
    const api = createAftermathApi(withinBudget(boundedFetch(4_000), { venue: "aftermath", ...BUDGETS.aftermath }), gates("aftermath"));
    const parchment = createParchmentApi({ fetch: withinBudget(globalThis.fetch, { venue: "parchment", ...BUDGETS.parchment }), gates: gates("parchment") });
    const chain = createAftermathChain(suiClient);
    const unreadable = (symbol: string, error: unknown) => observeMetric("app_perps.market_unreadable", { symbol, cause: errorLabel(error) });
    const shared = publicReadCache("social");
    const markets = createPerpsMarkets({
      state: { markets: () => chain.markets(AbortSignal.timeout(SUI_MS), unreadable) }, api, openPositions: (marketId) => countOpenPositions(suiClient(), marketId),
      parchment: { candles: parchment.candles, markets: createMarketFacts(parchment, Date.now) },
      settings: () => NO_TRADES, shared,
    });
    return { markets, venue: { api, has: markets.has, shared } };
  });
}
const places = () => processSingleton("social.app-perps-places", createPerpsPlaces);
const open = () => (runtimeConfig().appPerpsReads ? reads() : null);

export function appPerpsMarketRoutes(): PerpsMarketRoutes {
  return processSingleton("social.app-perps-markets", () => createPerpsMarketRoutes({ kit: sharedSocialRouteKit(), markets: () => open()?.markets ?? null, readMs: () => READ_MS, places: places() }));
}
export function appPerpsBookRoutes(): PerpsBookRoutes {
  return processSingleton("social.app-perps-books", () => createPerpsBookRoutes({ kit: sharedSocialRouteKit(), venue: () => open()?.venue ?? null, places: places() }));
}
