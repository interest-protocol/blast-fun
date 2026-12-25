import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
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

test("a trade holds once, a burst stays quiet and remounting historical data cannot flash", async t => {
  const host = dom.document.createElement("div");
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); dom.window.reducedMotion = false; });
  let now = 1_000;
  let wallClock = TRADE_TIME;
  t.mock.method(performance, "now", () => now);
  t.mock.method(Date, "now", () => wallClock);
  const effects = recordAnimations();
  t.mock.method(globalThis, "getComputedStyle", () => ({ opacity: "0.65" }));
  const render = (cursor: number | null, side: "buy" | "sell" = "buy", key = "first", symbol = "SUI", amount = 100_000_000n, live = true, historyPosition = "9:0:1:0") => act(async () => {
    const trade = cursor === null ? null : {
      cursor: `10:0:${cursor}:0`, timestampMs: TRADE_TIME, side, quoteAmount: amount,
    } as MarketTrade["trade"];
    root.render(<WalletTradesProvider deployer={null}>
      <PublishedHistory position={historyPosition} timestampMs={TRADE_TIME - 12 * 60_000} />
      <ChartTradeContext value={{ trade, poolKey: "curve", receivedAt: live ? now : null, decimals: 9, symbol }}>
        <ChartLastTrade key={key} />
      </ChartTradeContext>
    </WalletTradesProvider>);
  });
  await render(null);
  const slot = host.querySelector("[data-chart-last-trade]");
  assert.ok(slot);
  assert.equal(slot.textContent, "Last trade 12m agoSell · 0.25\u00a0SUI");
  assert.equal(slot.querySelector("[data-trade-cue]")?.hasAttribute("title"), false);
  assert.match(slot.querySelector("time")?.getAttribute("title") ?? "", /UTC$/);
  assert.equal(effects.all.length, 0);
  await render(1);
  assert.equal(slot.textContent, "Last trade just nowBuy · 0.1\u00a0SUI");
  assert.equal(effects.all.length, 1);
  const entrance = effects.all[0]!;
  assert.equal(entrance.timing.duration, 1_280);
  assert.deepEqual(entrance.keyframes.map(frame => frame.opacity), [0, 1, 1, 0]);
  assert.equal(entrance.keyframes[1]?.offset, 120 / 1_280);
  assert.equal(entrance.keyframes[2]?.offset, 1_000 / 1_280);
  now += 15;
  await render(1);
  await render(2);
  assert.equal(effects.all.length, 1, "neither a duplicate nor a burst restarts the accent");
  await render(3, "sell");
  assert.equal(effects.all[0]!.playState, "idle", "an opposite-side trade interrupts the current cue");
  assert.equal(slot.textContent, "Last trade just nowSell · 0.1\u00a0SUI");
  assert.equal(effects.all.length, 2);
  assert.equal(effects.all[1]!.timing.duration, 120);
  assert.deepEqual(effects.all[1]!.keyframes.map(frame => frame.opacity), [0.65, 0]);
  now += 10_000;
  await render(3, "sell", "reopened");
  assert.equal(effects.all.length, 2, "a retained trade stays historical when the chart remounts");
  await render(4, "buy", "reopened");
  assert.equal(effects.all.length, 3);
  await render(5, "buy", "reopened", "SUI", 200_000_000n, false);
  assert.equal(host.querySelector("[data-trade-cue]")?.textContent, "Buy · 0.2\u00a0SUI");
  assert.equal(effects.all.length, 3, "catch-up can change the text without starting an animation");
  await render(5, "buy", "reopened", "SUI", 200_000_000n, false, "11:0:1:0");
  assert.equal(host.querySelector("[data-trade-cue]")?.textContent, "Sell · 0.25\u00a0SUI", "a newer activity cursor beats an old observed trade");
  assert.equal(effects.all.length, 4, "a newer opposite-side history row only fades the old cue out");
  dom.window.reducedMotion = true;
  now += 10_000;
  await render(5, "sell", "reopened");
  assert.equal(host.querySelector("[data-trade-cue]")?.textContent, "Sell · 0.1\u00a0SUI");
  assert.equal(effects.all.length, 4);
  const symbol = "A_VERY_LONG_QUOTE_SYMBOL";
  await render(6, "buy", "reopened", symbol, 18_446_744_073_709_551_615n);
  const full = host.querySelector("[data-trade-cue]")!;
  assert.equal(full.textContent, `Buy · 18,446,744,073.7 ${symbol}`);
  assert.equal(full.hasAttribute("title"), false);
  assert.ok(host.querySelector('[aria-hidden="true"][data-width-sample]')?.getAttribute("data-width-sample")?.endsWith(symbol));
  wallClock += 20_000;
  await act(async () => document.dispatchEvent(new dom.window.Event("visibilitychange")));
  assert.equal(host.querySelector("time")?.textContent, "20s ago");
  assert.equal(effects.all.length, 4);
  await act(() => root.render(<ChartLastTrade />));
  assert.equal(host.querySelector("[data-chart-last-trade]"), null, "a chart without a live market has no empty strip");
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

