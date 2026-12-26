import assert from "node:assert/strict";
import test from "node:test";

import { HOME_PAGE_DEFAULT, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { forgetTrades } from "../../../../test/fixtures/social/forget-trades.ts";

const { document, window } = installTestDom();
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { RouterContext } = await import("next/dist/shared/lib/router-context.shared-runtime");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { HomeStrip } = await import("./HomeRankings.tsx");
const { trendingPageOptions } = await import("./use-trending-page.ts");
const { RouteFeedback, useOpeningCoin } = await import("#web/components/blast-ui/RouteFeedback.tsx");
const { showTrade } = await import("#web/components/blast-feel/trade-show.ts");
const { buyModeSlots } = await import("#web/components/blast-ui/blocks/home/desktop/buy-mode-slots.ts");
const { BuyModeFaces } = await import("#web/components/blast-ui/blocks/home/desktop/buy-mode-faces.ts");
const { faceIn } = await import("./buy-mode/buy-mode-press.ts");
const { createQuickBuys } = await import("./use-home-controller.ts");

type Handle = import("#web/components/blast-ui/blocks/home/desktop/buy-mode.ts").BuyModeFaceHandle;
type Trades = import("./desktop/DesktopHomeLists.tsx").DesktopListContext;
type Test = import("node:test").TestContext;

const NOW = 1_764_800_000_000;
const router = { push: () => undefined, replace: () => undefined, prefetch: () => undefined } as unknown as AppRouterInstance;
// Node resolves Link's Pages entry, so a press on a card asks this router.
const pages = {
  basePath: "", route: "/", pathname: "/", query: {}, asPath: "/", isFallback: false, isReady: true, isPreview: false, isLocaleDomain: false,
  push: async () => true, replace: async () => true, prefetch: async () => {},
  reload() {}, back() {}, forward() {}, beforePopState() {}, events: { on() {}, off() {}, emit() {} },
};
/** Stands in for the coin page's frame: the coin a press handed over. */
function Frame() {
  const opening = useOpeningCoin();
  return <output>{opening && [opening.name, opening.address, opening.holders].join(" ")}</output>;
}

const coin = (symbol: string, over: object = {}) => ({
  coin_type: `0x${symbol.length}::c::${symbol}`, presale_id: null, launch_id: null, symbol, name: symbol, decimals: 9, icon_url: null,
  venue: "cetus", lifecycle: "migrated", tradable: true, curve: null, sale: null, quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 },
  price_usd: "0.001", price_as_of_ms: NOW, change_24h_bps: 160, holders: null, holders_as_of_ms: null, launched_ms: null, spark: [],
  dex_volume: { usd: "1100.00", usd_complete: true }, dex_swaps: { scope: "cetus_bluefin", count: 9, market_checkpoint: 1, to_ms: NOW },
  activity: { scope: "pool", window: "24h", from_ms: NOW - 86_400_000, to_ms: NOW, latest_ms: null, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [] },
  ...over,
});
const moved = (symbol: string, change: number, trades: number, from?: number) => coin(symbol, {
  change_24h_bps: change, change_24h_from_ms: from, dex_swaps: { scope: "cetus_bluefin", count: trades, market_checkpoint: 1, to_ms: NOW },
});

/** The strip with these coins from the read. `ctx` turns Blast mode on. */
async function strip(t: Test, first: readonly object[]) {
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 503 }));
  const queries = createTestQueryClient({ queries: { gcTime: 60_000 } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    queries.clear();
  });
  const faces = new Map<Element, Handle>();
  const register = (element: Element, face: Handle) => { faces.set(element, face); return () => { faces.delete(element); }; };
  const read = (coins: readonly object[]) => queries.setQueryData(trendingPageOptions("24h", "trending", HOME_PAGE_DEFAULT).queryKey, {
    coins, total: coins.length, page: 1, pages: 1, next_cursor: null,
    clock_ms: NOW, window: "24h", as_of: { checkpoint: 1, timestamp_ms: NOW, lag_ms: 0 },
  } as unknown as HomeCoinsPage);
  const draw = (ctx?: Trades) => act(async () => root.render(withQueryClient(queries, <AppRouterContext value={router}><RouterContext value={pages}><PathnameContext value="/"><RouteFeedback>
    <BuyModeFaces value={ctx?.buyMode ? register : null}><HomeStrip ctx={ctx} live={false} nowMs={NOW} trading={false} /></BuyModeFaces>
    <Frame />
  </RouteFeedback></PathnameContext></RouterContext></AppRouterContext>)));
  read(first);
  await draw();
  const card = (rank: number) => container.querySelector(`[data-rank="${rank}"]`)!;
  const mouse = (type: string) => act(async () => {
    const event = new window.Event(type, { bubbles: type !== "pointerenter" });
    Object.assign(event, { pointerType: "mouse" });
    container.querySelector("nav")!.dispatchEvent(event as unknown as Event);
  });
  return {
    card, draw, faces, mouse, read,
    settle: () => act(async () => settleQueries(queries)),
    names: () => [...container.querySelectorAll("[data-rank] b")].map((name) => name.textContent),
    trade: (rank: number) => faces.get(card(rank))!.coin(),
  };
}

