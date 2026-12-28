import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { LimitOrder } from "../../launchpad/trade/orders/aftermath-orders.ts";
import type { useBoard } from "./use-board.ts";

const { document } = installTestDom("http://127.0.0.1/portfolio");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const board = await import("./use-board.ts");

type Input = Parameters<typeof useBoard>[0];
const COIN = `0x${"7".repeat(64)}::moon::MOON`;
const limit = (id: string, sui: bigint, coin = COIN) => ({
  objectId: id, allocatedCoin: { coin: SUI_COIN_TYPE, amount: sui * 1_000_000_000n }, buyCoin: { coin, amount: 1_000_000n }, currentAmountSold: 0n, currentAmountBought: 0n,
  created: { timestamp: 1 }, expiryTimestamp: Date.now() + 86_400_000, status: "Active", recipient: "0x1",
}) as unknown as LimitOrder;

async function mount(t: TestContext) {
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 503 }));
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const client = createTestQueryClient();
  let now!: ReturnType<typeof useBoard>;
  function Board(input: Input) {
    now = board.useBoard(input);
    return null;
  }
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  const render = (ids: readonly [string, bigint][], readAt: number, portfolio = {}, limits = ids.map(([id, sui]) => limit(id, sui))) => act(async () => root.render(withQueryClient(client, <Board charted={null} switching={false}
    orders={{ data: { limit: limits, dca: [] }, isError: false, dataUpdatedAt: readAt }}
    portfolio={{ state: { status: "loading" }, positions: new Set(), coins: [], suiPrice: 2, address: "0x1", summaryUpdatedAt: 0, oldPrices: new Set(), retryHoldings: () => undefined, ...portfolio } as unknown as Input["portfolio"]} />)));
  return { render, board: () => now };
}

test("an order that was cancelled leaves the total at once, which says it is not whole until the list is new", async (t) => {
  const start = Date.now();
  const { render, board: now } = await mount(t);
  const both: [string, bigint][] = [["a", 10n], ["b", 5n]];
  await render(both, start);
  assert.deepEqual([now().inOrders, now().ending], [{ usd: 30, more: false, old: false }, false]);
  const order = now().items.find(({ id }) => id === "a")!.order!;
  await act(async () => now().onEnding(order));
  assert.deepEqual([now().inOrders?.usd, now().ending], [10, true], "its money is not counted twice");
  assert.equal(now().items.length, 2, "its row stands while the list has it");
  assert.deepEqual(now().items.map((item) => [item.id, now().addsOf(item)]), [["a", null], ["b", 10]], "and adds nothing to its coin");
  await render([["b", 5n]], start + 5_000);
  assert.deepEqual([now().inOrders?.usd, now().ending], [10, true], "the wallet was not read since");
  await render([["b", 5n]], start + 5_000, { summaryUpdatedAt: start + 10_000 });
  assert.deepEqual([now().inOrders?.usd, now().ending], [10, false]);
  await render(both, Date.now() + 61_000, { summaryUpdatedAt: start + 10_000 });
  assert.deepEqual([now().inOrders?.usd, now().ending], [30, false], "a later list that still has it is believed");
});

test("coins of an earlier read are not passed off as new", async (t) => {
  const { render, board: now } = await mount(t);
  await render([], Date.now());
  assert.equal(now().coinsFailed, false);
  await render([], Date.now(), { holdingsMessage: "Positions couldn’t load." });
  assert.equal(now().coinsFailed, true);
});

test("a price that could not be read again is old for its own coin only", async (t) => {
  const { render, board: now } = await mount(t);
  const own = limit("own", 1n, listedType("BELL")), other = limit("other", 1n);
  t.mock.method(globalThis, "fetch", (url: RequestInfo | URL) => String(url).includes(encodeURIComponent(listedType("BELL"))) ? Promise.resolve(Response.json({}, { status: 503 })) : new Promise(() => undefined));
  await render([], Date.now(), {}, [own, other]);
  await waitFor(() => now().pricesFailed, "a read that failed", 10_000);
  const old = Object.fromEntries(now().items.map(({ id, order }) => [id, now().orderUnits(order!).old]));
  assert.deepEqual(old, { own: true, other: false });
});

test("the wallet is read again once money left an order, and the total is not whole until then", async (t) => {
  const { render, board: now } = await mount(t);
  let reads = 0;
  const wallet = { retryHoldings: () => { reads += 1; } };
  const listedAt = Date.now() - 6_000;
  await render([["a", 10n], ["b", 5n]], listedAt - 1_000, wallet);
  assert.equal(now().ending, false);
  await render([["a", 10n], ["b", 4n]], listedAt, wallet);
  assert.equal(now().ending, true, "a part of it was traded");
  await waitFor(() => reads === 1, "one read of the wallet");
  await render([["a", 10n], ["b", 4n]], listedAt, { ...wallet, summaryUpdatedAt: Date.now() });
  assert.equal(now().ending, false);
  await render([["c", 7n]], Date.now() + 1, { ...wallet, address: "0x2", summaryUpdatedAt: 1 });
  assert.equal(now().ending, false, "another wallet's list is not this one's with orders gone");
  assert.equal(reads, 1);
});

test("the wallet's own fresh price stands in for a market that could not be read, and is not called old", async (t) => {
  const { render, board: now } = await mount(t);
  const BELL = listedType("BELL");
  const held = { coins: [{ coin_type: BELL, symbol: "BELL", balance: "2000000000", decimals: 9, value_usd: "8.00" }] };
  const sale = { ...limit("sale", 1n, BELL), allocatedCoin: { coin: BELL, amount: 1_000_000_000n }, buyCoin: { coin: SUI_COIN_TYPE, amount: 3_000_000_000n } } as LimitOrder;
  await render([], Date.now(), held, [sale]);
  await waitFor(() => now().pricesFailed, "a read that failed", 10_000);
  const units = () => now().orderUnits(now().items.find(({ id }) => id === "sale")!.order!);
  assert.deepEqual([units().price, units().old, now().inOrders], [2, false, { usd: 4, more: false, old: false }]);
  await render([], Date.now(), { ...held, holdingsMessage: "Positions couldn’t load." }, [sale]);
  assert.deepEqual([units().price, units().old, now().inOrders?.old], [2, true, true], "an earlier wallet read is an old price, in the total too");
});