test("the pill names the trade the chart drew: a tiny trade never, a trade under a dollar quietly", async t => {
  const { CREATE_QUOTE_TYPE } = await import("@blast/core/web/contracts/create.ts");
  const host = dom.document.createElement("div");
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); });
  const render = (cursor: number, quoteAmount: bigint) => act(async () => {
    const trade = { cursor: `10:0:${cursor}:0`, timestampMs: TRADE_TIME, side: "buy", quoteAmount } as MarketTrade["trade"];
    root.render(<WalletTradesProvider deployer={null}>
      <PublishedHistory position="9:0:1:0" timestampMs={TRADE_TIME - 12 * 60_000} />
      <ChartTradeContext value={{ trade, poolKey: "curve", receivedAt: null, decimals: 6, symbol: "USDC", quoteType: CREATE_QUOTE_TYPE }}>
        <ChartLastTrade />
      </ChartTradeContext>
    </WalletTradesProvider>);
  });
  await render(1, 100n);
  assert.equal(host.querySelector("[data-trade-cue]")?.textContent, "Sell · 250 USDC", "$0.0001 of USDC is a tiny trade");
  await render(2, 500_000n);
  assert.equal(host.querySelector("[data-trade-cue]")?.textContent, "Buy · 0.5 USDC", "the chart draws a 50 cent buy, so the pill names it");
  await render(3, 1_000_000n);
  assert.equal(host.querySelector("[data-trade-cue]")?.textContent, "Buy · 1 USDC", "a dollar is a trade");
});

test("the pill speaks the page's unit: dollars while the page shows USD, the quote otherwise", async t => {
  const { CREATE_QUOTE_TYPE } = await import("@blast/core/web/contracts/create.ts");
  const { CoinPriceCurrencyProvider, useCoinPriceCurrency } = await import("./CoinPriceCurrency.tsx");
  const host = dom.document.createElement("div");
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); });
  function Picker() {
    const currency = useCoinPriceCurrency();
    return <ButtonBase data-pick="quote" onClick={() => currency?.setCurrency("quote")} />;
  }
  const trade = { cursor: "10:0:1:0", timestampMs: TRADE_TIME, side: "buy", quoteAmount: 12_400_000n } as MarketTrade["trade"];
  await act(async () => root.render(<CoinPriceCurrencyProvider quoteType={CREATE_QUOTE_TYPE} quoteSymbol="USDC">
    <Picker />
    <ChartTradeContext value={{ trade, poolKey: "venue", receivedAt: null, decimals: 6, symbol: "USDC", quoteType: CREATE_QUOTE_TYPE }}>
      <ChartLastTrade />
    </ChartTradeContext>
  </CoinPriceCurrencyProvider>));
  assert.equal(host.querySelector("[data-trade-cue]")?.textContent, "Buy · $12.40");
  await act(async () => host.querySelector<HTMLButtonElement>("[data-pick]")!.click());
  assert.equal(host.querySelector("[data-trade-cue]")?.textContent, "Buy · 12.4 USDC");
});

