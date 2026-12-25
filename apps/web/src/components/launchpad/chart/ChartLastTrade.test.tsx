import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, recordAnimations, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { MarketTrade } from "../market-stream-hub.ts";

const dom = installTestDom();
const { act, useMemo } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ChartLastTrade } = await import("./ChartLastTrade.tsx");
const { ChartTradeContext } = await import("./chart-trade-context.ts");
const { WalletTradesProvider, usePublishWalletTrades } = await import("../activity/wallet-trades.tsx");
const TRADE_TIME = 1_800_000_000_000;
const NO_ROWS: readonly [] = [];
const HISTORY_AMOUNTS = { quote: 250_000_000n, meme: 1n };

function PublishedHistory({ position, timestampMs }: Readonly<{ position: string; timestampMs: number }>) {
  const history = useMemo((): ActivityRow => ({
    kind: "venue_sell", source: null, actor: null, lifecycle: null, position, checkpoint: Number(position.split(":")[0]),
    digest: "history", timestampMs, amounts: HISTORY_AMOUNTS,
  }), [position, timestampMs]);
  usePublishWalletTrades(NO_ROWS, history);
  return null;
}

test("a live trade fills the pill once and is read out once; a burst, catch-up and a remount stay quiet", async t => {
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); host.remove(); dom.window.reducedMotion = false; });
  let now = 1_000;
  t.mock.method(performance, "now", () => now);
  t.mock.method(Date, "now", () => TRADE_TIME);
  t.mock.method(dom.window.HTMLElement.prototype, "getBoundingClientRect", () => ({ top: 0, bottom: 20, left: 0, right: 80 }) as DOMRect);
  const effects = recordAnimations();
  const render = ({ cursor, side = "buy", key = "first", live = true, historyPosition = "9:0:1:0" }: Readonly<{
    cursor: number | null; side?: "buy" | "sell"; key?: string; live?: boolean; historyPosition?: string;
  }>) => act(async () => {
    const trade = cursor === null ? null : {
      cursor: `10:0:${cursor}:0`, timestampMs: TRADE_TIME, side, quoteAmount: 100_000_000n,
    } as MarketTrade["trade"];
    root.render(<WalletTradesProvider deployer={null}>
      <PublishedHistory position={historyPosition} timestampMs={TRADE_TIME - 12 * 60_000} />
      <ChartTradeContext value={{ trade, poolKey: "curve", receivedAt: live ? now : null, decimals: 9, symbol: "SUI", placement: "headline" }}>
        <ChartLastTrade key={key} placement="headline" showAge />
      </ChartTradeContext>
    </WalletTradesProvider>);
  });
  const words = () => host.querySelector("[data-chart-last-trade]")?.textContent;
  const status = () => host.querySelector('[role="status"]')?.textContent;
  await render({ cursor: null });
  assert.equal(words(), "Last tradeSell 0.25\u00a0SUI12m ago");
  assert.match(host.querySelector("time")?.getAttribute("title") ?? "", /UTC$/);
  assert.equal(effects.all.length, 0);
  await render({ cursor: 1 });
  assert.equal(words(), "Last tradeBuy 0.1\u00a0SUIjust nowNew buy");
  assert.equal(effects.all.length, 1);
  now += 15;
  await render({ cursor: 1 });
  assert.equal(effects.all.length, 1, "the same trade fills once");
  await render({ cursor: 2, side: "sell" });
  assert.equal(status(), "New buy", "a burst is not read out trade by trade");
  now += 10_000;
  await render({ cursor: 2, side: "sell", key: "reopened" });
  const filled = effects.all.length;
  assert.equal(status(), "", "a retained trade stays history when the chart opens again");
  await render({ cursor: 3, key: "reopened", live: false });
  assert.match(words() ?? "", /Buy 0\.1/);
  assert.equal(effects.all.length, filled, "catch-up changes the words, never the fill");
  await render({ cursor: 3, key: "reopened", live: false, historyPosition: "11:0:1:0" });
  assert.match(words() ?? "", /Sell 0\.25/, "a newer history row beats an older stream trade");
  dom.window.reducedMotion = true;
  now += 10_000;
  await render({ cursor: 4, key: "reopened" });
  assert.equal(effects.all.length, filled, "reduced motion keeps the fill still");
  await act(() => root.render(<ChartLastTrade placement="headline" />));
  assert.equal(host.querySelector("[data-chart-last-trade]"), null, "a page without a live market has no empty line");
});

