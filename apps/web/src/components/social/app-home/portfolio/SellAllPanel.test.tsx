import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import type { TradeRouteAnswer, TradeRouteRequest } from "@blast/core/modules/social/trades/cetus-route.ts";
import { SOCIAL_TRADE_BASE_COINS, type SocialTradeQuoteRequest } from "@blast/core/web/contracts/trades.ts";
import type { SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { batchWorld, RAN_WELL } from "../../../../../test/fixtures/social/trade/batch-fixtures.ts";
import type { MarketStreamListener } from "#web/components/launchpad/market-stream-hub.ts";
import { installTransactionDelay, type DelayedTransaction } from "../../transaction-delay.ts";
import type { TradeKit } from "../../trade/trade-kit.ts";
import type { SellAllCoin, SellAllSource } from "./sell-all-model.ts";
import type { ManySale } from "./use-portfolio-sales.tsx";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { environmentManager } = await import("@tanstack/react-query");
const { MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { ShellPortfolioProvider } = await import("#web/components/social/shell-portfolio-context.tsx");
const { NO_SHELL_PORTFOLIO } = await import("#web/components/social/shell-portfolio-context-model.ts");
const { FeedOverlaysProvider } = await import("../../feed-ui/shell-bridge.tsx");
const { priceQuery } = await import("../../prices/price-client.ts");
const { useQuoteUsdState } = await import("../../prices/use-quote-usd.ts");
const { SellAllFigure, SellAllPanel } = await import("./SellAllPanel.tsx");
const { usePortfolioSales } = await import("./use-portfolio-sales.tsx");
const { toast } = await import("sonner");

/** The list as its page shows it: it hears of its own sale. */
const OnPage = (props: Omit<Parameters<typeof SellAllPanel>[0], "running">) => <SellAllPanel {...props} running={usePortfolioSales().manySale} />;
const { saveSentTrade } = await import("../../trade/sent-trades.ts");

// The query code was loaded before the test's page, and sets no repeat on a server.
environmentManager.setIsServer(() => false);

const WALLET = `0x${"a1".repeat(32)}`;
const coin = (index: number, presaleId: string | null = null): SellAllCoin => ({
  coinType: `0xa${index.toString(16)}::coin::C${index}`, symbol: `C${index}`, name: `C${index}`, icon: null, presaleId, decimals: 9, atoms: "1000", balance: "1000", usd: 40, verified: false,
});

/** Cetus' answer: the whole amount for `out` of the payout coin. */
function routed({ from, target, amount }: TradeRouteRequest, out: bigint): TradeRouteAnswer {
  const path = { poolId: "0x1", provider: "CETUS", direction: true, from, target, feeRate: "0.0025", amountIn: amount, amountOut: out, publishedAt: "0x2" };
  return { status: "route", route: { requestId: "r", amountIn: amount, amountOut: out, paths: [path], aggregatorPackage: "0x3", deviationRatio: "0", blastFee: 0n } } as TradeRouteAnswer;
}

/** A wallet's coins, on the button and in the list, with the browser's routes and our server's quotes counted. */
function shelf(t: TestContext, coins: readonly SellAllCoin[], route: (request: TradeRouteRequest) => TradeRouteAnswer, payout: SellAllSource["payout"] = "usdc", decimals = 6, answer?: (signal: AbortSignal) => Promise<unknown> | null) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.now() });
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const routes: string[] = [];
  const served: string[] = [];
  const plans: string[] = [];
  const world = batchWorld(WALLET);
  const kit = {
    batch: async () => world.deps,
    route: async (request: TradeRouteRequest) => { routes.push(request.from); return route(request); },
    quote: async ({ in_coin }: SocialTradeQuoteRequest, signal: AbortSignal) => { served.push(in_coin); const other = await answer?.(signal); if (other) return other; return { status: "ok", quote: { amount_out: served.length > 1 && coins.length === 1 ? `41${"0".repeat(decimals)}` : `39${"0".repeat(decimals)}`, price_impact_bps: 20, unavailable_reason: null } }; },
  } as unknown as TradeKit;
  const source: SellAllSource = {
    address: WALLET, owner: `account:${WALLET}`, readAt: 1, hidden: false, payout, slippageBps: 100, coins,
    plan: async (type) => { plans.push(type); return { route: "swap" }; }, known: () => ({ route: "swap" }),
  };
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  });
  const pass = async (ms: number) => {
    for (let left = ms; ; left -= 1_000) {
      await act(async () => {
        for (let turn = 0; turn < 40; turn += 1) await new Promise((resolve) => setImmediate(resolve));
        if (left > 0) t.mock.timers.tick(Math.min(1_000, left));
      });
      if (left <= 0) return;
    }
  };
  const show = async (part: "button" | "list" | "page" | "none", running: ManySale | null = null) => {
    await act(async () => root.render(
      <QueryProvider client={client}><ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}><FeedOverlaysProvider value={{ tradeKit: kit }}>
        {part === "button" ? <SellAllFigure source={source} /> : null}
        {part === "list" ? <SellAllPanel live onBack={() => undefined} payout={payout} phone={false} running={running} source={source} /> : null}
        {part === "page" ? <OnPage live onBack={() => undefined} payout={payout} phone={false} source={source} /> : null}
      </FeedOverlaysProvider></ShellPortfolioProvider></QueryProvider>,
    ));
    await pass(5_000);
  };
  return { client, container, routes, served, plans, world, pass, show };
}