test("lastTradeUsd: recorded dollars first, then the page's rate for the page's own quote only", async () => {
  const { lastTradeUsd, recordedTradeUsd } = await import("./last-trade-usd.ts");
  const SUI = "0x2::sui::SUI";
  const usd = { currency: "usd", quoteType: SUI, quoteUsd: "2.5" } as const;
  const sui = { quoteType: SUI, decimals: 9 };
  assert.equal(lastTradeUsd(4_000_000_000n, null, sui, usd), "$10", "4 SUI at $2.50");
  assert.equal(lastTradeUsd(4_000_000_000n, "9.87", sui, usd), "$9.87", "the trade's recorded value wins");
  assert.equal(lastTradeUsd(4_000_000_000n, null, { quoteType: "0xabc::other::OTHER", decimals: 9 }, usd), null, "another quote is never priced at this rate");
  assert.equal(lastTradeUsd(4_000_000_000n, null, sui, { ...usd, quoteUsd: null }), null, "no rate keeps the quote amount");
  assert.equal(lastTradeUsd(4_000_000_000n, "9.87", sui, { ...usd, currency: "quote" }), null, "a page in the quote shows the quote");
  assert.equal(lastTradeUsd(4_000_000_000n, null, sui, null), null);
  assert.equal(lastTradeUsd(4_000_000_000n, null, { quoteType: null, decimals: 9 }, usd), null, "a trade of unknown quote is never priced at this rate");
  const other = { quoteType: "0xabc::other::OTHER", decimals: 9 };
  assert.equal(lastTradeUsd(4_000_000_000n, null, other, usd, "3"), "$12", "a trade in another quote takes that quote's own rate");
  assert.equal(lastTradeUsd(4_000_000_000n, null, sui, usd, "3"), "$10", "the page's own quote keeps the page's rate");
  assert.equal(lastTradeUsd(4_000_000_000n, "0", sui, usd), "$10", "a recorded zero is not a value");
  assert.equal(recordedTradeUsd("0"), null, "a recorded zero still asks for the trade's own quote rate");
  assert.equal(recordedTradeUsd("0.00"), null);
  assert.equal(recordedTradeUsd("12.5"), "12.5");
});

// This fails if the pill shows the quote amount while the page's dollar rate is still being read, then flips to dollars.
test("the pill holds a dash while the page's dollar rate is read, and shows the quote coin once a read fails", async t => {
  const { CREATE_SUI_QUOTE_TYPE } = await import("@blast/core/web/contracts/create.ts");
  const { CoinPriceCurrencyProvider } = await import("./CoinPriceCurrency.tsx");
  const { QueryProvider } = await import("#web/lib/query/provider.tsx");
  const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
  let fail: (error: Error) => void = () => {};
  const reads = t.mock.method(globalThis, "fetch", () => new Promise((_, reject) => { fail = reject; }));
  const host = dom.document.createElement("div");
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); });
  const trade = { cursor: "10:0:1:0", timestampMs: TRADE_TIME, side: "buy", quoteAmount: 12_400_000_000n } as MarketTrade["trade"];
  await act(async () => root.render(<QueryProvider client={createTestQueryClient()}>
    <CoinPriceCurrencyProvider quoteType={CREATE_SUI_QUOTE_TYPE} quoteSymbol="SUI">
      <ChartTradeContext value={{ trade, poolKey: "venue", receivedAt: null, decimals: 9, symbol: "SUI", quoteType: CREATE_SUI_QUOTE_TYPE }}>
        <ChartLastTrade />
      </ChartTradeContext>
    </CoinPriceCurrencyProvider>
  </QueryProvider>));
  assert.equal(host.querySelector("[data-trade-cue]")?.textContent, "Buy · 00.0K");
  // The price client batches its reads a tick before it fetches: fail the read only once it is out.
  await waitFor(() => reads.mock.callCount() > 0, "the dollar read is out", 5_000);
  assert.equal(host.querySelector("[data-trade-cue]")?.textContent, "Buy · 00.0K", "still pending once the read is out");
  await act(async () => fail(new Error("offline")));
  await waitFor(() => /^Buy · 12\.4\s*SUI$/u.test(host.querySelector("[data-trade-cue]")?.textContent ?? ""), "no rate: the quote coin", 5_000);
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
      <ChartTradeContext value={source}><ChartLastTrade /></ChartTradeContext>
    </SocialAccountContext>));
    return ["[data-solid-activity]", "[data-trade-cue]"].map(part => host.querySelector(part)?.textContent);
  }
  const amounts = ["Buy +2\u00a0SUI", "Buy · 2\u00a0SUI"];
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