test("a newer unpriced history trade cannot inherit the previous trade's size", async t => {
  const host = dom.document.createElement("div");
  const root = createRoot(host);
  t.after(() => act(() => root.unmount()));
  const trade = { cursor: "10:0:1:0", timestampMs: TRADE_TIME, side: "buy", quoteAmount: 100_000_000_000n } as MarketTrade["trade"];
  const render = (position: string) => act(() => root.render(
    <WalletTradesProvider deployer={null}>
      <PublishedHistory position={position} timestampMs={TRADE_TIME} />
      <ChartTradeContext value={{ trade, poolKey: "curve", receivedAt: null, decimals: 9, symbol: "SUI", tradeUsd: "250", placement: "headline" }}>
        <ChartLastTrade placement="headline" />
      </ChartTradeContext>
    </WalletTradesProvider>,
  ));
  await render("9:0:1:0");
  assert.ok(host.querySelector('[data-solid-activity="buy"][data-large]'));
  await render("11:0:1:0");
  const quiet = host.querySelector('[data-solid-activity="sell"]');
  assert.equal(quiet?.textContent, "Sell −0.25 SUI");
  assert.equal(quiet?.hasAttribute("data-large"), false);
});

/** On 2026-12-24 a trade paid in a coin the page could not name left an empty pill on the chart. */
test("the chart gets no place for a trade whose size cannot be said, and its marker stays mounted", async t => {
  const host = dom.document.createElement("div");
  const root = createRoot(host);
  t.after(() => act(() => root.unmount()));
  const trade = { cursor: "10:0:1:0", timestampMs: TRADE_TIME, side: "buy", quoteAmount: 5_000_000n } as MarketTrade["trade"];
  const render = (quote: Readonly<{ decimals: number | null; symbol: string }>) => act(() => root.render(
    <ChartTradeContext value={{ trade, poolKey: null, receivedAt: null, ...quote, placement: "candle" }}>
      <ChartLastTrade placement="candle" renderMarker={(at, content) => <div data-at={at}>{content}</div>} />
    </ChartTradeContext>,
  ));
  await render({ decimals: null, symbol: "" });
  const marker = host.querySelector("[data-chart-last-trade]");
  assert.ok(marker, "the pill waits on the page for the next trade");
  assert.equal(host.querySelector("[data-at]"), null);
  await render({ decimals: 6, symbol: "USDC" });
  assert.equal(host.querySelector("[data-at]")?.getAttribute("data-at"), String(TRADE_TIME));
  assert.equal(host.querySelector("[data-chart-last-trade]"), marker);
});

test("the pill names the trade the chart drew: a tiny trade never, a trade under a dollar quietly", async t => {
  const { CREATE_QUOTE_TYPE } = await import("@blast/core/web/contracts/create.ts");
  const host = dom.document.createElement("div");
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); });
  const render = (cursor: number, quoteAmount: bigint) => act(async () => {
    const trade = { cursor: `10:0:${cursor}:0`, timestampMs: TRADE_TIME, side: "buy", quoteAmount } as MarketTrade["trade"];
    root.render(<WalletTradesProvider deployer={null}>
      <PublishedHistory position="9:0:1:0" timestampMs={TRADE_TIME - 12 * 60_000} />
      <ChartTradeContext value={{ trade, poolKey: "curve", receivedAt: null, decimals: 6, symbol: "USDC", quoteType: CREATE_QUOTE_TYPE, placement: "candle" }}>
        <ChartLastTrade placement="candle" />
      </ChartTradeContext>
    </WalletTradesProvider>);
  });
  const pill = () => host.querySelector("[data-solid-activity]")?.textContent;
  await render(1, 100n);
  assert.equal(pill(), "Sell −250\u00a0USDC", "$0.0001 of USDC is a tiny trade");
  await render(2, 500_000n);
  assert.equal(pill(), "Buy +0.5\u00a0USDC", "the chart draws a 50 cent buy, so the pill names it");
  await render(3, 1_000_000n);
  assert.equal(pill(), "Buy +1\u00a0USDC", "a dollar is a trade");
});