test("40 coins only our server can route: none is asked for behind the button, and each once while the list is open", async (t) => {
  // Half are presale coins, whose pool may be one the browser cannot route through; half have no route at Cetus.
  const coins = Array.from({ length: 40 }, (_, index) => coin(index + 1, index % 2 ? "sale" : null));
  const { container, served, plans, pass, show } = shelf(t, coins, () => ({ status: "no_route" }));
  await show("button");
  await pass(60_000);
  assert.deepEqual([served, plans], [[], []]);

  await show("list");
  assert.deepEqual([...served].sort(), coins.map(({ coinType }) => coinType).sort());
  assert.equal(container.querySelectorAll('[role="checkbox"][aria-checked="true"]').length, 40, "they can still be sold");
  await pass(65_000);
  assert.equal(served.length, 40, "two repeats later");
});

// This fails if a returning tab judges a sale's price against the payout coin's rate from before it was away.
test("the list asks for no price while the payout coin's rate is from before the tab was away", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  t.after(() => original ? Object.defineProperty(globalThis, "WebSocket", original) : Reflect.deleteProperty(globalThis, "WebSocket"));
  let stream: MarketStreamListener | undefined;
  t.mock.method(MarketStreamHub.prototype, "subscribe", ({ priceCoins, listener }: { priceCoins?: readonly string[]; listener: MarketStreamListener }) => {
    if (priceCoins?.length) stream = listener;
    return { state: () => "live", ready: () => true, stop: () => undefined };
  });
  const { routes, container, show, pass } = shelf(t, [coin(1)], (request) => routed(request, 13_000_000_000n), "sui");
  const price = () => ({ checkpoint: 1, checkpoint_ms: Date.now(), prices: [{ coin_type: SOCIAL_TRADE_BASE_COINS.sui, usd_price: "3", as_of_ms: Date.now(), fresh_until_ms: Date.now() + 60_000 }] });
  // The page behind the list already follows the rate.
  function PageRate() { useQuoteUsdState(SOCIAL_TRADE_BASE_COINS.sui, { live: true }); return null; }
  const page = createRoot(document.createElement("div"));
  const pageClient = createTestQueryClient();
  t.after(async () => { await act(async () => page.unmount()); pageClient.clear(); });
  await act(async () => page.render(<QueryProvider client={pageClient}><PageRate /></QueryProvider>));
  assert.ok(stream);
  await act(async () => { stream!.prices?.(price()); stream!.state("live"); stream!.state("paused"); stream!.state("connecting"); });
  await show("list");
  assert.equal(routes.length, 0);
  await act(async () => { stream!.prices?.(price()); stream!.state("live"); });
  await pass(1_000);
  assert.ok(routes.length > 0);
  const waits = () => container.querySelector("[data-trade]")?.getAttribute("aria-busy") === "true";
  assert.equal(waits(), false);
  await act(async () => { stream!.state("paused"); stream!.state("connecting"); });
  assert.equal(waits(), true, "nor can a price already read be sold at");
  await act(async () => stream!.state("live"));
  assert.equal(waits(), false);
  // A rate with no end time of its own, and then nothing: neither the stream nor the read answers again.
  await act(async () => { stream!.prices?.({ checkpoint: 2, prices: [{ coin_type: SOCIAL_TRADE_BASE_COINS.sui, usd_price: "3", as_of_ms: Date.now() }] }); stream!.state("reconnecting"); });
  await pass(121_000);
  assert.equal(waits(), true, "the rate is too old");
  await pass(35_000);
  assert.equal(waits(), false, "a rate that never comes does not stop the sale for good");
  assert.equal(container.querySelector('[role="checkbox"]')?.getAttribute("aria-checked"), "false", "but no coin sells unless the trader ticks it");
  assert.match(container.textContent ?? "", /Value unknown/);
});

// Fails if a price judged without the payout coin's dollar rate stands once the rate is known: the coin sells at any loss.
test("a coin priced before the payout coin's rate was known is judged again once it is", async (t) => {
  // 13 SUI is $39 of the coin's $40; 5 SUI is $15.
  const { client, container, routes, show, pass } = shelf(t, [coin(1), coin(2)], (request) => routed(request, request.from === coin(1).coinType ? 13_000_000_000n : 5_000_000_000n), "sui");
  const boxes = () => [...container.querySelectorAll('[role="checkbox"]')].map((box) => box.getAttribute("aria-checked"));
  const key = priceQuery({ kind: "coin", id: SOCIAL_TRADE_BASE_COINS.sui, window: "1h" }).queryKey;
  const rate = () => act(async () => { await client.cancelQueries({ queryKey: key }); client.setQueryData(key, { price_usd: "3", price_as_of_ms: Date.now(), points: [] } as unknown as SocialPriceHistory); });
  await show("button");
  assert.deepEqual([container.textContent, routes.length], ["", 0], "no rate, no dollars, so nothing is asked for them");
  await rate();
  await pass(5_000);
  assert.deepEqual([container.textContent, routes.length], [" for ~$39", 2], "the one that loses too much stays out");
  await act(async () => { await client.invalidateQueries({ queryKey: key, refetchType: "none" }); });
  await pass(5_000);
  assert.deepEqual([container.textContent, routes.length], ["", 2], "without the rate the list ticks neither, so the button promises nothing");

  // A list that opens without a rate cannot say what a sale loses, so it sells nothing by itself.
  await show("list");
  assert.deepEqual(boxes(), ["false", "false"]);
  assert.equal(container.textContent?.match(/Value unknown/g)?.length, 2);
  // The trader ticks the second one all the same: the rate changes what its row says, never the tick.
  await act(async () => container.querySelectorAll<HTMLElement>('[role="checkbox"]')[1]!.click());
  assert.deepEqual(boxes(), ["false", "true"]);
  await rate();
  await pass(2_000);
  assert.doesNotMatch(container.textContent ?? "", /Value unknown/);
  assert.deepEqual(boxes(), ["false", "true"]);
  assert.match(container.textContent ?? "", /13 SUI\$39.*5 SUI−62\.5% of its value/);
});

