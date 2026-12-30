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
const START = new Date(NOW).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const page = (timestampMs: number, checkpoint: number, buys: number): FlowPage => ({
  checkpoint, timestampMs, candles: [{ bucketStart: NOW - 1_500 * 60 * SECOND, buys: 1, sells: 0, close: "1", volumeUsd: "1" }, { bucketStart: NOW - 120 * SECOND, buys, sells: 1, close: "1", volumeUsd: "9" }],
});

const FINGERPRINT = "a".repeat(64);
/** An answer as the engine gives it. `lagMs` over its bound makes it one that says nothing about now. */
const answer = (interval: string, timestampMs: number, checkpoint: number, buys: number, lagMs = 100) => Response.json({
  interval, migration: null,
  provenance: { network: "mainnet", deployment_fingerprint: FINGERPRINT, checkpoint, timestamp_ms: timestampMs, observed_ms: timestampMs + lagMs, lag_ms: lagMs },
  candles: [[NOW - 1_500 * 60 * SECOND, 1, 0], [NOW - (interval === "1m" ? 120 : 300) * SECOND, buys, 1]].map(([bucket_start, bought, sold]) => ({
    bucket_start, interval, open: "1", high: "1", low: "1", close: "1", volume_quote: "1", volume_meme: "1", volume_usd: "1", buys: bought, sells: sold, trades: bought! + sold!,
  })),
});

type Listener = Parameters<InstanceType<typeof MarketStreamHub>["observe"]>[1];

async function flow(t: import("node:test").TestContext, reply: (interval: string) => Response) {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: NOW });
  const socket = installLiveSocket();
  let stream!: Listener;
  t.mock.method(MarketStreamHub.prototype, "observe", (_: string, listener: Listener) => { stream = listener; return () => {}; });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const interval of ["1m", "5m"]) client.setQueryData(["coin-flow", coinKey(COIN), interval], page(NOW, 10, 2));
  // The library was loaded before the page, so it does not poll: every read here is the block's own.
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const interval = /interval=(\w+)/.exec(String(input instanceof Request ? input.url : input))![1]!;
    asked.push(interval);
    return reply(interval);
  });
  function Probe() {
    const model = useCoinFlow({ coinType: COIN, pools: null, returns: {}, read: null, pressure: null, stats: null });
    return <output>{(["5m", "1h", "24h"] as const).map((window) => {
      const { trades, move, upTo } = model[window];
      return `${trades ? `${trades.buys}/${trades.sells}` : trades === null ? "—" : "?"}${upTo ? ` to ${upTo}` : ""}${window === "5m" ? ` ${move}` : ""}`;
    }).join(" · ")}</output>;
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); socket.restore(); });
  await act(async () => root.render(withQueryClient(client, <Probe />)));
  return {
    asked, shown: () => container.textContent,
    wait: async (seconds: number) => { for (let i = 0; i < seconds; i += 5) await act(async () => { t.mock.timers.tick(5 * SECOND); await new Promise(setImmediate); }); },
    live: (from: number | null) => act(async () => stream.live(from !== null, new Map(), false, from)),
    trade: (checkpoint: number, side = "buy") => act(async () => {
      stream.trade({ poolKey: "cetus:0x1", checkpoint, summary: null, trade: { cursor: `${checkpoint}:0:0:0`, timestampMs: Date.now(), side, kind: "trade", volumeUsd: "1" } } as unknown as MarketTrade);
      t.mock.timers.tick(20);
    }),
  };
}

test("a dropped stream ends every window where it was counted, and one read after it is back brings them to now", async (t) => {
  const at = { checkpoint: 30, buys: 7 };
  const { asked, shown, wait, live, trade } = await flow(t, (interval) => answer(interval, Date.now(), at.checkpoint, at.buys));
  await live(10);
  assert.equal(shown(), "2/1 0 · 2/1 · 2/1");
  await trade(11);
  assert.match(shown()!, /^3\/1 null · 3\/1/, "a trade is counted as it lands, and no price is known from after it");
  await wait(60);
  assert.match(shown()!, /^3\/1 /, "a quiet minute on a live stream is known to be quiet");

  await live(null);
  assert.equal(shown(), `2/1 to ${START} null · 2/1 to ${START} · 2/1`, "none of the trades since the page, as another may be missing");
  await wait(100);
  assert.equal(shown(), `— null · 2/1 to ${START} · 2/1 to ${START}`, "half of five minutes ago is no last five minutes");
  assert.deepEqual(asked, [], "nothing asks while the stream is away");
  await live(25);
  await trade(31, "sell");
  assert.ok(shown()!.startsWith(`— null · 2/1 to ${START}`), "back, and what it missed is still not known");
  await wait(35);
  assert.deepEqual([...asked].sort(), ["1m", "5m"], "one read of each page");
  assert.equal(shown(), "7/2 null · 7/2 · 7/2", "with the sell that landed after the read's checkpoint");
  await wait(60);
  assert.equal(asked.length, 2);
});

test("a gap is asked about once, whatever the answer", async (t) => {
  // Reviewed at de9c0d352: an answer with nothing in it was asked for again every 5 to 10 seconds.
  const replies: Readonly<Record<string, (interval: string) => Response>> = {
    "a lagging engine": (interval) => answer(interval, Date.now(), 40, 9, 90_000),
    "an answer from before the gap": (interval) => answer(interval, Date.now(), 9, 9),
    "no answer": () => Response.json({ error: { code: "not_ready", message: "starting" } }, { status: 503 }),
    "a page that the gap is newer than": (interval) => answer(interval, NOW, 12, 9),
  };
  for (const [name, reply] of Object.entries(replies)) await t.test(name, async (one) => {
    const { asked, shown, wait, live } = await flow(one, reply);
    await live(10);
    await live(null);
    await live(25);
    await wait(40);
    assert.deepEqual([...asked].sort(), ["1m", "5m"]);
    await wait(130);
    assert.equal(asked.length, 2, "then the poll's own time");
    if (name !== "a page that the gap is newer than") assert.ok(shown()!.includes(`· 2/1 to ${START} ·`), "the page held still says when it ends");
    await live(null);
    await live(26);
    await wait(40);
    assert.equal(asked.length, 4, "another gap is another question");
  });
});