test("only a buy that just landed without a recorded value reads its own quote coin's rate", async t => {
  const { CREATE_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE } = await import("@blast/core/web/contracts/create.ts");
  const { CoinPriceCurrencyProvider } = await import("./CoinPriceCurrency.tsx");
  const { QueryProvider } = await import("#web/lib/query/provider.tsx");
  const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    asked.push(decodeURIComponent(String(input)));
    return new Response(null, { status: 404 });
  });
  const root = createRoot(dom.document.createElement("div"));
  const client = createTestQueryClient();
  t.after(async () => { await act(() => root.unmount()); client.clear(); });
  let cursor = 0;
  const print = (side: "buy" | "sell", live: boolean, tradeUsd?: string) => act(async () => {
    const trade = { cursor: `10:0:${++cursor}:0`, timestampMs: TRADE_TIME, side, quoteAmount: 2_500_000_000n } as MarketTrade["trade"];
    root.render(<QueryProvider client={client}><CoinPriceCurrencyProvider quoteType={CREATE_QUOTE_TYPE} quoteSymbol="USDC">
      <ChartTradeContext value={{ trade, poolKey: null, receivedAt: live ? performance.now() : null, decimals: 9, symbol: "SUI", quoteType: CREATE_SUI_QUOTE_TYPE, tradeUsd, placement: "candle" }}>
        <ChartLastTrade placement="candle" />
      </ChartTradeContext>
    </CoinPriceCurrencyProvider></QueryProvider>);
  });
  const suiReads = () => asked.filter((url) => url.includes("::sui::SUI")).length;
  await print("buy", false);
  await print("sell", true);
  await print("buy", true, "12");
  assert.equal(suiReads(), 0, "history, a sell and a buy of known value need no rate");
  await print("buy", true);
  await waitFor(() => suiReads() === 1, "the landed buy is sized by its own coin's rate", 5_000);
});

test("a recorded zero is an unknown value, never a trade worth nothing", async () => {
  const { recordedTradeUsd } = await import("./last-trade-usd.ts");
  assert.equal(recordedTradeUsd("0"), null);
  assert.equal(recordedTradeUsd("0.00"), null);
  assert.equal(recordedTradeUsd("12.5"), "12.5");
});

test("picking the quote coin while the dollar rate is read keeps USD pickable until the read ends with no rate", async t => {
  const { CREATE_SUI_QUOTE_TYPE } = await import("@blast/core/web/contracts/create.ts");
  const { CoinPriceCurrencyProvider } = await import("./CoinPriceCurrency.tsx");
  const { MarketPriceRow } = await import("#web/components/social/bonding/CoinHeaderParts.tsx");
  const { QueryProvider } = await import("#web/lib/query/provider.tsx");
  const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
  let fail: (error: Error) => void = () => {};
  const reads = t.mock.method(globalThis, "fetch", () => new Promise((_, reject) => { fail = reject; }));
  const host = dom.document.createElement("div");
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); });
  await act(async () => root.render(<QueryProvider client={createTestQueryClient()}>
    <CoinPriceCurrencyProvider quoteType={CREATE_SUI_QUOTE_TYPE} quoteSymbol="SUI">
      <MarketPriceRow price="—" />
    </CoinPriceCurrencyProvider>
  </QueryProvider>));
  const option = (unit: string) => [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Price currency"] button')].find((button) => button.textContent === unit)!;
  await act(async () => option("SUI").click());
  // This fails if the USD option is guarded by `pending`, which is false once SUI is chosen.
  assert.equal(option("SUI").getAttribute("aria-checked"), "true", "the page shows SUI");
  assert.equal(option("USD").disabled, false, "the read is still out: USD stays a choice");
  await waitFor(() => reads.mock.callCount() > 0, "the dollar read is out", 5_000);
  assert.equal(option("USD").disabled, false, "USD stays a choice once the read is out");
  await act(async () => fail(new Error("offline")));
  await waitFor(() => option("USD").disabled, "no rate: USD is off", 5_000);
});

