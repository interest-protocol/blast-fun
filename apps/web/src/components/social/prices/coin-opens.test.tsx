import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { ChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import type { CoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import type { DayMove } from "./day-move.ts";

installTestDom();
const { act } = await import("react");
const { environmentManager, timeoutManager } = await import("@tanstack/react-query");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { CurrencyContext } = await import("#web/components/blast-ui/blocks/coin/price-currency.ts");
const { OPENS_SERVE_MS } = await import("./day-open.ts");
const { coinOpensQuery, liveUsdPrice, useCoinReturns } = await import("./use-coin-returns.ts");

// The catalog loads the query library before there is a page: without this it runs no timer, as on a server.
environmentManager.setIsServer(() => false);

const COIN = `0x${"a".repeat(64)}::meme::MEME`;
const NOW = 1_790_000_000_000;
const close = (price: string, checkpoint: number, more = {}): ChartPriceRead => ({
  provenance: { source: "blast-infra", network: "mainnet", deployment: null, checkpoint, timestampMs: NOW, observedAt: NOW, lagMs: 0 },
  poolKey: "bluefin:0x1", cursor: null, price, ...more,
});

/** One coin's period tiles on a page where only the clock moves, or the price it is given. `aged`: how long an answer waited in caches. */
async function tiles(t: test.TestContext, reply: (asked: number) => Response | { aged: number; checkpoint?: number; price?: string } | "pending", { stats = null, latest, lastDay, currency = { rate: "1" } }: { latest?: LiveCoinStats; stats?: LiveCoinStats | null; lastDay?: DayMove; currency?: Pick<CoinPriceCurrency, "rate" | "rateAsOf"> } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  // Node's mocked intervals run on after they are cleared from their own callback.
  const intervals = new Map<number, ReturnType<typeof setTimeout>>();
  t.mock.method(timeoutManager, "setInterval", (run: () => void, ms: number) => {
    const id = intervals.size + 1;
    const next = () => { intervals.set(id, setTimeout(() => { next(); run(); }, ms)); };
    next();
    return id;
  });
  t.mock.method(timeoutManager, "clearInterval", (id: number) => clearTimeout(intervals.get(id)));
  const asked: number[] = [];
  t.mock.method(globalThis, "fetch", async () => {
    asked.push(Date.now() - NOW);
    const answer = reply(asked.length);
    if (answer === "pending") return new Promise<Response>(() => {});
    if (answer instanceof Response) return answer;
    const at = Date.now() - answer.aged;
    return Response.json({
      window: "24h", clock_ms: at, as_of: { checkpoint: answer.checkpoint ?? 5, timestamp_ms: at, lag_ms: 0 },
      prices: [{ presale_id: null, coin_type: COIN, tier: "5m", from_ms: 0, points: [], price_usd: answer.price ?? "1", price_as_of_ms: at, price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null,
        opens: { "1h": "0.5", "6h": "0.5", "24h": "0.5", "7d": "0.5", "30d": "0.5" } }],
    });
  });
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  client.setQueryData(["coin-all-time-high", COIN], { price: "1", usd: null, firstUsd: 0.5 / 10 ** 6 });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  });
  const Tiles = ({ read }: { read: ChartPriceRead | null }) => {
    const live = liveUsdPrice({ memeDecimals: 6, quoteDecimals: 6 }, currency, read);
    const { "5m": five, "1h": hour, "6h": sixth, "24h": day, "7d": week, all } = useCoinReturns({ coinType: COIN, decimals: 6, quoteDecimals: 6, day: null, lastDay, stats, latest, live });
    const [one, two] = latest ? [five, hour] : lastDay ? [day, week] : stats ? [hour, sixth] : [week, all];
    return <output>{`${one ?? "—"} ${two ?? "—"}`}</output>;
  };
  let price: ChartPriceRead | null = null;
  const show = (read: ChartPriceRead | null = price) => act(async () => { price = read; root.render(<QueryProvider client={client}><CurrencyContext value={currency as CoinPriceCurrency}><Tiles read={read} /></CurrencyContext></QueryProvider>); });
  await show();
  const settle = () => act(async () => { for (let turn = 0; turn < 3; turn++) await new Promise((resolve) => setImmediate(resolve)); });
  const pass = async (seconds: number, each: () => void = () => {}) => {
    for (let second = 0; second < seconds; second++) {
      await act(async () => { t.mock.timers.tick(1_000); });
      await settle();
      each();
    }
  };
  await settle();
  return { asked, client, show, pass, text: () => container.textContent };
}

