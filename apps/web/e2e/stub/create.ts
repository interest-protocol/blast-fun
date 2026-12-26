import { encodeCreateContext } from "@blast/core/modules/social/create/context.ts";
import { createQuotes } from "@blast/core/modules/social/contracts/create.ts";
import type { Route } from "./route.ts";

/** What the Create page is served with. A signed-out creator keeps the draft in the browser, so nothing here saves one, and nothing publishes. */
const context = encodeCreateContext({
  fees: { raise_bps: 250, token_bps: 100, lp_fee_meme_bps: 1_000, lp_fee_quote_bps: 1_000, source: "chain" },
  publish: { available: false, reasons: ["creation_policy"] },
  quotes: createQuotes().map((quote) => quote.quote_type),
  suiPrice: { usd_price: "3.2", as_of_ms: Date.now() },
  cetusTiers: null,
  bluefinOptions: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
  presaleFeeMist: "10000000000",
});

export const createRoutes: Route[] = [
  { method: "GET", path: "/api/social/create-context", handle: () => new Response(context, { headers: { "cache-control": "private, no-store", "content-type": "application/json" } }) },
];
