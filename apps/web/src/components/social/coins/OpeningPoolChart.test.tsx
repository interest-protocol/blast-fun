import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { trackedPoolCoins, type ListedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import type { ChartPoolRead } from "#web/components/launchpad/chart/chart-client.ts";

import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import { installNoopCanvas, installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
installNoopCanvas(dom);
const { document } = dom;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { coinPageQuery } = await import("#web/components/social/coin-home/home-client.ts");
const { chartPriceRead } = await import("#web/components/launchpad/chart/chart-live-price.ts");
const { DEFAULT_CHART_CONTROLS } = await import("#web/components/launchpad/chart/chart-model.ts");
const { priceQuery } = await import("#web/components/social/prices/price-client.ts");
const { EARLY_CANDLES_MS, earlyCandlesKey, poolCandlesKey, readPoolCandles } = await import("./pool-candles.ts");
const { OpeningPoolChart } = await import("./OpeningPoolChart.tsx");

const CANDLES = JSON.parse(readFileSync(
  new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-candles-cetus.json", import.meta.url), "utf8",
)) as { provenance: { timestamp_ms: number }; migration: { venue_pool_key: ListedPoolCoin["poolKey"] }; candles: { close: string }[] };
const NOW = CANDLES.provenance.timestamp_ms + 400;
const coin = { ...trackedPoolCoins()[0]!, poolKey: CANDLES.migration.venue_pool_key };

for (const [name, key, ageMs, drawn] of [
  ["the press's own read", poolCandlesKey, 400, true],
  ["the edge's old candles", earlyCandlesKey, 240_000, true],
  ["candles over five minutes old", earlyCandlesKey, EARLY_CANDLES_MS + 1, false],
] as const) test(`the frame of a pressed coin ${drawn ? "draws" : "does not draw"} ${name}, with no price and no read of its own`, async (t) => {
  t.mock.method(Date, "now", () => NOW);
  const step = 15 * 60_000;
  const end = Math.floor(NOW / step) * step;
  const answer = { ...CANDLES, migration: null, interval: "15m", provenance: { ...CANDLES.provenance, timestamp_ms: NOW - ageMs, observed_ms: NOW - ageMs + 400, lag_ms: 400 },
    candles: Array.from({ length: 12 }, (_, index) => ({ ...CANDLES.candles[0], open: CANDLES.candles[0]!.close, bucket_start: end - (11 - index) * step, interval: "15m" })) };
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json(answer));
  const read: ChartPoolRead = await readPoolCandles(coin.poolKey, DEFAULT_CHART_CONTROLS, new AbortController().signal, null);
  const client = createTestQueryClient({ queries: { gcTime: 60_000, staleTime: 60_000 } });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); });
  client.setQueryData(priceQuery({ kind: "coin", id: quotePriceType(coin.quote.coinType), window: "1h" }).queryKey, { price_usd: "2", price_as_of_ms: NOW } as never);
  const asked = fetch.mock.callCount();
  await act(async () => root.render(withQueryClient(client, <OpeningPoolChart coin={coin} waiting={<p>waiting</p>} />)));
  assert.equal(host.textContent, "waiting");
  await act(async () => { client.setQueryData(key(coin.poolKey, DEFAULT_CHART_CONTROLS), read); });
  assert.equal(host.textContent, "waiting", "its market cap is not known yet");
  await act(async () => { client.setQueryData(coinPageQuery({ coinType: coin.coinType }).queryKey, { coins: [{ ...fixtureMarket(), coin_type: coin.coinType, live_inputs: { circulating_supply: "1000000000000000000" } }] } as never); });
  if (drawn) await waitFor(() => host.querySelector("[data-kline-plot]"), "the candles", 3_000);
  else assert.equal(host.textContent, "waiting");
  assert.equal(chartPriceRead(coin.poolKey), null);
  assert.deepEqual(fetch.mock.calls.slice(asked).map((call) => String((call.arguments as unknown[])[0])), []);
});
