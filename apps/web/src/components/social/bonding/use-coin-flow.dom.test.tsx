import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { environmentManager, QueryClient } = await import("@tanstack/react-query");
const { withQueryClient } = await import("#web/lib/query/test-client.ts");
const { flowPolling, useCoinFlow } = await import("./use-coin-flow.ts");

// The query library looks for a browser as it loads, before the page above, and does not poll without one.
environmentManager.setIsServer(() => false);

const COIN = `0x${"a".repeat(64)}::moon::MOON`;
const NOW = Date.UTC(2026, 11, 30, 12);
const SECOND = 1_000;
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

type Reply = Readonly<{ at?: number; checkpoint: number; buys: number; sells?: number; empty?: boolean; lagMs?: number }>;
/** An answer as the engine gives it. `lagMs` over its bound makes it one that says nothing about now. */
const answer = (interval: string, { at = Date.now(), checkpoint, buys, sells = 1, empty, lagMs = 100 }: Reply) => Response.json({
  interval, migration: null,
  provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint, timestamp_ms: at, observed_ms: at + lagMs, lag_ms: lagMs },
  candles: empty ? [] : [[NOW - 1_500 * 60 * SECOND, 1, 0], [Math.floor(at / 300_000) * 300_000, buys, sells]].map(([bucket_start, bought, sold]) => ({
    bucket_start, interval, open: "1", high: "1", low: "1", close: "1", volume_quote: "1", volume_meme: "1", volume_usd: "1", buys: bought, sells: sold, trades: bought! + sold!,
  })),
});

const message = (asOfMs: number, checkpoint: number): LiveCoinStats => {
  const all = { buys: 40, sells: 30, trades: 70, volumeUsd: "9", boughtUsd: "5", soldUsd: "4", buyers: 1, sellers: 1, changeBps: 5 };
  return { checkpoint, asOfMs, lifecycle: "live", windows: { "5m": all, "1h": all, "6h": all, "24h": all } } as LiveCoinStats;
};

async function flow(t: TestContext, reply: (interval: string) => Response, coinType: string | null = COIN) {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: NOW });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const interval = /interval=(\w+)/.exec(String(input instanceof Request ? input.url : input))![1]!;
    asked.push(interval);
    return reply(interval);
  });
  function Probe({ stats }: Readonly<{ stats: LiveCoinStats | null }>) {
    const model = useCoinFlow({ coinType, stats, listed: null });
    return <output>{(["5m", "1h", "24h"] as const).map((window) => {
      const { trades, dollars, upTo } = model[window];
      return `${trades ? `${trades.buys}/${trades.sells}` : trades === null ? "—" : "?"}${dollars ? ` ${dollars.boughtText}` : ""}${upTo ? ` to ${upTo}` : ""}`;
    }).join(" · ")}</output>;
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const show = (stats: LiveCoinStats | null = null) => act(async () => root.render(withQueryClient(client, <Probe stats={stats} />)));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  await show();
  const settle = async () => {
    for (let turn = 0; turn < 5; turn++) {
      t.mock.timers.tick(0);
      await new Promise(setImmediate);
    }
  };
  await act(settle);
  return {
    show, shown: () => container.textContent,
    /** How many reads of the one-minute page and of the five-minute page there were since the last call. */
    reads: () => { const all = asked.splice(0); return [all.filter((one) => one === "1m").length, all.filter((one) => one === "5m").length]; },
    wait: async (seconds: number) => { for (let i = 0; i < seconds; i++) await act(async () => { t.mock.timers.tick(SECOND); await settle(); }); },
  };
}