test("without a dollar rate dust still sells and is asked for once, and a coin of unknown worth is no dust", async (t) => {
  const { client, container, routes, show, pass } = shelf(t, [{ ...coin(1), usd: 0.05 }, { ...coin(2), usd: null }], (request) => routed(request, 16_000_000n), "sui");
  const boxes = () => [...container.querySelectorAll('[role="checkbox"]')].map((box) => box.getAttribute("aria-checked"));
  const dustAsks = () => routes.filter((from) => from === coin(1).coinType).length;
  await show("list");
  assert.deepEqual([boxes(), dustAsks()], [["true", "false"], 1]);
  assert.match(container.textContent ?? "", /C2.*Value unknown/);
  await act(async () => { client.setQueryData(priceQuery({ kind: "coin", id: SOCIAL_TRADE_BASE_COINS.sui, window: "1h" }).queryKey, { price_usd: "3", price_as_of_ms: Date.now(), points: [] } as unknown as SocialPriceHistory); });
  await pass(2_000);
  assert.deepEqual([boxes()[0], dustAsks()], ["true", 1]);
});

// Fails if a coin without a dollar value is ticked for the trader, or one press cannot tick and clear them all.
test("coins nobody prices wait for one press that ticks them all, and nothing else changes with it", async (t) => {
  const coins = [coin(1), { ...coin(2), usd: null }, { ...coin(3), usd: null }, { ...coin(4), usd: 100 }];
  const { container, pass, show } = shelf(t, coins, (request) => routed(request, 39_000_000n));
  // The coins with a value first, then the ones that stay, as the list draws them.
  const boxes = () => [...container.querySelectorAll('[role="checkbox"]')].map((box) => `${box.textContent?.match(/C\d/)?.[0]} ${box.getAttribute("aria-checked")}`);
  const control = () => [...container.querySelectorAll("button")].find(({ textContent }) => textContent?.includes("unknown value"));
  await show("list");
  assert.deepEqual(boxes(), ["C1 true", "C2 false", "C3 false", "C4 false"]);
  assert.equal(control()?.textContent, "Select 2 with unknown value");
  await act(async () => container.querySelectorAll<HTMLElement>('[role="checkbox"]')[1]!.click());
  assert.equal(control()?.textContent, "Select 2 with unknown value", "one of the two is ticked");
  await act(async () => control()!.click());
  assert.deepEqual(boxes(), ["C1 true", "C2 true", "C3 true", "C4 false"]);
  await pass(31_000);
  assert.deepEqual(boxes(), ["C1 true", "C2 true", "C3 true", "C4 false"], "a new price takes no tick away");
  assert.equal(control()?.textContent, "Clear 2 with unknown value");
  await act(async () => control()!.click());
  assert.deepEqual(boxes(), ["C1 true", "C2 false", "C3 false", "C4 false"]);
});

// Fails if a press that began on "Clear" ticks coins whose value went away before it lifted.
test("a press does nothing once the coins it names have changed", async (t) => {
  const coins = [{ ...coin(1), usd: null as number | null }, coin(2)];
  const { container, pass, show } = shelf(t, coins, (request) => routed(request, 39_000_000n));
  const boxes = () => [...container.querySelectorAll('[role="checkbox"]')].map((box) => `${box.textContent?.match(/C\d/)?.[0]} ${box.getAttribute("aria-checked")}`).sort();
  const control = () => [...container.querySelectorAll("button")].find(({ textContent }) => textContent?.includes("unknown value"))!;
  await show("list");
  await act(async () => control().click());
  assert.equal(control().textContent, "Clear 1 with unknown value");
  const button = control();
  const key = (type: string, name: string) => act(async () => { button.dispatchEvent(new window.KeyboardEvent(type, { key: name, bubbles: true })); });
  await key("keydown", " ");
  coins[1] = { ...coin(2), usd: null };
  await show("list");
  assert.equal(control().textContent, "Select 2 with unknown value");
  assert.equal(control(), button);
  await key("keydown", "Shift");
  await key("keyup", " ");
  await act(async () => button.click());
  assert.deepEqual(boxes(), ["C1 true", "C2 false"]);
  await pass(1_000);
  await act(async () => button.click());
  assert.deepEqual(boxes(), ["C1 true", "C2 true"], "the next press is a new one");
});

// Fails if every open list asks our server for all its coins again when a value goes away.
test("our server is not asked again for a coin that loses its value, and the coin loses its tick", async (t) => {
  const coins = [coin(1)];
  const { container, served, show } = shelf(t, coins, () => ({ status: "no_route" }));
  await show("list");
  assert.equal(served.length, 1);
  assert.equal(container.querySelector('[role="checkbox"]')?.getAttribute("aria-checked"), "true");
  coins[0] = { ...coin(1), usd: null };
  await show("list");
  assert.equal(served.length, 1);
  assert.equal(container.querySelector('[role="checkbox"]')?.getAttribute("aria-checked"), "false");
  assert.match(container.textContent ?? "", /39 USDC.*Value unknown/);
  coins[0] = coin(1);
  await show("list");
  assert.equal(container.querySelector('[role="checkbox"]')?.getAttribute("aria-checked"), "false", "only the trader ticks it again");
});

