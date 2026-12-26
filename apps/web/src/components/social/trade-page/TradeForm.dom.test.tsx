import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";
import { DEFAULT_SWAP_MODE, FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { fixtureQuote } from "../../../../test/fixtures/social/coins/swap-fixture.ts";
import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { ALON_ID, ALON_READ } from "../../../../test/fixtures/social/commit/alon.ts";
import { WALLET_FACTS } from "../../../../test/fixtures/social/commit/wallet-reads.ts";
import type { CommitFacts, CommitKit } from "../commit/commit-kit.ts";
import type { MarketView } from "./trade-market-view.ts";
import type { TradeSendInput, TradeSendResult } from "../trade/trade-kit.ts";

const KESTREL = FIXTURE_COINS[2]!;
const LUMEN = FIXTURE_COINS[3]!;
/** A coin whose presale is open, as the picker names it. */
const ALON = { ...LUMEN, key: ALON_ID, coinType: ALON_READ.presale.sale_token, symbol: "ALON", name: "Alon", presale: { presaleId: ALON_ID, venue: "", trading: false, inPresale: true, multiple: null } };
const KNOWN = [...FIXTURE_COINS, ALON];
const WALLET = `0x${"1".repeat(64)}`;

const { document, window } = installTestDom(`http://127.0.0.1/trade?coin=${KESTREL.coinType}`);
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { LaunchpadSignerSourceProvider } = await import("#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx");
const { createSessionSignerSource } = await import("#web/components/launchpad/trade/session-signer.ts");
const { FeedOverlaysProvider } = await import("../feed-ui/shell-bridge.tsx");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { coinKey } = await import("#web/components/launchpad/market-stream-hub.ts");
const { createCommitQuotes } = await import("../commit/commit-quote.ts");
const { commitSaleOf, commitViewerOf } = await import("../commit/commit-view.ts");
const { TradeForm } = await import("./TradeForm.tsx");
const { useTradeCoin } = await import("./use-trade-coin.ts");
const { useTradePage } = await import("./use-trade-page.ts");

const { publishMarket } = await import("#web/components/launchpad/trade/orders/order-store.ts");
const { suiCoin } = await import("../app-home/swap/swap-dialog-model.ts");

const ignore = () => undefined;
const SUI = suiCoin();
/** Where the coin trades: a pool paid in SUI. */
const KESTREL_VIEW = { coinType: KESTREL.coinType, poolKey: "pool", decimals: 9, quote: SUI, launch: null, major: false, supply: null, graduation: null } satisfies MarketView;

/** The page's state and its form, with a wallet to change. The chart and the lists around them are not here. */
function Page({ owner }: Readonly<{ owner: string }>) {
  const [held, setHeld] = useState(false);
  const { state, openCoin, followForm, pickType } = useTradePage({ owner, held });
  const { coin } = useTradeCoin(state.coin, KNOWN);
  return <>
    <button data-row="" onClick={() => openCoin(coinKey(LUMEN.coinType)!)}>Lumen</button>
    <TradeForm balances={null} closed={false} coin={coin} onForm={({ type, side }) => followForm(type, side)} onHeld={setHeld} onSide={ignore} onSwap={() => pickType("swap", "buy")} retry={null} state={state} view={state.coin === coinKey(KESTREL.coinType) ? KESTREL_VIEW : undefined} />
  </>;
}

async function open(t: TestContext, commitKit?: CommitKit) {
  const sent: TradeSendInput[] = [];
  const quoted = Promise.withResolvers<void>();
  const traded = Promise.withResolvers<TradeSendResult>();
  const sale = { phase: "open" };
  /** The price for a press is late, after the one on screen. */
  let held = false;
  window.history.replaceState(null, "", `/trade?coin=${KESTREL.coinType}`);
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url);
    if (path.includes("/trades/quote")) {
      const body = JSON.parse(String(init?.body)) as SocialTradeQuoteRequest;
      if (held) await quoted.promise;
      return Response.json(fixtureQuote(body, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now()));
    }
    if (path.includes(`/presales/${ALON_ID}`)) return Response.json({ ...ALON_READ, presale: { ...ALON_READ.presale, start_ms: Date.now() - 3_600_000, end_ms: Date.now() + 3_600_000, phase: sale.phase } });
    if (path.includes("balance_coin")) return Response.json({ address: WALLET, coin_type: new URL(path, "https://blast.test").searchParams.get("balance_coin"), atoms: "412380000000", as_of_ms: Date.now() });
    if (path.includes("identity=1")) return Response.json({ address: WALLET, signer: "wallet", fee: "sponsored", coins: null, as_of_ms: 1 });
    return Response.json({}, { status: 503 });
  });
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  const client = createTestQueryClient();
  // It names no wallet: an order is drawn, and none can be signed.
  const signers = createSessionSignerSource();
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  const send = async (ask: TradeSendInput) => { sent.push(ask); return traded.promise; };
  const render = (owner: string) => act(async () => root.render(withQueryClient(client, (
    <AppRouterContext value={{} as never}><SearchParamsContext value={new URLSearchParams(window.location.search)}>
      <SocialViewerProvider signedIn getAccessToken={async () => null}>
        <FeedOverlaysProvider value={{ tradeKit: { send }, commitKit } as never}><LaunchpadSignerSourceProvider source={signers.source}><Page owner={owner} /></LaunchpadSignerSourceProvider></FeedOverlaysProvider>
      </SocialViewerProvider>
    </SearchParamsContext></AppRouterContext>
  ))));
  await render(WALLET);
  const field = () => container.querySelector<HTMLInputElement>('input[inputmode="decimal"]');
  const button = () => container.querySelector<HTMLButtonElement>("[data-trade]")!;
  return {
    sent, quoted, traded, render, button, container,
    launch: () => act(async () => {
      sale.phase = "trading";
      client.setQueryData(queryKeys.presales.detail(ALON_ID), { ...ALON_READ, presale: { ...ALON_READ.presale, phase: "trading", price_usd: null } });
    }),
    title: () => container.querySelector("h2")?.textContent,
    pays: () => field()?.value,
    type: async (text: string) => {
      const input = await waitFor(() => { const at = field(); return at && !at.readOnly && at; }, "a form to type in", 5_000);
      await act(async () => { setInputValue(input, text); input.dispatchEvent(testEvent("input")); });
    },
    press: async (verb: string) => {
      await waitFor(() => button().textContent === verb && button().getAttribute("aria-disabled") !== "true", `${verb}, not ${button().textContent}`, 5_000);
      held = true;
      await act(async () => { button().focus(); button().click(); });
    },
    row: () => act(async () => container.querySelector<HTMLElement>("[data-row]")!.click()),
    /** Back or Forward to another address of the page. */
    back: (search: string) => act(async () => { window.history.replaceState(null, "", `/trade?${search}`); window.dispatchEvent(testEvent("popstate")); }),
    settle: () => act(async () => settleQueries(client)),
  };
}