test("each window shows the last answer, read again every half minute for the short ones", async (t) => {
  const at = { checkpoint: 10, buys: 2 };
  const { reads, shown, wait } = await flow(t, (interval) => answer(interval, at));
  assert.equal(shown(), "2/1 · 2/1 · 2/1");
  assert.deepEqual(reads(), [1, 1]);
  // Reviewed at a815ad703: after a gap the trades it missed stayed out for up to 150 seconds.
  Object.assign(at, { checkpoint: 11, buys: 3 });
  await wait(40);
  assert.equal(shown(), "3/1 · 3/1 · 2/1");
  reads();
  await wait(300);
  const [short, long] = reads();
  assert.ok(short! >= 7 && short! <= 10, `${short} short reads in five minutes`);
  assert.ok(long === 1 || long === 2, `${long} long reads`);
});

test("a stream message stands while it is newest, and puts the reads off", async (t) => {
  const { reads, show, shown, wait } = await flow(t, (interval) => answer(interval, { checkpoint: Math.floor((Date.now() - NOW) / SECOND), buys: 2 }));
  reads();
  for (let second = 10; second <= 120; second += 10) {
    await show(message(Date.now(), second));
    await wait(10);
  }
  assert.deepEqual(reads(), [0, 0]);
  assert.equal(shown(), "40/30 $5 · 40/30 $5 · 40/30 $5");
  await wait(40);
  assert.deepEqual(reads()[0], 1, "quiet for half a minute, so the page is read");
  assert.equal(shown(), "2/1 · 2/1 · 40/30 $5", "and stands alone, without the message's dollars");
});

test("while nothing newer answers, the last answer says its time and then goes", async (t) => {
  const fails: Readonly<Record<string, (interval: string) => Response>> = {
    "a lagging engine": (interval) => answer(interval, { checkpoint: 40, buys: 9, lagMs: 180_000 }),
    "an older answer": (interval) => answer(interval, { checkpoint: 9, buys: 9 }),
    "an empty answer of the same checkpoint": (interval) => answer(interval, { checkpoint: 10, buys: 9, empty: true }),
    "an empty answer": (interval) => answer(interval, { checkpoint: 50, buys: 9, empty: true }),
    "no answer": () => Response.json({ error: { code: "not_ready", message: "starting" } }, { status: 503 }),
  };
  for (const [name, fail] of Object.entries(fails)) await t.test(name, async (one) => {
    let away = false;
    const { reads, shown, wait } = await flow(one, (interval) => away ? fail(interval) : answer(interval, { checkpoint: 10, buys: 2 }));
    away = true;
    reads();
    await wait(70);
    assert.equal(shown(), `2/1 to ${clock(NOW)} · 2/1 to ${clock(NOW)} · 2/1`);
    await wait(90);
    assert.equal(shown(), `— · 2/1 to ${clock(NOW)} · 2/1`);
    const [short] = reads();
    assert.ok(short! >= 2 && short! <= 6, `${short} tries, never a loop`);
  });
});

test("a coin without a pool has a dash in every window, and reads nothing", async (t) => {
  // Reviewed at a815ad703: its five-minute figure was read for ever.
  const { reads, shown } = await flow(t, () => { throw new Error("nothing to read"); }, null);
  assert.equal(shown(), "— · — · —");
  assert.deepEqual(reads(), [0, 0]);
});

test("a message puts the next read off, and tabs that heard the same one ask apart", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW + 40 * SECOND });
  const due = (heardMs: number, answeredMs: number) => {
    const { refetchInterval } = flowPolling(30_000, heardMs);
    return refetchInterval({ state: { status: "success", dataUpdatedAt: answeredMs, errorUpdatedAt: 0, dataUpdateCount: 5, errorUpdateCount: 0, error: null } } as Parameters<typeof refetchInterval>[0]) as number;
  };
  assert.equal(due(0, NOW), SECOND, "overdue: at once, and never sooner than a second");
  assert.ok(due(NOW + 39 * SECOND, NOW) >= 29 * SECOND);
  assert.ok(due(NOW + 3_600 * SECOND, NOW) <= 36 * SECOND, "a clock ahead of this one puts it off no longer");
  const tabs = new Set(Array.from({ length: 100 }, (_, tab) => due(NOW + 39 * SECOND, NOW + tab * 10)));
  assert.ok(tabs.size > 90);
});
