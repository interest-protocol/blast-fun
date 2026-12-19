import assert from "node:assert/strict";
import test from "node:test";

import type { MarketStreamListener } from "#web/components/launchpad/market-stream-hub.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useLiveCoins } = await import("./use-live-coins");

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

test("standalone coins keep distinct rows and prices when restoring history across a ranking change", async t => {
  const tide = standalone("TIDE", "cetus");
  const orbit = standalone("ORBIT", "bluefin");
  const original = [tide, orbit];
  const refreshed = [{ ...orbit, price_usd: "3" }, { ...tide, price_usd: "2" }];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); window.history.replaceState(null, "", "/"); });
  function List({ coins }: Readonly<{ coins: readonly HomeCoin[] | undefined }>) {
    const live = useLiveCoins(coins, "coins:discover");
    return <ol>{live.map(coin => <li key={coin.coin_type}>{coin.symbol}:{coin.price_usd}</li>)}</ol>;
  }
  window.history.replaceState({ blastListContent: { "coins:discover": original } }, "", "/");
  const entry = structuredClone(window.history.state);
  await act(async () => root.render(<List coins={undefined} />));
  const rows = () => Array.from(container.querySelectorAll("li"), row => row.textContent);
  assert.deepEqual(rows(), ["TIDE:1", "ORBIT:1"], "cached native coins render before the network read");
  await act(async () => root.render(<List coins={refreshed} />));
  assert.deepEqual(rows(), ["ORBIT:3", "TIDE:2"], "fresh prices and ranking update without collapsing native rows");
  await act(async () => {
    window.history.replaceState(entry, "", "/");
    window.dispatchEvent(new window.PopStateEvent("popstate", { state: entry }));
  });
  assert.deepEqual(rows(), ["TIDE:2", "ORBIT:3"], "back restores both native identities while retaining fresh prices");
});

test("a held coin retains its streamed price until a newer read actually includes that coin", async t => {
  const { newerHomePrice } = await import("./use-home-prices");
  const first = standalone("FIRST", "cetus");
  const held = { ...standalone("HELD", "cetus"), coin_type: `0x${"1".repeat(64)}::coin::HELD` };
  const incoming = standalone("NEW", "cetus");
  const prices = new Map([[held.coin_type, { coin_type: held.coin_type, checkpoint: 11, as_of_ms: 2, usd_price: "3", trade: null }]]);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); window.history.replaceState(null, "", "/"); });

  function List({ coins, checkpoint }: Readonly<{ coins: readonly HomeCoin[]; checkpoint: number }>) {
    const shown = useLiveCoins(coins, "newest:held", { checkpoint, asOf: checkpoint * 100, holdIncoming: true });
    return <ol>{shown.map(coin => <li key={coin.coin_type} data-held-as-of={coin.retainedMarketAsOf ?? undefined}>
      {newerHomePrice(prices, coin, coin.readCheckpoint ?? 0)?.usd_price ?? coin.price_usd}
    </li>)}</ol>;
  }
  const render = (coins: readonly HomeCoin[], checkpoint: number) => act(() => root.render(<List coins={coins} checkpoint={checkpoint} />));
  const texts = () => [...container.querySelectorAll("li")].map(row => row.textContent);
  await render([first, held], 10);
  assert.deepEqual(texts(), ["1", "3"]);
  await render([incoming, { ...first, price_usd: "2" }], 12);
  assert.deepEqual(texts(), ["2", "3"], "an unrelated page checkpoint cannot roll the held coin back");
  const stamps = () => [...container.querySelectorAll("li")].map(row => row.getAttribute("data-held-as-of"));
  assert.deepEqual(stamps(), [null, "1000"], "only the absent coin keeps its earlier source stamp");
  await render([first, { ...held, price_usd: "4" }], 12);
  assert.deepEqual(texts(), ["1", "4"], "a read containing that coin supersedes the older stream frame");
  assert.deepEqual(stamps(), [null, null]);
});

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