test("Back or a row while a price is late or the wallet signs changes nothing: what was pressed is what is sent", async (t) => {
  const page = await open(t);
  await page.type("2.5");
  await page.press("Buy KSTL");
  await page.row();
  await page.back(`type=limit&coin=${LUMEN.coinType}`);
  assert.deepEqual([page.title(), page.pays()], ["Swap", "2.5"], "the form that waits for its price stands");
  await act(async () => page.quoted.resolve());
  await waitFor(() => page.sent.length, "the trade", 5_000);
  const { coins, quote } = page.sent[0]!;
  assert.deepEqual([coins.in.symbol, coins.out.symbol, quote.amount_in], ["SUI", "KSTL", "2500000000"]);
  assert.deepEqual([page.title(), page.pays()], ["Swap", "2.5"], "and while the wallet signs");
  await act(async () => page.traded.resolve({ status: "traded", title: "Bought KSTL", digest: null }));
  await waitFor(() => page.title() === "Limit order", "the address the page was sent to meanwhile", 5_000);
  assert.equal(page.sent.length, 1);
});

test("a swap that has not settled is never sent a second time, and keeps its form", async (t) => {
  const page = await open(t);
  await page.type("2.5");
  await page.press("Buy KSTL");
  await act(async () => { page.quoted.resolve(); page.traded.resolve({ status: "pending", title: "Trade sent", digest: "unsettled" }); });
  await waitFor(() => page.sent.length, "the trade", 5_000);
  await page.settle();
  await act(async () => page.button().click());
  await page.row();
  await page.settle();
  assert.equal(page.sent.length, 1);
});

test("a typed amount waits for its coin to come back, and is gone with its wallet", async (t) => {
  const page = await open(t);
  await page.type("2.5");
  await page.row();
  await waitFor(() => page.pays() === "", "the other coin's own form, empty", 5_000);
  await page.back(`coin=${KESTREL.coinType}`);
  await waitFor(() => page.pays() === "2.5", "what was typed for this coin", 5_000);
  await page.render(`0x${"2".repeat(64)}`);
  await waitFor(() => page.pays() === "", "a form with nothing of the last wallet in it", 5_000);
});