test("a Top 10 card shows the day's move its order comes from, and none for a coin nobody traded", async (t) => {
  const { card } = await strip(t, [moved("BLUB", 160, 141), moved("QUIET", -240, 0), moved("HIPPO", 150, 9, NOW - 3 * 3_600_000)]);
  assert.equal(card(1).querySelector(".k-delta")?.textContent, "+1.6%");
  assert.match(card(1).textContent ?? "", /141 trades/);
  assert.ok(card(2), "the quiet coin keeps its place");
  assert.equal(card(2).querySelector(".k-delta"), null, "its dollar price only followed SUI");
  assert.match(card(3).querySelector(".k-delta")?.textContent ?? "", /\+1\.5%.*3h/, "a coin recorded for three hours does not claim a day");
});

test("a press on a Top 10 card held under the mouse hands its coin, with the figures of now, to the coin page's frame", async (t) => {
  const { card, mouse, names, read, settle } = await strip(t, [coin("BLUB"), coin("HIPPO", { name: "Sudeng", holders: 26 })]);
  await mouse("pointerover");
  await mouse("pointerenter");
  read([coin("HIPPO", { name: "Sudeng", holders: 27 }), coin("BLUB")]);
  await settle();
  assert.deepEqual(names(), ["BLUB", "HIPPO"]);
  await act(async () => card(2).querySelector("a")!.click());
  assert.equal(document.querySelector("output")?.textContent, "Sudeng 0x5::c::HIPPO 27");
});

test("an update draws only the Top 10 card whose words changed, in Blast mode too", async (t) => {
  const { card, draw, read, settle } = await strip(t, [moved("BLUB", 160, 141), moved("HIPPO", 150, 9)]);
  // React hands an element new props each time its component draws, changed or not.
  const link = (rank: number) => {
    const element = card(rank).querySelector("a")!;
    return (element as unknown as Record<string, unknown>)[Object.keys(element).find((name) => name.startsWith("__reactProps$"))!];
  };
  for (const ctx of [undefined, trades().ctx]) {
    read([moved("BLUB", 160, 141), moved("HIPPO", 150, 9)]);
    await settle();
    await draw(ctx);
    const before = [link(1), link(2)];
    await draw(ctx && { ...ctx, quickSell: (row) => ctx.quickSell(row) });
    read([moved("BLUB", 160, 141), moved("HIPPO", 150, 10)]);
    await settle();
    assert.match(card(2).textContent ?? "", /10 trades/);
    assert.equal(link(1), before[0], "the same words");
    assert.notEqual(link(2), before[1]);
  }
});

/** What a press on a card trades with: 2 SUI from a wallet that has them, and a wallet that holds every coin. */
function trades() {
  const sent: string[] = [];
  const quickBuys = createQuickBuys();
  const ctx = {
    home: { quick: { pay: "sui", amount: "2", slippageBps: 100 }, quickBuys }, nowMs: NOW, trading: true, balances: { sui: "20000000000", usdc: "0" }, buyMode: "0xme",
    quickSell: (row: { symbol: string }) => ({ held: true, out: "SUI", slippagePct: 1, onSell: (pct: number) => sent.push(`sell ${row.symbol} ${pct}`) }),
    tap: (buy: { pill: { amount: string } }, { key }: { key: string }, dialog: boolean) => {
      sent.push(`buy ${key} ${buy.pill.amount}${dialog ? " dialog" : ""}`);
      quickBuys.buy({ type: "start", key });
    },
  } as unknown as Trades;
  return { ctx, sent, quickBuys };
}

test("in Blast mode a Top 10 card buys and sells like a coin in a list, and knows of a buy started anywhere", async (t) => {
  const { card, draw, faces, trade } = await strip(t, [coin("BLUB"), coin("HIPPO"), coin("SOLD", { tradable: false })]);
  assert.equal(faces.size, 0, "outside the mode a card only opens its coin");
  const { ctx, sent, quickBuys } = trades();
  await draw(ctx);
  assert.equal(faces.size, 3);
  assert.ok(faceIn(faces, card(1).querySelector("a")), "the whole card, its link too");
  assert.deepEqual([trade(1).buy.steps[0], trade(1).buy.blocked, trade(1).sell.steps[0], trade(1).sell.blocked], ["Buy 2 SUI", undefined, "Sell 25%", undefined]);
  await act(async () => trade(1).buy.send(1));
  trade(2).sell.send(3);
  assert.deepEqual(sent, ["buy 0x4::c::BLUB 4", "sell HIPPO 100"]);
  assert.deepEqual([trade(1).buy.blocked, trade(1).sell.blocked, trade(2).buy.blocked], [undefined, "Trade on its way", undefined], "a second click buys again, and a sale waits");
  assert.equal(trade(3).buy.blocked, "Can’t trade this coin here");
  await act(async () => { quickBuys.buy({ type: "success", key: "0x4::c::BLUB" }); quickBuys.buy({ type: "start", key: "0x5::c::HIPPO" }); });
  assert.deepEqual([trade(1).sell.blocked, trade(2).sell.blocked, trade(2).buying], [undefined, "Trade on its way", true], "a press on the same coin in a list below");
});

