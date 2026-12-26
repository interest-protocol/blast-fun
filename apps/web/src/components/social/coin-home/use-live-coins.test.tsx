import assert from "node:assert/strict";
import test from "node:test";

import type { MarketStreamListener } from "#web/components/launchpad/market-stream-hub.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

function standalone(symbol: string, venue: "cetus" | "bluefin"): HomeCoin {
  return {
    presale_id: null, coin_type: `0x1::coin::${symbol}`, symbol, name: symbol, icon_url: null,
    decimals: 9, lifecycle: "migrated", venue, tradable: true, opened_ms: null, launched_ms: null, launch_id: null,
    quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 }, sale: null,
    price_usd: "1", price_as_of_ms: 1, change_24h_bps: null, holders: null,
    holders_as_of_ms: null, fdv_usd: null, spark: [],
    activity: { scope: "pool", window: "24h", from_ms: 0, to_ms: 1, participants: 0, events: 0,
      buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [], latest_ms: null, preview: [] },
    top_holders: { holders: [], share_bps: null }, discussion: { posts: 0 }, rank: { score: 0, why: "" },
  };
}

// Fails if the price stream follows sorted coin types instead of the rows on screen.
test("Home streams prices for the first 20 migrated coins by row order, not by sorted coin type", async () => {
  const { homePriceCoins } = await import("./use-home-prices");
  const hex = (index: number) => (0xff - index).toString(16).padStart(2, "0").repeat(32);
  // Row order runs against sorted order: the top row has the largest coin type.
  const rows = Array.from({ length: 25 }, (_, index) => ({ ...standalone(`C${index}`, "cetus"), coin_type: `0x${hex(index)}::coin::C${index}` }));
  const curve = { ...rows[0], coin_type: `0x${"0".repeat(64)}::coin::CURVE`, lifecycle: "opened" as const };
  const picked = homePriceCoins([curve, ...rows]);
  assert.equal(picked.length, 20);
  assert.deepEqual(new Set(picked), new Set(rows.slice(0, 20).map(coin => coin.coin_type)), "the top 20 rows, not a coin that is not migrated");
  assert.deepEqual(homePriceCoins([...rows.slice(0, 20)].reverse()), picked, "a reorder of the same rows keeps the subscription");

  // A poll swaps rows 20 and 21: the streamed set stays, so no tab resubscribes.
  const swapped = [...rows.slice(0, 19), rows[20], rows[19], ...rows.slice(21)];
  assert.deepEqual(homePriceCoins(swapped, picked), picked, "a swap across row 20/21 keeps the key");
  // A streamed coin leaves the page: its slot goes to the first unstreamed row, in row order.
  const left = swapped.filter(coin => coin !== rows[3]);
  const refilled = homePriceCoins(left, picked);
  assert.equal(refilled.length, 20);
  assert.equal(refilled.includes(rows[3].coin_type), false, "the coin that left is dropped");
  assert.equal(refilled.includes(rows[20].coin_type), true, "its slot goes to the next row");
  assert.equal(refilled.includes(rows[21].coin_type), false);
  // A boost begins while the page is open: its coin takes a slot at once, and the next frame changes nothing.
  const paid = homePriceCoins(rows, picked, 20, [rows[24].coin_type]);
  assert.equal(paid.length, 20);
  assert.equal(paid.includes(rows[24].coin_type), true, "the paid coin streams");
  assert.deepEqual(homePriceCoins(rows, paid, 20, [rows[24].coin_type]), paid, "and the subscription stays");
});

test("a USD price move on the only watched coin carries no trade identity", async () => {
  const { observeFrame } = await import("./use-home-prices");
  const coinType = "0x" + "1".repeat(64) + "::coin::COIN";
  const frame = (checkpoint: number, price: string) => ({
    checkpoint,
    prices: [{ coin_type: coinType, usd_price: price, as_of_ms: checkpoint * 100 }],
  });
  const start = observeFrame(new Map(), [coinType], frame(1, "1"));
  const moved = observeFrame(start, [coinType], frame(2, "1.005"));
  assert.deepEqual(moved.get(coinType), {
    coin_type: coinType, usd_price: "1.005", as_of_ms: 200, checkpoint: 2,
  });
});