// This fails if a quiet coin's period tiles go empty between two reads: opening prices must serve until the next answer, however long either waited in a cache.
for (const aged of [0, 20_000, 44_000]) test(`a quiet coin's period tiles stay while only the clock moves, with answers ${aged / 1_000} s old when they come`, async (t) => {
  const { asked, pass, text } = await tiles(t, () => ({ aged }));
  await pass(600, () => assert.equal(text(), "10000 10000", `after ${(Date.now() - NOW) / 1_000} s`));
  assert.ok(asked.length <= 6, `${asked.length} reads in ten minutes`);
});

test("a busy server's wait holds for the opening prices on a timer, a retry and a return", async (t) => {
  const busy = () => Response.json({ error: { code: "rate_limited" } }, { status: 429, headers: { "retry-after": "60" } });
  const { asked, client, pass } = await tiles(t, (count) => count === 1 ? busy() : { aged: 0 });
  const query = client.getQueryCache().find({ queryKey: coinOpensQuery(COIN).queryKey })!;
  await pass(30);
  await act(async () => { void query.fetch().catch(() => undefined); });
  await pass(29);
  assert.deepEqual(asked, [0]);
  await pass(5);
  assert.deepEqual(asked, [0, 60_000]);
});

// This fails if every return to a tab reads the opening prices again although those it has still serve.
test("a return reads the opening prices again only once their minute is over", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { refetchOnWindowFocus } = coinOpensQuery(COIN);
  const query = { state: { dataUpdatedAt: NOW, errorUpdatedAt: 0 } } as Parameters<Extract<typeof refetchOnWindowFocus, (...args: never[]) => unknown>>[0];
  assert.ok(typeof refetchOnWindowFocus === "function");
  t.mock.timers.setTime(NOW + OPENS_SERVE_MS - 1);
  assert.equal(refetchOnWindowFocus(query), false);
  t.mock.timers.setTime(NOW + OPENS_SERVE_MS);
  assert.equal(refetchOnWindowFocus(query), true);
});

// This fails if a stream frame ends before the older read behind it: with no trade at all, the tile would go back to the move from before the frame.
test("a stream frame leads the read from before it for as long as that read serves", async (t) => {
  const move = { changeBps: 30_000 };
  const { pass, text } = await tiles(t, () => ({ aged: 0 }), { stats: { checkpoint: 6, asOfMs: NOW, price: "2", poolKey: "bluefin:0x1", windows: { "5m": move, "1h": move, "6h": move } } as unknown as LiveCoinStats });
  await pass(230, () => assert.equal(text(), "30000 30000", `after ${(Date.now() - NOW) / 1_000} s`));
});

// This fails if a frame of an hour's or six hours' move ends before the older read behind it, or outlives the four minutes both have.
test("without a newer read, the frame's moves stay as long as the read before it, and end with it", async (t) => {
  const move = { changeBps: 30_000 };
  const { pass, text } = await tiles(t, (count) => count === 1 ? { aged: 0 } : "pending", { stats: { checkpoint: 6, asOfMs: NOW + 1_000, price: "2", poolKey: "bluefin:0x1", windows: { "5m": move, "1h": move, "6h": move } } as unknown as LiveCoinStats });
  await pass(231, () => assert.equal(text(), "30000 30000", `after ${(Date.now() - NOW) / 1_000} s`));
  await pass(19);
  assert.equal(text(), "— —", "never the read's own +10000");
});

// This fails if the day's tile goes back to its own read's older price once the header's move is over, or stays behind a newer one.
for (const [checkpoint, day] of [[6, 5_000], [5, 5_000], [4, 10_000]] as const) test(`once the header's day is over, its last move of checkpoint ${checkpoint} ${day === 5_000 ? "stays before" : "gives way to"} the read of 5`, async (t) => {
  const { pass, text } = await tiles(t, () => ({ aged: 0 }), { lastDay: { bps: 5_000, answer: checkpoint, price: checkpoint } });
  await pass(1);
  assert.equal(text(), `${day} 10000`);
});

