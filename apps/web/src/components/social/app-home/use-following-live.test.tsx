import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { tabMarketStream } = await import("../../launchpad/market-stream-hub.ts");
const { usePoolStats } = await import("./use-following-live.ts");

test("a figure that arrives just before another coin comes into view is drawn", async (t) => {
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: window.WebSocket });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let stats!: (frame: unknown) => void;
  t.mock.method(tabMarketStream()!, "subscribe", (options: { listener: { stats: typeof stats } }) => {
    stats = options.listener.stats;
    return { stop() {} };
  });
  let shown!: ReturnType<typeof usePoolStats>;
  function List({ pools }: Readonly<{ pools: readonly string[] }>) {
    shown = usePoolStats(pools);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<List pools={["cetus:a"]} />));
  await act(async () => stats({ type: "coin_stats", coin: "0x1::a::A", pool_key: "cetus:a", poolKey: "cetus:a", checkpoint: 5, timestamp_ms: 1, market: { market_cap_usd: "149000" } }));
  await act(async () => root.render(<List pools={["cetus:a", "cetus:b"]} />));
  await act(async () => t.mock.timers.tick(250));
  const caps = [...shown.stats.values()].map((stat) => stat.marketCapUsd);
  await act(async () => root.unmount());
  assert.deepEqual(caps, ["149000"]);
});