// Fails if a price a sale refused comes back when the coin's value goes away again, or a loss measured by a value that is gone stays on the row.
test("a price carried past a lost value brings back no refused price and no old loss", async (t) => {
  const coins = [{ ...coin(1), usd: 100 }];
  const { container, served, world, pass, show } = shelf(t, coins, () => ({ status: "no_route" }));
  const box = () => container.querySelector<HTMLElement>('[role="checkbox"]')!;
  const value = async (usd: number | null) => { coins[0] = { ...coin(1), usd } as typeof coins[0]; await show("list"); };
  await show("list");
  assert.match(container.textContent ?? "", /−61% of its value/);
  await value(null);
  await act(async () => box().click());
  assert.doesNotMatch(container.textContent ?? "", /−61%/, "39 of a value nobody knows now");
  await value(100);
  world.answer = (build) => ({ ...build, trades: [], transaction: null, left_out: build.trades.map(({ coin_type }) => ({ coin_type, reason: "price_moved" })) });
  await act(async () => [...container.querySelectorAll("button")].find(({ textContent }) => textContent?.includes("Sell 1 coin"))!.click());
  await pass(3_000);
  assert.equal(served.length, 2, "the refused price is asked for again");
  const refused = served.length;
  await value(null);
  assert.equal(served.length, refused);
  assert.match(container.textContent ?? "", /41 USDC/, "the newer price, not the refused one");
});

// Fails if a coin our server priced stays ticked at the loss it had before SUI alone fell.
test("a price is asked for again when SUI falls under it, and the sale waits meanwhile", async (t) => {
  // 39 SUI at $1 is $39 of the coin's $40; at $0.60 it is $23.40.
  const { client, container, served, pass, show } = shelf(t, [coin(1), { ...coin(2), usd: 39.5 }], () => ({ status: "no_route" }), "sui", 9);
  const key = priceQuery({ kind: "coin", id: SOCIAL_TRADE_BASE_COINS.sui, window: "1h" }).queryKey;
  const rate = (price_usd: string) => act(async () => { await client.cancelQueries({ queryKey: key }); client.setQueryData(key, { price_usd, price_as_of_ms: Date.now(), points: [] } as unknown as SocialPriceHistory); });
  const ticks = () => [...container.querySelectorAll('[role="checkbox"]')].map((box) => box.getAttribute("aria-checked"));
  await rate("1");
  await show("list");
  await rate("1");
  await pass(0);
  assert.deepEqual([served.length, ticks()], [2, ["true", "true"]]);
  await rate("0.99");
  await pass(2_000);
  assert.equal(served.length, 2, "a small move asks for nothing");
  await rate("0.6");
  await pass(100);
  assert.deepEqual([served.length, ticks()], [2, ["true", "true"]]);
  assert.equal(container.querySelector("[data-trade]")?.getAttribute("aria-busy"), "true", "nothing sells at the old price");
  await pass(1_100);
  assert.equal(served.length, 4);
  assert.deepEqual(ticks(), ["false", "false"]);
  assert.match(container.textContent ?? "", /−41\.5% of its value/);
});

// Fails if a small fall of SUI leaves a coin ticked past the loss a coin may have and stay ticked.
test("a small fall of SUI that takes a coin past the loss limit asks again", async (t) => {
  // 39 SUI at $1 is 9.3% under the coin's $43; at $0.98 it is 11.1% under it.
  const { client, container, served, pass, show } = shelf(t, [{ ...coin(1), usd: 43 }, coin(2)], () => ({ status: "no_route" }), "sui", 9);
  const key = priceQuery({ kind: "coin", id: SOCIAL_TRADE_BASE_COINS.sui, window: "1h" }).queryKey;
  const rate = (price_usd: string) => act(async () => { await client.cancelQueries({ queryKey: key }); client.setQueryData(key, { price_usd, price_as_of_ms: Date.now(), points: [] } as unknown as SocialPriceHistory); });
  const ticks = () => [...container.querySelectorAll('[role="checkbox"]')].map((box) => box.getAttribute("aria-checked"));
  await rate("1");
  await show("list");
  await rate("1");
  await pass(0);
  assert.deepEqual([served.length, ticks()], [2, ["true", "true"]]);
  await rate("0.98");
  await pass(100);
  await pass(1_100);
  assert.deepEqual([served.length, ticks()], [3, ["false", "true"]]);
});

// Fails if a price our server never answers keeps its request open after the list gave up on it.
test("a price that takes too long is dropped", async (t) => {
  // The oldest browsers we support have none.
  t.mock.method(AbortSignal, "any", () => assert.fail("prices must work without AbortSignal.any"));
  const signals: AbortSignal[] = [];
  const { show, pass } = shelf(t, [coin(1)], () => ({ status: "no_route" }), "usdc", 6, (signal) => { signals.push(signal); return new Promise(() => undefined); });
  await show("list");
  assert.deepEqual(signals.map(({ aborted }) => aborted), [false]);
  await pass(12_000);
  assert.deepEqual(signals.map(({ aborted }) => aborted), [true]);
});

