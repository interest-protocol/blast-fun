import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { MarketStreamListener, MarketStreamState } from "#web/components/launchpad/market-stream-hub.ts";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MarketStreamHub, coinKey } = await import("#web/components/launchpad/market-stream-hub.ts");
const { boardPrices, usePortfolioPrices } = await import("./use-portfolio.tsx");
const { laneStat } = await import("../app-home-live.ts");
const { homeLaneStatSchema } = await import("@blast/core/modules/social/contracts/home-lanes.ts");
const SUI = coinKey(SUI_COIN_TYPE)!;

type Reread = Parameters<typeof usePortfolioPrices>[2];

function Price({ wallet, reread }: Readonly<{ wallet: SocialPortfolio; reread?: Reread }>) {
  const prices = usePortfolioPrices(wallet, false, reread);
  return <output>{prices.has(SUI) ? String(prices.get(SUI)) : "the wallet's own read"}</output>;
}

// Only the coin list picks the prices to follow, and SUI is always one of them.
const read = (...coins: readonly string[]) => ({ coins: coins.map((coin_type) => ({ coin_type, balance: "1", value_usd: "1" })) }) as unknown as SocialPortfolio;

/** A wallet on screen, with the stream's own words to it in the test's hands. */
function walletScreen(t: TestContext) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  let listener!: MarketStreamListener;
  t.mock.method(MarketStreamHub.prototype, "subscribe", (request: { listener: MarketStreamListener }) => {
    listener = request.listener;
    return { state: () => "live", ready: () => true, stop() {} };
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
  });
  let checkpoint = 0;
  return {
    text: () => container.textContent,
    show: (wallet: SocialPortfolio, reread?: Reread) => act(async () => root.render(<Price wallet={wallet} reread={reread} />)),
    state: (state: MarketStreamState) => act(async () => listener.state(state)),
    price: (usd_price: string) => act(async () => listener.prices?.({
      checkpoint: ++checkpoint, prices: [{ coin_type: SUI, usd_price, as_of_ms: Date.now(), fresh_until_ms: Date.now() + 120_000 }],
    })),
    lose: (how: "lapsed" | "removed", coin = SUI) => act(async () => listener.prices?.({ checkpoint: ++checkpoint, prices: [], [how]: [coin] })),
  };
}

/** Passes time in the steps of the wallet's own timer: a mocked clock shows a timer only the end of its tick. */
function clock(t: TestContext) {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_800_000_000_000 });
  return async (ms: number) => {
    for (let at = 0; at < ms; at += 5_000) await act(async () => t.mock.timers.tick(5_000));
  };
}

test("a wallet price the stream stopped confirming stays cleared until the wallet is read again", async (t) => {
  const s = walletScreen(t);
  await s.show(read());
  await s.price("3");
  await s.state("reconnecting");
  assert.equal(s.text(), "3", "a short drop keeps it");
  await s.lose("lapsed");
  assert.equal(s.text(), "null");
  await s.show(read());
  assert.equal(s.text(), "the wallet's own read");
  await s.lose("removed");
  await s.show(read());
  assert.equal(s.text(), "null", "a new read does not undo a removal the server confirmed");
});

test("a held coin whose place other coins took keeps its price until one new wallet read stands in", async (t) => {
  const pass = clock(t);
  const s = walletScreen(t);
  let reads = 0;
  const closed = { open: false, run: () => { reads += 1; } };
  const wallet = read();
  await s.show(wallet, closed);
  await s.price("3");
  await pass(60_000);
  await s.state("over_budget");
  await pass(30_000);
  assert.deepEqual([s.text(), reads], ["3", 0], "nothing to read while the stream still vouches for it");
  await s.lose("lapsed");
  assert.equal(s.text(), "3", "it never goes empty");
  await pass(5_000);
  assert.deepEqual([s.text(), reads], ["3", 1]);
  await pass(55_000);
  assert.equal(reads, 1, "one read at a time");
  await s.show(read(), closed);
  assert.equal(s.text(), "the wallet's own read");
  await pass(300_000);
  assert.equal(reads, 1, "a closed wallet is not read on a clock");
});