// This fails if the hour's tile takes a trade's price in the quote coin alone, or a rate from before the frame.
for (const [published, move] of [[1, "10 10"], [-1, "-10 -10"]] as const) test(`a trade newer than the frame moves a period in dollars, by a rate published ${published > 0 ? "after" : "before"} the frame's`, async (t) => {
  const { show, pass, text } = await tiles(t, (count) => count === 1 ? { aged: 0 } : "pending", {
    stats: { checkpoint: 6, asOfMs: NOW, price: "0.5005", poolKey: "bluefin:0x1", quoteUsd: { rate: "1.998", rateAsOf: NOW }, windows: { "5m": { changeBps: 10 }, "1h": { changeBps: 10 }, "6h": { changeBps: 10 } } } as unknown as LiveCoinStats,
    currency: { rate: "2.002", rateAsOf: NOW + published * 1_000 },
  });
  await show(close("0.4995", 7));
  await pass(230, () => assert.equal(text(), move));
  await pass(20);
  assert.equal(text(), "— —");
});

// This fails if opening prices that nothing can refresh are measured against for ever.
test("the period tiles end once their opening prices are too old, and only the coin's first price measures a confirmed one", async (t) => {
  let down = false;
  const { show, pass, text } = await tiles(t, () => down ? Response.json({ error: { code: "service_unavailable" } }, { status: 503 }) : { aged: 0 });
  await show(close("2", 9));
  assert.equal(text(), "30000 30000", "a trade at $2");
  down = true;
  await pass(300);
  assert.equal(text(), "— 30000");
  await show(close("2", 9, { behindFence: true }));
  assert.equal(text(), "— —", "a price nothing confirms measures none");
});

// This fails if the last five minutes go once a read reaches the stream's own checkpoint, or stay past five minutes.
test("the last five minutes come from the newest frame whatever the reads have, and end with it", async (t) => {
  const latest = { checkpoint: 5, asOfMs: NOW, price: "1", poolKey: "bluefin:0x1", windows: { "5m": { changeBps: 40 }, "1h": { changeBps: 70 }, "6h": { changeBps: 70 } } } as unknown as LiveCoinStats;
  const { pass, text } = await tiles(t, () => ({ aged: 0 }), { latest });
  await pass(1);
  assert.equal(text(), "40 10000", "the hour is the read's");
  await pass(290);
  assert.equal(text(), "40 10000");
  await pass(15);
  assert.equal(text(), "— 10000");
});

// This fails if the last five minutes go on past a trade that only the read knows, or go although the frame is the newer one.
test("the last five minutes end at a newer price that only the read has", async (t) => {
  const cases: readonly (readonly [string, number, string, ChartPriceRead | null, string])[] = [
    ["nothing newer than the read", 5, "0.98", null, "—"], ["a quiet coin without a close", 5, "1", null, "40"],
    ["a close from before it", 5, "0.98", close("1", 5), "—"], ["a close of its price from before the frame", 5, "0.98", close("0.98", 4), "—"],
    ["a read of the same price", 5, "1", close("1", 5), "40"], ["a frame after the read", 7, "0.98", close("1", 5), "40"],
    ["a close after the read", 5, "0.98", close("0.98", 7), "-161"],
  ];
  for (const [name, frame, price, read, five] of cases) await t.test(name, async (t) => {
    const latest = { checkpoint: frame, asOfMs: NOW, price: "1", poolKey: "bluefin:0x1", quoteUsd: { rate: "1", rateAsOf: NOW }, windows: { "5m": { changeBps: 40 }, "1h": { changeBps: 70 }, "6h": { changeBps: 70 } } } as unknown as LiveCoinStats;
    const { show, pass, text } = await tiles(t, () => ({ aged: 0, checkpoint: 6, price }), { latest });
    await show(read);
    await pass(1);
    assert.equal(text()!.split(" ")[0], five);
  });
});