// Fails if a coin whose first judged price is still on its way is ticked meanwhile, or ticks itself after the trader chose.
test("a coin waits unticked for its first judged price, and stays so once the trader chooses", async (t) => {
  const coins: SellAllCoin[] = [coin(1), { ...coin(2), usd: null }];
  let answers = true;
  const { container, pass, show } = shelf(t, coins, () => ({ status: "no_route" }), "usdc", 6, () => answers ? null : new Promise((resolve) => { late = resolve; }));
  let late: ((answer: null) => void) | undefined;
  const boxes = () => [...container.querySelectorAll<HTMLElement>('[role="checkbox"]')];
  const ticks = () => boxes().map((box) => box.getAttribute("aria-checked"));
  await show("list");
  assert.deepEqual(ticks(), ["true", "false"]);
  answers = false;
  coins[1] = coin(2);
  await show("list");
  assert.ok(late, "its price is asked for again");
  assert.deepEqual(ticks(), ["true", "false"]);
  await act(async () => boxes()[0]!.click());
  late(null);
  await pass(1_000);
  assert.deepEqual(ticks(), ["false", "false"]);
});

// Fails if a coin nobody valued is ticked while its price is slow, or one a running sale left out ticks itself after it.
test("a coin without a value opens unticked, and one a sale left out stays so", async (t) => {
  const coins: SellAllCoin[] = [coin(1), { ...coin(2), usd: null }];
  const { container, pass, show } = shelf(t, coins, () => ({ status: "no_route" }), "usdc", 6, () => slow ? new Promise(() => undefined) : null);
  let slow = true;
  const ticks = () => [...container.querySelectorAll('[role="checkbox"]')].map((box) => box.getAttribute("aria-checked"));
  await show("list");
  assert.deepEqual(ticks(), ["true", "false"], "its price is not in yet");
  await show("none");
  slow = false;
  await show("list", { id: "s", coins: [coin(1).coinType], step: null } as unknown as ManySale);
  await show("list");
  coins[1] = coin(2);
  await show("list");
  await pass(1_000);
  assert.equal(ticks().at(-1), "false");
});

// Fails if a coin of a sale that was called off ticks itself again after it lost its value.
test("a coin of a sale opened again and called off does not tick itself once it lost its value", async (t) => {
  const coins: SellAllCoin[] = [coin(1), coin(2)];
  const { container, show } = shelf(t, coins, () => ({ status: "no_route" }));
  const ticks = () => [...container.querySelectorAll('[role="checkbox"]')].map((box) => box.getAttribute("aria-checked"));
  await show("list", { id: "s", coins: coins.map(({ coinType }) => coinType), step: null } as unknown as ManySale);
  coins[1] = { ...coin(2), usd: null };
  await show("list");
  assert.deepEqual(ticks(), ["true", "false"]);
  coins[1] = coin(2);
  await show("list");
  assert.deepEqual(ticks(), ["true", "false"]);
});

// Fails if a coin a sale kept takes with it that the trader had chosen, so that a later coin ticks itself.
test("a coin that comes after a sale kept the trader's only pick is not ticked by itself", async (t) => {
  const coins: SellAllCoin[] = [{ ...coin(1), usd: null }];
  const { container, world, pass, show } = shelf(t, coins, () => ({ status: "no_route" }));
  world.answer = (build) => ({ ...build, trades: [], transaction: null, left_out: build.trades.map(({ coin_type }) => ({ coin_type, reason: "try_again" })) });
  const boxes = () => [...container.querySelectorAll<HTMLElement>('[role="checkbox"]')];
  await show("list");
  await act(async () => boxes()[0]!.click());
  await act(async () => container.querySelector<HTMLButtonElement>("[data-trade]")!.click());
  await pass(1_000);
  assert.deepEqual(boxes().map((box) => box.getAttribute("aria-checked")), ["false"], "the sale kept it");
  coins.push({ ...coin(2), usd: null });
  await show("list");
  coins[1] = coin(2);
  await show("list");
  assert.deepEqual(boxes().map((box) => box.getAttribute("aria-checked")), ["false", "false"]);
});

// Fails if a coin that comes after a sale was called off joins the next one by itself.
test("a coin that comes after a sale is not ticked once its value is in", async (t) => {
  const coins: SellAllCoin[] = [coin(1)];
  const { container, show } = shelf(t, coins, () => ({ status: "no_route" }));
  const ticks = () => [...container.querySelectorAll('[role="checkbox"]')].map((box) => box.getAttribute("aria-checked"));
  await show("list");
  await show("list", { id: "s", coins: [coin(1).coinType], step: null } as unknown as ManySale);
  await show("list");
  coins.push({ ...coin(2), usd: null });
  await show("list");
  coins[1] = coin(2);
  await show("list");
  assert.deepEqual(ticks(), ["true", "false"]);
});

// Fails if a press on Sell goes through although another ticked coin came and went, its price still being read.
test("a press on Sell does nothing once a coin with no price yet was ticked under it", async (t) => {
  let slow = false;
  const coins: SellAllCoin[] = [coin(1), coin(2)];
  const { container, world, pass, show } = shelf(t, coins, () => ({ status: "no_route" }), "usdc", 6, () => slow ? new Promise(() => undefined) : null);
  let builds = 0;
  world.answer = (build) => { builds += 1; return { ...build, trades: [], transaction: null, left_out: [] }; };
  await show("list");
  const [, second] = coins;
  coins.pop();
  await show("list");
  const button = container.querySelector<HTMLButtonElement>("[data-trade]")!;
  const key = (type: string) => act(async () => { button.dispatchEvent(new window.KeyboardEvent(type, { key: " ", bubbles: true })); });
  await key("keydown");
  slow = true;
  coins.push({ ...second!, atoms: "2000", balance: "2000" });
  await show("list");
  assert.match(button.textContent ?? "", /Sell 2 coins/);
  coins.pop();
  await show("list");
  await key("keyup");
  await act(async () => button.click());
  await pass(1_000);
  assert.equal(builds, 0);
});