test("the coin headline rounds the same native fill as the activity list", async t => {
  const host = dom.document.createElement("div");
  const root = createRoot(host);
  t.after(() => act(() => root.unmount()));
  const trade = { cursor: "10:0:1:0", timestampMs: TRADE_TIME, side: "buy", quoteAmount: 19_397_773_810n } as MarketTrade["trade"];
  await act(() => root.render(
    <ChartTradeContext value={{ trade, poolKey: "curve", receivedAt: null, decimals: 9, symbol: "SUI", placement: "headline" }}>
      <ChartLastTrade placement="headline" />
    </ChartTradeContext>,
  ));
  assert.equal(host.querySelector('[data-solid-activity="buy"]')?.textContent, "Buy +19.40\u00a0SUI");
});

// Fails if hidden balances leave the viewer's own trade in sight at the top of the page, or cover another trader's.
test("while the viewer hides their balances, a trade that is or may be theirs says only Buy", async t => {
  const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
  const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
  const host = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(host);
  dom.document.body.setAttribute("data-blast-ui", "");
  t.after(async () => {
    await act(() => root.unmount());
    host.remove();
    setShellPref("amountsHidden", false);
    dom.document.body.removeAttribute("data-blast-ui");
  });
  await act(() => setShellPref("amountsHidden", true));
  const mine = `0x${"a".repeat(64)}`;
  type Account = NonNullable<Parameters<typeof SocialAccountContext>[0]["value"]>;
  const account = (status: string, wallet?: string) => ({ status, account: wallet ? { callsign: "kai", wallets: [{ address: wallet }] } : null }) as unknown as Account;
  async function read(viewer: Account, trader: string | null) {
    const trade = { cursor: "10:0:1:0", timestampMs: TRADE_TIME, side: "buy", quoteAmount: 2_000_000_000n, trader } as MarketTrade["trade"];
    const source = { trade, poolKey: "curve", receivedAt: null, decimals: 9, symbol: "SUI" } as const;
    await act(() => root.render(<SocialAccountContext value={viewer}>
      <ChartTradeContext value={{ ...source, placement: "headline" }}><ChartLastTrade placement="headline" /></ChartTradeContext>
      <ChartTradeContext value={{ ...source, placement: "candle" }}><ChartLastTrade placement="candle" /></ChartTradeContext>
    </SocialAccountContext>));
    return ["headline", "candle"].map(place => host.querySelector(`[data-chart-last-trade="${place}"] [data-solid-activity]`)?.textContent);
  }
  const amounts = ["Buy +2\u00a0SUI", "Buy +2\u00a0SUI"];
  const words = ["Buy", "Buy"];
  assert.deepEqual(await read(account("ready", mine), mine), words);
  assert.deepEqual(await read(account("ready", mine), null), words, "nobody said whose trade it is");
  assert.deepEqual(await read(account("ready", mine), `0x${"b".repeat(64)}`), amounts);
  assert.deepEqual(await read(account("loading"), mine), words, "the account is not read yet");
  assert.deepEqual(await read(account("error"), mine), words);
  assert.deepEqual(await read(account("signed_out"), null), amounts, "a visitor owns no trade");
  await act(() => setShellPref("amountsHidden", false));
  assert.deepEqual(await read(account("ready", mine), mine), amounts);
});
