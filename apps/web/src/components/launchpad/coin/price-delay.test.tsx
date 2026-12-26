import assert from "node:assert/strict";
import test from "node:test";
import { trackedPoolCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { CoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import type { ChartPriceRead } from "../chart/chart-live-price.ts";

const COIN = trackedPoolCoins().find((item) => item.category !== "Legacy")!;
const SECOND: string = trackedPoolCoins().find((item) => item.category !== "Legacy" && item !== COIN)!.poolKey;
const provenance = (checkpoint: number) => ({ network: "mainnet", deployment_fingerprint: null, checkpoint, timestamp_ms: Date.now(), observed_ms: Date.now(), lag_ms: 0 });
const price = { price: "2", poolKey: COIN.poolKey, cursor: null, provenance: {} } as unknown as ChartPriceRead;

/** A coin page's stream and headline. The test ends the hook's own waits by hand; the stream's run as usual. */
async function page(t: import("node:test").TestContext, first: ChartPriceRead | null = price, pools: readonly string[] = [COIN.poolKey]) {
  const { window } = installTestDom();
  let hidden = false;
  Object.defineProperty(window.document, "hidden", { configurable: true, get: () => hidden });
  const waits = new Map<number, { ms: number; run: () => void }>();
  const { setTimeout: set, clearTimeout: clear } = window;
  let next = 1_000_000;
  window.setTimeout = ((run: () => void, ms?: number) => {
    if (!new Error().stack?.includes("price-delay.ts") || !ms) return set.call(window, run, ms);
    waits.set(++next, { ms, run });
    return next;
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id?: number) => { if (!waits.delete(id!)) clear.call(window, id); }) as typeof window.clearTimeout;
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { tabMarketStream } = await import("../market-stream-hub.ts");
  const { usePriceDelay } = await import("./price-delay.ts");
  const { CurrencyContext } = await import("#web/components/blast-ui/blocks/coin/price-currency.ts");
  const { installLiveSocket, LIVE_TICKET_PATH, liveTicket } = await import("#web/test/fixtures/lib/live-socket.testing.ts");
  const live = installLiveSocket();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) =>
    String(input) === LIVE_TICKET_PATH ? liveTicket() : new Response(null, { status: 404 }));
  let delayed = false;
  function Headline({ read }: Readonly<{ read: ChartPriceRead | null }>) {
    delayed = usePriceDelay(COIN.coinType, read);
    return null;
  }
  const root = createRoot(window.document.createElement("div"));
  t.after(async () => {
    window.setTimeout = set;
    window.clearTimeout = clear;
    await act(async () => root.unmount());
    stream.stop();
    live.restore();
  });
  const stream = tabMarketStream()!.subscribe({ coin: COIN.coinType, pools, expected: null, listener: { state: () => {} } });
  const show = (read: ChartPriceRead | null, late = false) => act(async () => root.render(
    <CurrencyContext value={{ late } as CoinPriceCurrency}><Headline read={read} /></CurrencyContext>,
  ));
  await show(first);
  const connected = async (count: number) => {
    await waitFor(() => live.sockets.length === count, "the socket", 10_000);
    await act(async () => live.sockets.at(-1)!.emit("hint", { type: "hello", provenance: provenance(1) }));
  };
  await connected(1);
  return {
    show, connected,
    says: () => delayed,
    status: (state: string, pool: string = COIN.poolKey) => act(async () => live.sockets.at(-1)!.emit("status", { state, ...(!["late", "stale", "fresh"].includes(state) && { pool_key: pool }), ...(state === "live" && { checkpoint: 2, cursor: "2:0:0:0", provenance: provenance(2) }) })),
    drop: () => act(async () => live.sockets.at(-1)!.drop()),
    hide: (value: boolean) => act(async () => { hidden = value; window.document.dispatchEvent(new window.Event("visibilitychange")); }),
    /** The waits running now; `end` lets them run out. */
    waits: () => [...waits.values()].map(({ ms }) => ms),
    end: () => act(async () => { for (const [id, { run }] of [...waits]) { waits.delete(id); run(); } }),
  };
}