test("a limit on a coin still in presale says so and leads to its form, which is an ordinary swap once it trades", async (t) => {
  const page = await open(t);
  await page.back(`type=limit&coin=${ALON.coinType}`);
  await waitFor(() => page.button().textContent === "ALON is still in presale", "why no limit can be placed", 5_000);
  await act(async () => page.button().click());
  await waitFor(() => page.title() === "Swap", "the Swap type", 5_000);
  // No commit kit here, so the presale's page stands in for its form.
  await waitFor(() => page.container.querySelector(`a[href="/presale/${ALON_ID}"]`), "the presale's own way in", 5_000);
  await page.launch();
  await waitFor(() => !page.container.querySelector(`a[href="/presale/${ALON_ID}"]`) && page.pays() === "", "an ordinary swap with nothing typed", 5_000);
  await page.back(`type=limit&coin=${ALON.coinType}`);
  await waitFor(() => page.title() === "Limit order" && !page.button().textContent!.includes("presale"), "a limit that waits for its price", 5_000);
});

test("a buy into a presale that went in leaves an empty form on the page, so a second press sends nothing", async (t) => {
  // A sale that takes the coin the form pays with, so no price is needed first.
  const detail = { ...ALON_READ, presale: { ...ALON_READ.presale, quote_symbol: SUI.symbol, quote_type: SUI.coinType, start_ms: Date.now() - 3_600_000, end_ms: Date.now() + 3_600_000 } };
  const facts = commitSaleOf(detail, { suiUsd: null })!;
  const quotesClient = createTestQueryClient();
  const quotes = createCommitQuotes<CommitFacts>({ client: quotesClient, read: async () => ({
    detail, sale: facts, viewer: { ...commitViewerOf({ sale: facts, wallet: null, entry: null, allowlist: null }), quoteBalance: 50 }, wallet: { ...WALLET_FACTS, address: WALLET }, blockers: [], proof: null,
  }) });
  t.after(() => { quotes.dispose(); quotesClient.clear(); });
  let sends = 0;
  const page = await open(t, { quotes, quotePayment: async () => assert.fail("the sale takes SUI"), signedIn: true, signIn: ignore, deposit: ignore, send: async (_facts, _input, options) => {
    sends += 1;
    options?.onConfirmed?.();
    return { status: "sent", digest: "presale-buy" } as Awaited<ReturnType<CommitKit["send"]>>;
  } });
  await page.back(`coin=${ALON.coinType}`);
  const go = () => page.container.querySelector<HTMLButtonElement>('[id^="go-"]');
  await waitFor(go, "the presale's form", 5_000);
  await page.type("12");
  await waitFor(() => go()!.getAttribute("aria-disabled") !== "true", "a ready button", 5_000);
  await act(async () => go()!.click());
  await waitFor(() => sends === 1 && page.pays() === "", "an empty form after the buy", 5_000);
  await act(async () => go()!.click());
  assert.equal(sends, 1);
});

test("an amount goes from Swap to Limit and back, but text an order refuses never becomes a number in Swap", async (t) => {
  const page = await open(t);
  await act(async () => publishMarket(KESTREL.coinType, { observed: Date.now(), poolKey: "cetus:0x9", cap: 20_000, quotePerToken: 0.1, quoteUsd: 3, quote: SUI }));
  t.after(() => publishMarket(KESTREL.coinType, null));
  await page.type("2.5");
  await page.back(`type=limit&coin=${KESTREL.coinType}`);
  await waitFor(() => page.title() === "Limit order" && page.pays() === "2.5", "the amount typed in Swap", 5_000);
  await page.type("1,00");
  await waitFor(() => page.container.textContent!.includes("Remove the comma"), "why it cannot be placed", 5_000);
  await page.back(`coin=${KESTREL.coinType}`);
  await waitFor(() => page.title() === "Swap" && page.pays() === "", "an empty swap", 5_000);
  await page.back(`type=limit&coin=${KESTREL.coinType}`);
  await waitFor(() => page.title() === "Limit order" && page.pays() !== undefined, "the limit again", 5_000);
  await page.type("1,500");
  await page.back(`coin=${KESTREL.coinType}`);
  await waitFor(() => page.title() === "Swap" && page.pays() === "1,500", "a number both forms read", 5_000);
  await page.back(`type=limit&coin=${KESTREL.coinType}`);
  await waitFor(() => page.title() === "Limit order" && page.pays() === "1,500", "and back", 5_000);
  await page.render(`0x${"3".repeat(64)}`);
  await waitFor(() => page.pays() === "", "nothing of the last wallet in a limit", 5_000);
});