// Fails if one refusal by a busy server leaves a coin it had priced without a price until the list is opened again.
test("a coin whose new price our server refuses once is asked for again", async (t) => {
  let busy = false;
  const { client, container, served, pass, show } = shelf(t, [{ ...coin(1), usd: 43 }, coin(2)], () => ({ status: "no_route" }), "sui", 9, () => busy ? Promise.resolve({ status: "error" }) : null);
  const key = priceQuery({ kind: "coin", id: SOCIAL_TRADE_BASE_COINS.sui, window: "1h" }).queryKey;
  const rate = (price_usd: string) => act(async () => { await client.cancelQueries({ queryKey: key }); client.setQueryData(key, { price_usd, price_as_of_ms: Date.now(), points: [] } as unknown as SocialPriceHistory); });
  await rate("1");
  await show("list");
  await rate("1");
  await pass(0);
  busy = true;
  await rate("0.98");
  await pass(100);
  await pass(2_000);
  assert.match(container.textContent ?? "", /No price/);
  // The mocked clock repeats a request that real timers do not, so the query itself says whether it is asked again.
  assert.ok(client.getQueryCache().getAll().some(({ state }) => state.status === "error" && (state.data as { status?: string } | undefined)?.status === "priced"));
  busy = false;
  const before = served.length;
  // The rate stays fresh meanwhile.
  for (let second = 0; second < 30; second += 1) { await rate("0.98"); await pass(1_000); }
  assert.ok(served.length > before);
  assert.doesNotMatch(container.textContent ?? "", /No price/);
});

// Fails if a press on Sell goes through although another coin was ticked and lost its tick again before it lifted.
test("a press on Sell does nothing once the ticks changed under it, even if they changed back", async (t) => {
  const coins: SellAllCoin[] = [coin(1), { ...coin(2), usd: null }];
  const { container, world, pass, show } = shelf(t, coins, () => ({ status: "no_route" }));
  let builds = 0;
  world.answer = (build) => { builds += 1; return { ...build, trades: [], transaction: null, left_out: build.trades.map(({ coin_type }) => ({ coin_type, reason: "price_moved" })) }; };
  await show("list");
  const button = container.querySelector<HTMLButtonElement>("[data-trade]")!;
  const key = (type: string) => act(async () => { button.dispatchEvent(new window.KeyboardEvent(type, { key: " ", bubbles: true })); });
  const ticks = () => [...container.querySelectorAll('[role="checkbox"]')].map((box) => box.getAttribute("aria-checked"));
  await key("keydown");
  coins[1] = coin(2);
  await show("list");
  assert.deepEqual(ticks(), ["true", "true"]);
  coins[1] = { ...coin(2), usd: null };
  await show("list");
  assert.deepEqual(ticks(), ["true", "false"]);
  await key("keyup");
  await act(async () => button.click());
  await pass(1_000);
  assert.equal(builds, 0);
  await act(async () => button.click());
  await pass(1_000);
  assert.equal(builds, 1, "the next press sells");
});

// Fails if a coin whose new price never comes keeps the others from being sold.
test("a price that cannot be read again leaves the sale to the other coins", async (t) => {
  const { client, container, pass, show } = shelf(t, [{ ...coin(1), usd: 43 }, coin(2)], () => ({ status: "no_route" }), "sui", 9, () => stuck ? new Promise(() => undefined) : null);
  let stuck = false;
  const key = priceQuery({ kind: "coin", id: SOCIAL_TRADE_BASE_COINS.sui, window: "1h" }).queryKey;
  const rate = (price_usd: string) => act(async () => { await client.cancelQueries({ queryKey: key }); client.setQueryData(key, { price_usd, price_as_of_ms: Date.now(), points: [] } as unknown as SocialPriceHistory); });
  await rate("1");
  await show("list");
  await rate("1");
  await pass(0);
  stuck = true;
  await rate("0.98");
  await pass(100);
  for (let second = 0; second < 15; second += 1) { await rate("0.98"); await pass(1_000); }
  assert.match(container.textContent ?? "", /No price/);
  assert.match(container.textContent ?? "", /Sell 1 coin/);
  assert.notEqual(container.querySelector("[data-trade]")?.getAttribute("aria-busy"), "true");
});

// Fails if a list opened before SUI's rate leaves every coin to be ticked by hand, or ticks more once the trader chose some.
for (const chose of [false, true]) test(`coins of a list opened before the rate ${chose ? "stay as the trader set them" : "are ticked"} once it is known`, async (t) => {
  // At $1 each pays $39: of $40 it is ticked, and of $80 it loses too much.
  const { client, container, pass, show } = shelf(t, [coin(1), coin(2), { ...coin(3), usd: 80 }], () => ({ status: "no_route" }), "sui", 9);
  const boxes = () => [...container.querySelectorAll<HTMLElement>('[role="checkbox"]')];
  const ticks = () => boxes().map((box) => box.getAttribute("aria-checked"));
  await show("list");
  assert.deepEqual(ticks(), ["false", "false", "false"]);
  assert.match(container.textContent ?? "", /Select 3 with unknown value/);
  if (chose) await act(async () => boxes()[1]!.click());
  await act(async () => { client.setQueryData(priceQuery({ kind: "coin", id: SOCIAL_TRADE_BASE_COINS.sui, window: "1h" }).queryKey, { price_usd: "1", price_as_of_ms: Date.now(), points: [] } as unknown as SocialPriceHistory); });
  await pass(100);
  await pass(2_000);
  assert.deepEqual(ticks(), chose ? ["false", "true", "false"] : ["true", "true", "false"]);
  assert.doesNotMatch(container.textContent ?? "", /unknown value/);
});

