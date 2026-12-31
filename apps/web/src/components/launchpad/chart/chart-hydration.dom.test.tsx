import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { installNoopCanvas, installTestDom } from "#web/test/fixtures/social/test-dom.ts";
import type { DrawnSeries } from "./chart-geometry.ts";

// The site's own lazy loader. Outside a Next build this name is the Pages Router's, which hydrates another way.
registerHooks({ resolve: (specifier, context, next) => next(specifier === "next/dynamic" ? "next/dist/shared/lib/app-dynamic.js" : specifier, context) });
const { renderToString } = await import("react-dom/server");
const { KLineCoinChart } = await import("./ChartView.tsx");
const { loadCoinRenderer, loadedCoinRenderer } = await import("#web/components/charts/kline/coin-renderer.ts");

const sources: DrawnSeries[] = [{ source: "venue", page: { poolKey: "cetus:0x1", venue: "cetus", source: "venue", interval: "1h", migration: null,
  candles: [{ bucketStart: 1_790_341_200_000, open: "1", high: "1", low: "1", close: "1", volumeQuote: 1n, volumeMeme: 1n, volumeUsd: null, buys: 1, sells: 0, trades: 1 }] } }];

test("a page takes over the server's pending plot when the chart's code came first", async (t) => {
  const client = createTestQueryClient();
  const plot = withQueryClient(client, <KLineCoinChart sources={sources} interval="1h" memeDecimals={9} quoteDecimals={9} quoteUsd="1" quoteSymbol="SUI" latestAvailable label="Price" traders />);
  // Before there is a window, as on the server.
  const sent = renderToString(plot);
  installNoopCanvas(installTestDom());
  const { act } = await import("react");
  const { hydrateRoot } = await import("react-dom/client");
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = sent;
  assert.ok(container.querySelector('[data-timing-state="pending"]'));
  await loadCoinRenderer();
  assert.ok(loadedCoinRenderer());
  const errors: string[] = [];
  let root: ReturnType<typeof hydrateRoot> | undefined;
  t.after(async () => { await act(async () => root?.unmount()); client.clear(); container.remove(); });
  await act(async () => { root = hydrateRoot(container, plot, { onRecoverableError: (error) => errors.push(String(error)) }); });
  // What the site gets for every plot the server leaves to the browser. Next keeps it to itself.
  assert.deepEqual(errors.filter((error) => !error.includes("Bail out to client-side rendering")), []);
  assert.ok(container.querySelector("[data-kline-plot]"));
});
