import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { CoinStatsFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { MarketStreamListener } from "#web/components/launchpad/market-stream-hub.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MarketStreamHub, coinKey } = await import("#web/components/launchpad/market-stream-hub.ts");
const { useRowFigures } = await import("./use-home-rows.ts");

const NOW = 1_800_000_000_000;
const coin = (digit: string, over: Record<string, unknown> = {}) => ({
  coin_type: `0x${digit.repeat(64)}::c::C`, pool_key: `blast_curve:0x${digit.repeat(64)}`, symbol: "CAT", name: "Cat", decimals: 9, venue: "blast_curve", lifecycle: "live",
  presale_id: null, launch_id: `0x${digit.repeat(64)}`, market_cap_usd: "4000.00", volume_usd: "240.00", price_usd: "0.000004", price_as_of_ms: NOW - 60_000,
  curve: { lifecycle: "live", progress_bps: 1_441 }, progress_bps: 1_441, launched_ms: NOW - 3_600_000, last_trade_ms: NOW - 60_000, holders: 4, spark: [], links: {},
  activity: { scope: "pool", window: "24h", events: 7, buyers: 4, bought: [], sold: [], committed: [], to_ms: NOW }, ...over,
} as unknown as AppHomeCoin);
const held = coin("a"), quiet = coin("b"), graduated = coin("c", { pool_key: null, venue: "bluefin", lifecycle: "migrated", curve: null, progress_bps: 10_000 });
const rows = [held, quiet, graduated];

/** Coins outside Home's lists, on a feed the test speaks for. */
async function mount(t: test.TestContext) {
  const socket = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  let pools!: MarketStreamListener, prices!: MarketStreamListener;
  t.mock.method(MarketStreamHub.prototype, "subscribe", ({ listener, pools: keys }: { listener: MarketStreamListener; pools: readonly string[] }) => {
    if (keys.length > 0) pools = listener;
    else if (listener.prices) prices = listener;
    return { state: () => "live", ready: () => true, stop() {} };
  });
  let live!: ReturnType<typeof useRowFigures>;
  function Rows() {
    live = useRowFigures(rows, { window: "24h", nowMs: NOW });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Rows />));
  t.after(async () => {
    await act(async () => root.unmount());
    if (socket) Object.defineProperty(globalThis, "WebSocket", socket);
    else Reflect.deleteProperty(globalThis, "WebSocket");
  });
  return {
    tell: (say: (pools: MarketStreamListener, prices: MarketStreamListener) => void) => act(async () => say(pools, prices)),
    /** The coins whose price nobody vouches for now. */
    stopped: () => rows.filter((row) => live.figuresOf(row).stopped).map((row) => row.coin_type[2]).join(""),
  };
}

test("a coin outside Home's lists has a live price once its own feed vouches for one", async (t) => {
  const { tell, stopped } = await mount(t);
  const figures = (checkpoint: number, over: Partial<CoinStatsFrame>) => ({ coin: held.coin_type, pool_key: held.pool_key, checkpoint, timestamp_ms: NOW, ...over }) as CoinStatsFrame;
  const priced = { price: "0.004", market: { market_cap_usd: "4100.00" } };
  assert.equal(stopped(), "abc", "nobody has said anything yet");
  await tell((pools) => { for (const { pool_key: key } of [held, quiet]) { pools.fence?.(key!, 10, { lastEvent: 10 }); pools.pool?.(key!, "live"); } });
  assert.equal(stopped(), "c", "a quiet pool is live too: nothing changed since the read");
  await tell((pools) => pools.fence?.(held.pool_key!, 20, { lastEvent: 20, priceMissing: true }));
  assert.equal(stopped(), "ac", "its newest trade has no price");
  await tell((pools) => pools.stats?.(figures(15, priced)));
  assert.equal(stopped(), "ac", "and older figures do not give it one");
  await tell((pools) => pools.stats?.(figures(21, { holders: 5 })));
  assert.equal(stopped(), "ac", "nor do figures of something else");
  await tell((pools) => { pools.stats?.(figures(22, priced)); pools.stats?.(figures(23, { holders: 5 })); });
  assert.equal(stopped(), "c");
  await tell((pools) => pools.stats?.(figures(24, { price: "0.004", market: null })));
  assert.equal(stopped(), "ac", "nobody knows what its quote coin costs in dollars");
  await tell((pools) => { pools.stats?.(figures(25, priced)); pools.pool?.(quiet.pool_key!, "recovering"); });
  assert.equal(stopped(), "bc", "a pool that stopped");
});

test("a graduated coin without a pool has the price stream's word", async (t) => {
  const { tell, stopped } = await mount(t);
  const type = coinKey(graduated.coin_type)!;
  await tell((_, prices) => prices.prices?.({ checkpoint: 10, prices: [{ coin_type: type, usd_price: "0.000005", as_of_ms: NOW }] }));
  assert.equal(stopped(), "ab");
  await tell((_, prices) => prices.prices?.({ checkpoint: 11, prices: [], removed: [type] }));
  assert.equal(stopped(), "abc");
});