test("cash and coins are of one read: just after a sale its money is not in both", async (t) => {
  const { render, board: now } = await mount(t);
  const cash = (sui: number) => ({ sui: { units: sui, usd: sui * 2 }, usdc: { units: 0, usd: 0 } });
  const newer = { state: { status: "ready", summary: { total_usd: 100, today: null, wallet: cash(50) } } };
  const held = { coins: [{ coin_type: COIN, symbol: "MOON", balance: "2000000000", decimals: 9, value_usd: "100.00" }] };
  const all = () => now().items.map((item) => [item.kind, now().addsOf(item)]);
  await render([], Date.now(), { ...newer, ...held, coinsCash: cash(0), coinsUpdatedAt: 1 });
  assert.deepEqual(all(), [["coin", 100]], "as it was before the sale");
  await render([], Date.now(), { ...newer, coins: [], coinsCash: cash(50), coinsUpdatedAt: 2 });
  assert.deepEqual(all(), [["cash", 100]]);
});

test("a wallet whose one order just ended is waited for, and is not empty", async (t) => {
  const { render, board: now } = await mount(t);
  const listedAt = Date.now();
  await render([["a", 10n]], listedAt - 1_000);
  await render([], listedAt);
  assert.deepEqual([now().items.length, now().ending, now().coinsPending], [0, true, true]);
  await render([], listedAt, { summaryUpdatedAt: listedAt + 6_000 });
  assert.deepEqual([now().ending, now().coinsPending], [false, false]);
});

test("a small balance that the list hides is still a part of everything", async (t) => {
  const { render, board: now } = await mount(t);
  const coin = (coin_type: string, balance: string, value_usd: string) => ({ coin_type, symbol: coin_type.split("::")[2], decimals: 6, balance, value_usd });
  setShellPref("hideSmallBalances", true);
  t.after(() => setShellPref("hideSmallBalances", false));
  await render([], Date.now(), { coins: [coin(COIN, "60000000", "60.00"), coin(`0x${"8".repeat(64)}::half::HALF`, "500000", "40.00")] });
  assert.deepEqual([now().items.length, now().all.length], [1, 2]);
  assert.equal(now().all.reduce((sum, item) => sum + now().addsOf(item)!, 0), 100, "a share is one of $100, not of $60");
});

const ready = (more = {}) => ({ state: { status: "ready", summary: { total_usd: 100, today: null, wallet: { sui: { units: 50, usd: 100 }, usdc: { units: 0, usd: 0 } }, ...more } } });

test("an order counted at a price of earlier says so", async (t) => {
  const { render, board: now } = await mount(t);
  await render([["a", 10n]], Date.now());
  assert.deepEqual(now().inOrders, { usd: 20, more: false, old: false });
  await render([["a", 10n]], Date.now(), { oldPrices: new Set([SUI_COIN_TYPE]) });
  assert.deepEqual(now().inOrders, { usd: 20, more: false, old: true });
});

test("a presale without a dollar price keeps its row, and then no share is known", async (t) => {
  const { render, board: now } = await mount(t);
  const read = { coinsCash: ready().state.summary.wallet, coinsUpdatedAt: 1 };
  await render([], Date.now(), { ...ready(), ...read, coinsPresales: { usd: 0, more: false } });
  assert.deepEqual([now().items.map(({ kind }) => kind), now().whole], [["cash"], true]);
  await render([], Date.now(), { ...ready({ total_usd: null, unpriced_assets: true }), ...read, coinsPresales: { usd: 0, more: true } });
  assert.deepEqual([now().items.map((item) => [item.kind, now().valueOf(item)]), now().whole], [[["cash", 100], ["presale", null]], false]);
  await render([], Date.now(), { ...ready({ total_usd: null, unpriced_assets: true }), ...read, coinsPresales: { usd: 30, more: true } });
  assert.deepEqual(now().items.map((item) => [now().valueOf(item), now().hasMore(item)]), [[100, false], [30, true]], "what is known of it stays");
});

test("money that went into a presale is not in the cash too", async (t) => {
  const { render, board: now } = await mount(t);
  const newer = ready({ breakdown: { coins: 40, committed: 60, claimable: 0 } });
  await render([], Date.now(), { ...newer, coinsCash: ready().state.summary.wallet, coinsPresales: { usd: 0, more: false }, coinsUpdatedAt: 1 });
  assert.deepEqual(now().items.map((item) => [item.kind, now().valueOf(item)]), [["cash", 100]], "as it was, until the full read is new");
});

test("no share is known while the coins, or the orders, could not be read", async (t) => {
  const { render, board: now } = await mount(t);
  const whole = async (portfolio = {}, limits?: LimitOrder[] | null) => { await render([], Date.now(), { ...ready(), ...portfolio }, limits as LimitOrder[]); return now().whole; };
  assert.equal(await whole(), true);
  assert.equal(await whole({ coins: null, positions: "unavailable" }), false, "the total is of a read that knew them");
  assert.equal(await whole({ coins: null, positions: "pending" }), false);
  assert.equal(await whole({ holdingsMessage: "Positions couldn’t load." }), false, "the coins are of an earlier read than the total");
  assert.equal(await whole({}, null), false, "the limits are locked");
});