// Fails if dust our server priced without a rate keeps "Value unknown" after it is worth more and the rate is known.
test("dust priced without a rate is priced again once it is dust no more", async (t) => {
  const coins = [{ ...coin(1), usd: 0.05 }];
  const { client, container, served, show } = shelf(t, coins, () => ({ status: "no_route" }), "sui");
  await show("list");
  assert.equal(served.length, 1);
  coins[0] = { ...coin(1), usd: 0.2 };
  await act(async () => { client.setQueryData(priceQuery({ kind: "coin", id: SOCIAL_TRADE_BASE_COINS.sui, window: "1h" }).queryKey, { price_usd: "5", price_as_of_ms: Date.now(), points: [] } as unknown as SocialPriceHistory); });
  await show("list");
  assert.equal(served.length, 2);
  assert.doesNotMatch(container.textContent ?? "", /Value unknown/);
});

test("a wallet whose coins all have a value has no such press", async (t) => {
  const { container, show } = shelf(t, [coin(1), { ...coin(2), usd: 100 }], (request) => routed(request, 39_000_000n));
  await show("list");
  assert.match(container.textContent ?? "", /Kept/);
  assert.doesNotMatch(container.textContent ?? "", /unknown value/);
});

test("a coin that lost its tick to its price stays unticked when the price comes back, until the trader ticks it", async (t) => {
  let out = 39_000_000n;
  const { container, routes, pass, show } = shelf(t, [coin(1)], (request) => routed(request, out));
  const box = () => container.querySelector<HTMLElement>('[role="checkbox"]')!;
  const again = async (next: bigint) => {
    out = next;
    const asked = routes.length;
    await pass(31_000);
    assert.ok(routes.length > asked, "the list reads its prices again");
  };
  await show("list");
  assert.equal(box().getAttribute("aria-checked"), "true");
  await again(20_000_000n);
  assert.equal(box().getAttribute("aria-checked"), "false");
  assert.match(container.textContent ?? "", /−50% of its value/);
  await again(39_000_000n);
  assert.equal(box().getAttribute("aria-checked"), "false");
  await act(async () => box().click());
  assert.equal(box().getAttribute("aria-checked"), "true");
});

test("a coin the sale kept for its price is asked for once more, and waits for the trader at the new one", async (t) => {
  const { container, served, world, pass, show } = shelf(t, [coin(1)], () => ({ status: "no_route" }));
  world.answer = (build) => ({ ...build, trades: [], transaction: null, left_out: build.trades.map(({ coin_type }) => ({ coin_type, reason: "price_moved" })) });
  await show("list");
  assert.equal(served.length, 1);
  const sell = [...container.querySelectorAll("button")].find(({ textContent }) => textContent?.includes("Sell 1 coin"));
  await act(async () => sell!.click());
  await pass(3_000);
  assert.equal(world.requests.length, 1);
  assert.equal(served.length, 2);
  assert.equal(container.querySelector('[role="checkbox"]')?.getAttribute("aria-checked"), "false");
  assert.match(container.textContent ?? "", /Price moved/);
});

test("a sale that brings less than a dollar says its cents on the button and beside its SUI", async (t) => {
  const { client, container, show } = shelf(t, [{ ...coin(1), usd: 0.95 }], (request) => routed(request, 1_020_000_000n), "sui");
  const now = Date.now();
  client.setQueryData(priceQuery({ kind: "coin", id: SOCIAL_TRADE_BASE_COINS.sui, window: "1h" }).queryKey, { price_usd: "0.9", price_as_of_ms: now, points: [] } as unknown as SocialPriceHistory);
  await show("button");
  assert.equal(container.textContent, " for ~$0.91");
  await show("list");
  assert.match(container.textContent ?? "", /You get~\$0\.91 · 1\.02 SUI/);
});

test("200 coins of dust: the button asks for none, the list once each, and again only for one a sale kept", async (t) => {
  const coins = Array.from({ length: 200 }, (_, index) => ({ ...coin(index + 1), usd: 0.05 }));
  const { container, routes, world, pass, show } = shelf(t, coins, (request) => routed(request, 30_000n));
  await show("button");
  assert.deepEqual([routes, container.textContent], [[], ""]);
  await show("list");
  await pass(65_000);
  assert.equal(routes.length, 200);
  world.answer = (build) => ({ ...build, trades: [], transaction: null, left_out: build.trades.map(({ coin_type }, at) => ({ coin_type, reason: at === 0 ? "price_moved" : "no_market" })) });
  const sell = [...container.querySelectorAll("button")].find(({ textContent }) => textContent?.includes("Sell 200 coins"));
  await act(async () => sell!.click());
  await pass(5_000);
  assert.deepEqual(world.requests.map(({ length }) => length), [100, 100], "a call names a hundred at most");
  assert.equal(new Set(routes.slice(200)).size, 200, "each was asked for once more");
});