// Fails if a two-second blip flashes a warning, or an outage never gets one.
test("a drop says nothing for 3 seconds, then says delayed until the price is live again", async (t) => {
  const s = await page(t);
  await s.status("live");
  assert.deepEqual(s.waits(), []);
  await s.drop();
  assert.deepEqual([s.says(), s.waits()], [false, [3_000]]);
  await s.connected(2);
  await s.status("live");
  assert.deepEqual([s.says(), s.waits()], [false, []], "back in time: nothing was said");

  await s.drop();
  await s.end();
  assert.equal(s.says(), true);
  await s.show(null);
  assert.equal(s.says(), true, "a price that ran out is still delayed");
  await s.connected(3);
  await s.show({ ...price, behindFence: true } as ChartPriceRead);
  await s.status("live");
  assert.equal(s.says(), true, "the stream is back but the price is not caught up");
  await s.show(price, true);
  assert.equal(s.says(), true, "the price is caught up but its dollar rate is not");
  await s.show(price);
  assert.equal(s.says(), false);
  await s.show(null);
  assert.deepEqual([s.says(), s.waits()], [false, []], "on a live stream a coin without a price is not late");
});

// Fails if the page waits again after the relay already waited for its silent source.
test("a stalled source is delayed at once", async (t) => {
  const s = await page(t);
  await s.status("live");
  await s.status("late");
  await waitFor(s.says, "the word", 1_000);
  await s.status("fresh");
  assert.equal(s.says(), false);
  await s.status("stale");
  await waitFor(s.says, "the word", 1_000);
});

// Fails if a page opening normally, or a coin that is only ever polled, is called delayed.
test("a first join gets 5 seconds, and a pool the stream does not serve is never delayed", async (t) => {
  const s = await page(t);
  await s.status("recovering");
  assert.deepEqual([s.says(), s.waits()], [false, [5_000]]);
  await s.status("unavailable");
  assert.deepEqual([s.says(), s.waits()], [false, []]);
});

// This fails if a tab shown again passes its old price for a current one because the stream turned its pool away.
test("a price kept from before the tab was away is delayed even while its pool is unavailable", async (t) => {
  const s = await page(t);
  await s.status("unavailable");
  assert.deepEqual(s.waits(), []);
  await s.show({ ...price, behindFence: true, retained: true } as ChartPriceRead);
  assert.deepEqual(s.waits(), [3_000]);
  await s.end();
  assert.equal(s.says(), true);
  await s.show(price);
  assert.equal(s.says(), false, "a fresh read ends it");
});

// Fails if a page that opens while live data is down shows a dash with no word for it, or a live coin that never traded gets one.
test("a page with no price yet is delayed once its first join takes too long", async (t) => {
  const s = await page(t, null);
  await s.status("recovering");
  assert.deepEqual([s.says(), s.waits()], [false, [5_000]]);
  await s.end();
  assert.equal(s.says(), true);
  await s.status("live");
  assert.deepEqual([s.says(), s.waits()], [false, []]);
});

// Fails if a live pool hides that another one that could give the price is late, or one the stream never serves, or the curve a coin left, sets the word.
test("before any price the word follows the pool in trouble", async (t) => {
  const curve = `blast_curve:0x${"1".repeat(64)}`;
  const s = await page(t, null, [curve, COIN.poolKey, SECOND]);
  await s.status("live");
  await s.status("unavailable", SECOND);
  await s.status("recovering", curve); // the coin left it
  assert.deepEqual([s.says(), s.waits()], [false, []]);
  await s.status("recovering", SECOND);
  assert.deepEqual(s.waits(), [3_000]);
});

// Fails if coming back to a tab greets the trader with a warning while its stream reopens.
test("a hidden tab starts its 3 seconds when it is shown", async (t) => {
  const s = await page(t);
  await s.status("live");
  await s.hide(true);
  await s.drop();
  assert.deepEqual(s.waits(), []);
  await s.hide(false);
  assert.deepEqual([s.says(), s.waits()], [false, [3_000]]);
});