test("a removal clears the read and a later checkpoint can return an identical or older Pyth mark", async () => {
  const { newerHomePrice, observeFrame } = await import("./use-home-prices");
  const { coinAtPrice } = await import("./live-market");
  const coin_type = "0x" + "1".repeat(64) + "::coin::HELD";
  const coin = { ...standalone("HELD", "cetus"), coin_type, price_as_of_ms: 100, live_inputs: undefined };
  const peg = { coin_type, usd_price: "1", as_of_ms: 101, fresh_until_ms: 200 };
  const first = observeFrame(new Map(), [coin_type], { checkpoint: 11, prices: [peg] });
  const missing = observeFrame(first, [coin_type], { checkpoint: 12, prices: [], removed: [coin_type] });
  const cleared = coinAtPrice(coin, newerHomePrice(missing, coin, 10));
  assert.deepEqual([cleared.price_usd, cleared.fdv_usd, cleared.change_24h_bps], [null, null, null]);
  assert.equal(newerHomePrice(missing, coin, 13), undefined, "a newer read can restore its own value");
  const again = observeFrame(missing, [coin_type], { checkpoint: 13, prices: [peg] });
  assert.equal(newerHomePrice(again, coin, 10)?.usd_price, "1");
  const pyth = { ...peg, as_of_ms: 99, usd_price: "0.999" };
  const restored = observeFrame(again, [coin_type], { checkpoint: 14, prices: [pyth] });
  assert.equal(coinAtPrice(coin, newerHomePrice(restored, coin, 10)).price_usd, "0.999");
});

test("a price the stream stopped confirming is cleared until any later read", async () => {
  const { newerHomePrice, observeFrame } = await import("./use-home-prices");
  const coin_type = "0x" + "1".repeat(64) + "::coin::HELD";
  // The coin has not traded since checkpoint 9, so its own price checkpoint never moves.
  const coin = { ...standalone("HELD", "cetus"), coin_type, live_inputs: { price_checkpoint: 9 } } as Parameters<typeof newerHomePrice>[1];
  const lapsed = observeFrame(new Map(), [coin_type], { checkpoint: 12, prices: [], lapsed: [coin_type] });
  assert.equal(newerHomePrice(lapsed, coin, 12), null);
  assert.equal(newerHomePrice(lapsed, coin, 13), undefined, "the later read shows its own price");
});

test("disabling a list and re-enabling it cannot revive a detached mark", async t => {
  const { MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
  const { useHomePrices, newerHomePrice } = await import("./use-home-prices");
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  const listeners: MarketStreamListener[] = [];
  t.mock.method(MarketStreamHub.prototype, "subscribe", ({ listener }: { listener: MarketStreamListener }) => {
    listeners.push(listener);
    return { stop() {} };
  });
  const coin_type = "0x" + "1".repeat(64) + "::coin::HELD";
  const coin = { ...standalone("HELD", "cetus"), coin_type };
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(() => root.unmount());
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
  });
  function List({ enabled }: Readonly<{ enabled: boolean }>) {
    const prices = useHomePrices([coin], enabled);
    return <output>{newerHomePrice(prices, coin, 0)?.usd_price ?? "none"}</output>;
  }
  await act(() => root.render(<List enabled />));
  await act(() => listeners[0]!.prices?.({ checkpoint: 10, prices: [{ coin_type, as_of_ms: 10, usd_price: "3", fresh_until_ms: 15 }] }));
  assert.equal(container.textContent, "3");
  await act(() => root.render(<List enabled={false} />));
  await act(() => root.render(<List enabled />));
  assert.equal(container.textContent, "none");
});

test("a row whose place other coins took keeps its last price, and a lost stream clears it", async t => {
  const { MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
  const { useHomePrices, newerHomePrice } = await import("./use-home-prices");
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  let listener!: MarketStreamListener;
  t.mock.method(MarketStreamHub.prototype, "subscribe", (request: { listener: MarketStreamListener }) => {
    listener = request.listener;
    return { stop() {} };
  });
  const coin_type = "0x" + "1".repeat(64) + "::coin::HELD";
  const coins = [{ ...standalone("HELD", "cetus"), coin_type }];
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(() => root.unmount());
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
  });
  function List({ readAt }: Readonly<{ readAt: number }>) {
    const price = newerHomePrice(useHomePrices(coins, true), coins[0]!, readAt);
    return <output>{price === undefined ? "the list's own read" : price?.usd_price ?? "none"}</output>;
  }
  await act(() => root.render(<List readAt={9} />));
  await act(() => listener.prices?.({ checkpoint: 10, prices: [{ coin_type, as_of_ms: 10, usd_price: "3", fresh_until_ms: 15 }] }));
  await act(() => listener.state("over_budget"));
  await act(() => listener.prices?.({ checkpoint: 12, prices: [], lapsed: [coin_type] }));
  assert.equal(container.textContent, "3");
  await act(() => root.render(<List readAt={13} />));
  assert.equal(container.textContent, "the list's own read");
  await act(() => root.render(<List readAt={9} />));
  await act(() => listener.state("reconnecting"));
  await act(() => listener.prices?.({ checkpoint: 12, prices: [], lapsed: [coin_type] }));
  assert.equal(container.textContent, "none");
});
