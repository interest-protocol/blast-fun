import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { ChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import type { CoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import type { HourMove, PeriodMove } from "./day-move.ts";

installTestDom();
const { act } = await import("react");
const { environmentManager, timeoutManager } = await import("@tanstack/react-query");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { CurrencyContext } = await import("#web/components/blast-ui/blocks/coin/price-currency.ts");
const { OPENS_SERVE_MS } = await import("./day-open.ts");
const { hourMove } = await import("./day-move.ts");
const { shownPrice } = await import("./shown-price.ts");
const { coinOpensQuery, useCoinReturns } = await import("./use-coin-returns.ts");

// The catalog loads the query library before there is a page: without this it runs no timer, as on a server.
environmentManager.setIsServer(() => false);

const COIN = `0x${"a".repeat(64)}::meme::MEME`;
const NOW = 1_790_000_000_000;
const close = (price: string, checkpoint: number, more = {}): ChartPriceRead => ({
  provenance: { source: "blast-infra", network: "mainnet", deployment: null, checkpoint, timestampMs: NOW, observedAt: NOW, lagMs: 0 },
  poolKey: "bluefin:0x1", cursor: null, price, ...more,
});

/** One coin's period tiles on a page where only the clock moves, or the price it is given. `aged`: how long an answer waited in caches. */
async function tiles(t: test.TestContext, reply: (asked: number) => Response | { aged: number } | "pending", { stats = null, lastDay, hour, currency = { rate: "1" } }: { stats?: LiveCoinStats | null; lastDay?: PeriodMove; hour?: HourMove; currency?: Pick<CoinPriceCurrency, "rate" | "rateAsOf" | "late"> } = {}) {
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
    const shown = shownPrice({ memeDecimals: 6, quoteDecimals: 6 }, currency, read);
    const { "5m": five, "1h": own, "6h": sixth, "24h": day, "7d": week, all } = useCoinReturns({ coinType: COIN, decimals: 6, day: null, lastDay, hour: hour && hourMove(hour, shown), stats, shown });
    const [one, two] = lastDay ? [day, week] : hour ? [five === undefined ? "held" : five, own] : stats ? [own, sixth] : [week, all];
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
  const { pass, text } = await tiles(t, () => ({ aged: 0 }), { stats: { checkpoint: 6, asOfMs: NOW, price: "2", quoteUsd: "1", poolKey: "bluefin:0x1", windows: { "5m": move, "1h": move, "6h": move } } as unknown as LiveCoinStats });
  await pass(230, () => assert.equal(text(), "30000 30000", `after ${(Date.now() - NOW) / 1_000} s`));
});

// This fails if a frame of an hour's or six hours' move ends before the older read behind it, or outlives the four minutes both have.
test("without a newer read, the frame's moves stay as long as the read before it, and end with it", async (t) => {
  const move = { changeBps: 30_000 };
  const { pass, text } = await tiles(t, (count) => count === 1 ? { aged: 0 } : "pending", { stats: { checkpoint: 6, asOfMs: NOW + 1_000, price: "2", quoteUsd: "1", poolKey: "bluefin:0x1", windows: { "5m": move, "1h": move, "6h": move } } as unknown as LiveCoinStats });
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

// Reviewed at eeb7f45fd: with the coin at 0.5 SUI all along, SUI from $2.02 to $1.98 left +1% beside $0.99. This fails if a tile's move is of another dollar rate, or another trade, than the price on screen.
for (const late of [false, true]) test(`the tiles' moves follow SUI both ways while the coin's price in SUI stays${late ? ", at a late rate too" : ""}`, async (t) => {
  const move = { changeBps: 100 };
  const stats = { checkpoint: 6, asOfMs: NOW, price: "0.5", quoteUsd: "2.02", poolKey: "bluefin:0x1", windows: { "5m": move, "1h": move, "6h": move } } as unknown as LiveCoinStats;
  const currency = { rate: "2.02", rateAsOf: NOW, late };
  const { show, pass, text } = await tiles(t, (count) => count === 1 ? { aged: 0 } : "pending", { stats, currency });
  // From $1 as the frame opened: the same trade, a newer one at the same price, and one that cancels out what SUI did.
  for (const [price, checkpoint, rate, figure] of [["0.5", 6, "2.02", 100], ["0.5", 6, "1.98", -100], ["0.5", 7, "1.98", -100], ["0.5", 7, "2.06", 300], ["0.51", 8, "1.98", 98], ["0.49", 9, "2.06", 94]] as const) {
    currency.rate = rate;
    await show(close(price, checkpoint));
    assert.equal(text(), `${figure} ${figure}`, `${price} SUI at $${rate}`);
  }
  // Reviewed at 470fd9b94: without a rate, the last move stayed beside the same price in SUI.
  Object.assign(currency, { rate: null });
  await show(close("0.5", 9));
  assert.equal(text(), "— —", "no dollar rate");
  currency.rate = "2.06";
  await show(close("0.49", 9));
  await pass(230, () => assert.equal(text(), "94 94"));
  await pass(20);
  assert.equal(text(), "— —");
});

// Reviewed at bb56e7329: without the tiles' own opening prices, +10% from before a trade stayed where the price was now 10% down.
for (const exact of [true, false]) test(`the page's own hour and the stream's 5m move are measured at the price on screen, ${exact ? "from the hour's exact opening price" : "without one too"}`, async (t) => {
  const stats = { checkpoint: 6, asOfMs: NOW, price: "1.1", quoteUsd: "1", poolKey: "bluefin:0x1", windows: { "5m": { changeBps: 700 }, "1h": { changeBps: null }, "6h": { changeBps: null } } } as unknown as LiveCoinStats;
  const hour = { fromMs: NOW - 3_600_000, answer: 6, price: 6, bps: 1_000, usd: "1.1", open: exact ? "1" : null, serves: (at = 0) => at < NOW + 60_000 };
  const currency = { rate: "1", rateAsOf: NOW };
  const { show, pass, text } = await tiles(t, () => "pending", { stats, hour, currency });
  assert.equal(text(), "700 1000");
  await show(close("1.05", 5));
  assert.equal(text(), "214 500", "a price from before both");
  await show(close("0.9", 7));
  assert.equal(text(), "-1245 -1000");
  currency.rate = "1.2";
  await show(close("0.9", 7));
  assert.equal(text(), "505 800", "SUI rose");
  if (exact) {
    await show(close("0.9", 7, { provenance: { ...close("0.9", 7).provenance, timestampMs: NOW + 60_000 } }));
    assert.equal(text(), "505 —", "a price from after what the opening price is good for");
  }
  // Reviewed at 470fd9b94: a price from before the period still made a move, whatever SUI did since.
  for (const [ago, rate, figures] of [[299, "1.1", "-370 -100"], [301, "1.3", "— 1700"], [3_599, "0.9", "— -1900"], [3_601, "1.4", "— —"]] as const) {
    currency.rate = rate;
    await show(close("0.9", 4, { behindFence: true, provenance: { ...close("0.9", 4).provenance, timestampMs: NOW - ago * 1_000 } }));
    assert.equal(text(), figures, `a price of ${ago} s ago that waits for proof, at $${rate}`);
  }
  await show(close("0.9", 7));
  await pass(300);
  assert.match(text()!, /^— /, "the 5m move ends with its window");
});

// This fails if an hour's older opening price leads a newer one, of the tiles' read of 5 or of the page's own answer.
for (const [answer, figure] of [[4, 10_000], [5, 10_000], [6, 2_500]] as const) test(`the page's own hour of checkpoint ${answer} beside the tiles' read of 5`, async (t) => {
  const { show, pass, text } = await tiles(t, () => ({ aged: 0 }), { hour: { fromMs: NOW - 3_600_000, answer, price: answer, bps: 2_500, usd: "1", open: "0.8", serves: () => true } });
  await pass(1);
  await show(close("1", 9));
  assert.equal(text(), `— ${figure}`);
});

// This fails if opening prices that nothing can refresh are measured against for ever.
test("the period tiles end once their opening prices are too old, and only the coin's first price measures the price on screen", async (t) => {
  let down = false;
  const { show, pass, text } = await tiles(t, () => down ? Response.json({ error: { code: "service_unavailable" } }, { status: 503 }) : { aged: 0 });
  await show(close("2", 9));
  assert.equal(text(), "30000 30000", "a trade at $2");
  down = true;
  await pass(300);
  assert.equal(text(), "— 30000");
  await show(close("2", 9, { behindFence: true }));
  assert.equal(text(), "— 30000", "a price on screen that waits for proof is measured too");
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