test("a sale under way: its page says how many are sold, and a message takes over once the page is left", async (t) => {
  const { container, show } = shelf(t, [coin(1), coin(2)], (request) => routed(request, 39_000_000n));
  t.after(() => toast.dismiss());
  const running: ManySale = { id: "sell-all:1", owner: `account:${WALLET}`, payout: "usdc", coins: [coin(1).coinType, coin(2).coinType], step: { phase: "preparing", sale: 2, more: false, asks: false, sold: 1, walletPays: false, kept: new Map() } };
  const messages = () => toast.getToasts().map(({ id }) => id).filter((id) => id === running.id);
  await show("list", running);
  assert.match(container.textContent ?? "", /Sold 1 of 2…/);
  assert.doesNotMatch(container.textContent ?? "", /before network fees/);
  await show("list", { ...running, step: { ...running.step!, walletPays: true } });
  assert.match(container.textContent ?? "", /You get, before network fees.*At least, before network fees/);
  assert.deepEqual(messages(), []);
  await show("none");
  assert.deepEqual(messages(), ["sell-all:1"]);
  await show("list", running);
  assert.deepEqual(messages(), []);
  await show("list");
  await show("none");
  assert.deepEqual(messages(), [], "the sale has ended");
});

// Astra, 2026-12-31: the wallet asked to sign the sale of one coin while the page still promised the minimum of two.
test("while the wallet asks, the page promises what the coins that go bring, without the ones that stay", async (t) => {
  const { container, show } = shelf(t, [coin(1), coin(2)], (request) => routed(request, 39_000_000n));
  t.after(() => toast.dismiss());
  const promised = () => container.textContent!.match(/At least([\d.]+) USDC/)?.[1];
  await show("list");
  assert.equal(promised(), "77.2");
  const types = [coin(1).coinType, coin(2).coinType] as const;
  await show("list", { id: "sell-all:2", owner: `account:${WALLET}`, payout: "usdc", coins: types, step: { phase: "signing", sale: 1, more: false, asks: true, sold: 0, walletPays: false, kept: new Map([[types[0], "open_sale"]]) } });
  assert.match(container.textContent!, /Sale still open/);
  assert.match(container.textContent!, /Confirm in your wallet/);
  assert.equal(promised(), "38.6");
});

// Astra, 2026-12-31: with the three-second delay on, the page promised the minimum of both coins until it was too late to stop.
test("the page promises what the coins that go bring before the trader's own delay counts down", async (t) => {
  const { container, world, pass, show } = shelf(t, [coin(1), coin(2)], (request) => routed(request, 39_000_000n));
  t.after(() => toast.dismiss());
  const counting: DelayedTransaction[] = [];
  t.after(installTransactionDelay(true, (request) => { if (request) counting.push(request); }, () => assert.fail("the delay is on"), new AbortController().signal));
  saveSentTrade(normalizeSuiAddress(WALLET), { digest: "7".repeat(44), sentAt: Date.now(), sponsored: true, coins: [{ side: "sell", coin: coin(1).coinType, symbol: "C1", amount: "100%" }], objects: [] });
  world.outcome = (digest) => digest === "7".repeat(44) ? null : RAN_WELL;
  await show("page");
  const promised = () => container.textContent!.match(/At least([\d.]+) USDC/)?.[1];
  assert.equal(promised(), "77.2");
  await act(async () => [...container.querySelectorAll("button")].find(({ textContent }) => textContent?.includes("Sell 2 coins"))!.click());
  await pass(1_000);
  assert.deepEqual([counting.map(({ action }) => action), world.signed, promised()], [["Sell all"], [], "38.6"]);
  assert.match(container.textContent!, /Sale still open/);
  await act(async () => counting[0]!.proceed());
  await pass(5_000);
  assert.equal(world.sent.length, 1);
});

// Fails if a Sell all that meets a sale still open stops as a whole, or leaves a coin out without a way to its own form.
test("a coin whose last sale may still go through stays, says so and leads to its page, and the others are sold", async (t) => {
  const { container, world, pass, show } = shelf(t, [coin(1), coin(2)], (request) => routed(request, 39_000_000n));
  t.after(() => toast.dismiss());
  const wallet = normalizeSuiAddress(WALLET);
  saveSentTrade(wallet, { digest: "8".repeat(44), sentAt: Date.now(), sponsored: true, coins: [{ side: "sell", coin: coin(1).coinType, symbol: "C1", amount: "100%" }], objects: [] });
  world.outcome = (digest) => digest === "8".repeat(44) ? null : RAN_WELL;
  await show("list");
  const links = () => [...container.querySelectorAll("a")].map((link) => [link.getAttribute("href"), link.textContent]);
  assert.deepEqual(links(), []);
  const button = (words: string) => [...container.querySelectorAll("button")].find(({ textContent }) => textContent?.includes(words))!;
  await act(async () => button("Sell 2 coins").click());
  await pass(5_000);
  assert.deepEqual([world.requests, world.sent.length], [[[normalizeStructTag(coin(2).coinType)]], 1]);
  assert.deepEqual(links(), [["/coin/0xa1%3A%3Acoin%3A%3AC1", "39 USDCSale still open. Open C1"]]);
  // It can be ticked again: the trader need not close the list once that sale is over.
  const box = () => [...container.querySelectorAll<HTMLElement>('[role="checkbox"]')].find(({ textContent }) => textContent?.includes("C1"))!;
  assert.equal(box().getAttribute("aria-checked"), "false");
  await act(async () => box().click());
  assert.deepEqual([box().getAttribute("aria-checked"), links()], ["true", []]);
});
