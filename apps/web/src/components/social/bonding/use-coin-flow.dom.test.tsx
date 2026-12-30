import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { withQueryClient } from "#web/lib/query/test-client.ts";
import { installLiveSocket } from "../../../../test/fixtures/lib/live-socket.testing.ts";
import type { MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";
import type { FlowPage } from "./coin-flow.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { coinKey, MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
const { useCoinFlow } = await import("./use-coin-flow.ts");

const COIN = `0x${"a".repeat(64)}::moon::MOON`;
const NOW = Date.UTC(2026, 11, 30, 12);
const SECOND = 1_000;
const page = (timestampMs: number, checkpoint: number, buys: number): FlowPage => ({
  checkpoint, timestampMs, candles: [{ bucketStart: NOW - 1_500 * 60 * SECOND, buys: 1, sells: 0, close: "1", volumeUsd: "1" }, { bucketStart: NOW - 120 * SECOND, buys, sells: 1, close: "1", volumeUsd: "9" }],
});

// Restores what the coin page used to check of its buying bar: a reconnect never counts what it missed as nothing.
test("a dropped stream turns the short windows into dashes, and one read after it is back counts them again", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: NOW });
  const socket = installLiveSocket();
  let stream: Parameters<InstanceType<typeof MarketStreamHub>["observe"]>[1] | undefined;
  t.mock.method(MarketStreamHub.prototype, "observe", (_: string, listener: typeof stream) => { stream = listener; return () => {}; });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const key = (interval: string) => ["coin-flow", coinKey(COIN), interval];
  const seed = (read: FlowPage) => { client.setQueryData(key("1m"), read); client.setQueryData(key("5m"), read); };
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL) => { asked.push(String(input instanceof Request ? input.url : input)); return new Promise<Response>(() => {}); });
  seed(page(NOW, 10, 2));
  function Probe() {
    const model = useCoinFlow({ coinType: COIN, whole: true, returns: {}, read: null, pressure: null, stats: null });
    return <output>{(["5m", "1h", "24h"] as const).map((window) => { const { trades, move } = model[window]; return `${trades === undefined ? "?" : trades === null ? "—" : `${trades.buys}/${trades.sells}`}${window === "5m" ? ` ${move}` : ""}`; }).join(" · ")}</output>;
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); socket.restore(); });
  await act(async () => root.render(withQueryClient(client, <Probe />)));
  const shown = () => container.textContent;
  const wait = (seconds: number) => act(async () => { for (let i = 0; i < seconds; i += 5) t.mock.timers.tick(5 * SECOND); });
  const trade = (checkpoint: number) => act(async () => {
    stream!.trade({ poolKey: "cetus:0x1", checkpoint, summary: null, trade: { cursor: `${checkpoint}:0:0:0`, timestampMs: Date.now(), side: "buy", kind: "trade" } } as unknown as MarketTrade);
    t.mock.timers.tick(20);
  });
  await act(async () => stream!.live(true, new Map(), false));
  assert.equal(shown(), "2/1 0 · 2/1 · 2/1");
  await trade(11);
  assert.match(shown()!, /^3\/1 /, "a trade is counted as it lands");
  await wait(60);
  assert.match(shown()!, /^3\/1 0 /, "a quiet minute on a live stream is known to be quiet");

  await act(async () => stream!.live(false, new Map(), false));
  await wait(20);
  assert.match(shown()!, /^3\/1 /, "a short drop is no gap worth a dash");
  await wait(40);
  assert.equal(shown(), "— null · 3/1 · 3/1", "a minute unheard is too much of five, and little of an hour");
  assert.deepEqual(asked, [], "nothing asks while the stream is away");
  await act(async () => stream!.live(true, new Map(), false));
  assert.match(shown()!, /^— null /, "back, and what it missed is still not known");
  await wait(10);
  assert.equal(asked.length, 1);
  assert.match(asked[0]!, /candles\?.*interval=1m/, "one read, of the page the short windows need");
  await act(async () => { client.setQueryData(key("1m"), page(Date.now(), 30, 7)); t.mock.timers.tick(20); });
  assert.match(shown()!, /^7\/1 0 /, "and the count stands again");
  await wait(60);
  assert.equal(asked.length, 1);
});