test("a wallet read made after the last live price stands in at once, with no other read", async (t) => {
  const pass = clock(t);
  const s = walletScreen(t);
  let reads = 0;
  const closed = { open: false, run: () => { reads += 1; } };
  await s.show(read(), closed);
  await s.price("3");
  await s.state("over_budget");
  await pass(20_000);
  await s.show(read(), closed);
  await pass(10_000);
  await s.lose("lapsed");
  await pass(5_000);
  assert.deepEqual([s.text(), reads], ["the wallet's own read", 0]);
});

test("an open wallet with a coin that has no live price is read once a minute, and not while the stream is down", async (t) => {
  const pass = clock(t);
  const s = walletScreen(t);
  let reads = 0;
  await s.show(read(), { open: true, run: () => { reads += 1; } });
  await s.state("live");
  await pass(180_000);
  assert.equal(reads, 0, "every coin is live");
  await s.state("over_budget");
  await pass(5_000);
  assert.equal(reads, 1);
  await pass(55_000);
  assert.equal(reads, 1);
  await pass(65_000);
  assert.equal(reads, 3);
  await s.state("reconnecting");
  await pass(180_000);
  assert.equal(reads, 3);
});

test("a kept price goes too once the stream itself is lost, and a server's removal always clears", async (t) => {
  const other = "0x" + "a".repeat(64) + "::coin::OTHER";
  const s = walletScreen(t);
  await s.show(read(other));
  await s.price("3");
  await s.state("over_budget");
  await s.lose("lapsed");
  assert.equal(s.text(), "3");
  await s.state("reconnecting");
  await s.lose("lapsed", other);
  assert.equal(s.text(), "null");
  await s.price("4");
  await s.state("over_budget");
  await s.lose("removed");
  assert.equal(s.text(), "null");
});

test("the board's price fills in for a coin the stream has no price for, and never replaces the stream's", () => {
  const now = 1_800_000_000_000;
  const type = `0x${"a".repeat(64)}::moon::MOON`;
  const key = coinKey(type)!;
  const wallet = { prices_as_of_ms: now - 60_000, coins: [{ coin_type: type }] } as unknown as SocialPortfolio;
  const row = { coin_type: type };
  const board = (asOfMs: number) => ({ board: { new: [row], graduating: [], graduated: [] }, nowMs: now, figuresOf: () => ({ priceUsd: "3", asOfMs: now, priceAtMs: asOfMs }) }) as unknown as Parameters<typeof boardPrices>[2];
  const none = new Map<string, number | null>();
  assert.equal(boardPrices(new Map([[key, 6]]), wallet, board(now)).get(key), 6);
  assert.equal(boardPrices(new Map([[key, null]]), wallet, board(now)).get(key), null, "a price the stream took back stays away");
  assert.equal(boardPrices(none, wallet, board(now - 10_000)).get(key), 3);
  assert.equal(boardPrices(none, wallet, board(now - 90_000)), none, "older than the wallet's own, however new its other figures");
  assert.equal(boardPrices(none, { ...wallet, prices_as_of_ms: undefined } as never, board(now - 600_000)), none, "too old to show");
});

test("a lane's price never stands in for the wallet's: a holder update dates an old market cap anew", async () => {
  const { liveFigures } = await import("../app-home-model.ts");
  const now = 1_800_000_000_000;
  const type = `0x${"a".repeat(64)}::moon::MOON`;
  const wallet = { prices_as_of_ms: now - 60_000, coins: [{ coin_type: type }] } as unknown as SocialPortfolio;
  const row = { coin_type: type, decimals: 9, price_usd: "2", price_as_of_ms: now - 200_000, live_inputs: { circulating_supply: "1000000000000", open_1h_usd: null, open_24h_usd: null, baselines_until_ms: now }, activity: { window: "24h", to_ms: now - 200_000, bought: [], sold: [], committed: [] } };
  const stat = laneStat(homeLaneStatSchema.parse({ k: 5, t: now, l: "live", m: "3000.00", c: 0, h: 21, p: 100, w: {} }))!;
  const figures = liveFigures(row as never, { stat, nowMs: now });
  assert.equal(figures.priceUsd, "3", "the board's own row shows it");
  const board = { board: { new: [row], graduating: [], graduated: [] }, nowMs: now, figuresOf: () => figures } as unknown as Parameters<typeof boardPrices>[2];
  const none = new Map<string, number | null>();
  assert.equal(boardPrices(none, wallet, board), none);
});