test("while the bar holds no amount a card buys nothing, and a card shows a trade of its coin round its edge and under its name", async (t) => {
  t.after(() => act(async () => forgetTrades()));
  const { card, draw, trade } = await strip(t, [coin("BLUB")]);
  const { ctx, sent } = trades();
  await draw({ ...ctx, blank: true });
  assert.equal(trade(1).buy.blocked, "Type an amount first");
  assert.equal(trade(1).sell.blocked, undefined, "a sale does not need one");
  await draw(ctx);
  assert.equal(trade(1).buy.blocked, undefined);
  await act(async () => { showTrade({ side: "buy", coin: trade(1).coinType, symbol: "BLUB", wallet: "0xme", amount: "2 SUI" }); });
  assert.equal(card(1).getAttribute("data-own-trade"), "wait");
  assert.equal(card(1).querySelector(`.${buyModeSlots.lines}`)?.lastElementChild?.textContent, "Buying2");
  assert.equal(card(1).querySelectorAll("[data-buy-mode-face] rect").length, 4, "the light runs round the card");
  assert.equal(card(1).querySelectorAll(`.${buyModeSlots.name}`).length, 1);
  assert.deepEqual(sent, []);
});

test("in Blast mode the Top 10 keeps its order under the mouse, and each card trades its coin as it is now", async (t) => {
  const { draw, mouse, names, read, trade } = await strip(t, [coin("BLUB"), coin("HIPPO"), coin("CAT")]);
  const { ctx } = trades();
  await draw(ctx);
  await mouse("pointerover");
  await mouse("pointerenter");
  read([coin("HIPPO"), coin("DOGE"), coin("BLUB", { tradable: false })]);
  await waitFor(() => trade(1).buy.blocked, "the new read");
  assert.deepEqual(names(), ["BLUB", "HIPPO", "CAT"]);
  assert.deepEqual([trade(1).buy.blocked, trade(2).buy.blocked, trade(3).buy.blocked], ["Can’t trade this coin here", undefined, "Can’t trade this coin here"]);
  await mouse("pointerout");
  await mouse("pointerleave");
  assert.deepEqual(names(), ["HIPPO", "DOGE", "BLUB"]);
});

test("in Blast mode the Boosted mark on a card keeps its own job", async (t) => {
  const { card, draw, faces } = await strip(t, [coin("BLUB"), coin("PAID", { promoted_until_ms: Date.now() + 3_600_000 })]);
  await draw(trades().ctx);
  const paid = card(2).querySelector("button")!;
  assert.equal(paid.getAttribute("aria-label"), "Boosted, PAID");
  assert.equal(faceIn(faces, paid), null);
  assert.ok(faceIn(faces, card(2)), "beside the mark the card is the coin");
});

test("in Blast mode a press meant for a Boosted mark that just went trades nothing", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW });
  const { card, draw, faces } = await strip(t, [coin("BLUB"), coin("PAID", { promoted_until_ms: NOW + 400 })]);
  await draw(trades().ctx);
  const [kept, tagged] = [faces.get(card(1)), faces.get(card(2))];
  assert.ok(card(2).querySelector("button"));
  await act(async () => t.mock.timers.tick(400));
  assert.equal(card(2).querySelector("button"), null, "the boost has ended");
  assert.ok(faces.get(card(2)));
  assert.notEqual(faces.get(card(2)), tagged, "the coin starts again, and a coin that just came takes no press");
  assert.equal(faces.get(card(1)), kept);
});

test("in Blast mode what a Top 10 card says about a trade never lands on the next coin in its place", async (t) => {
  const { card, draw, faces, names, read } = await strip(t, [coin("BLUB"), coin("HIPPO")]);
  await draw(trades().ctx);
  await act(async () => faces.get(card(1))!.show({ side: "buy", text: "Buy 2 SUI", step: 0, steps: 3 }));
  const says = () => card(1).querySelector("[data-buy-mode-face]")?.textContent;
  assert.equal(says(), "BBuy2");
  read([coin("HIPPO"), coin("BLUB")]);
  await waitFor(() => names()[0] === "HIPPO", "the new order");
  assert.equal(says(), "");
});
