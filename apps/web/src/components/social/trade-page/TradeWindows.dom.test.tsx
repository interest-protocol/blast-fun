import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";
import { DEFAULT_SWAP_MODE, FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { fixtureQuote } from "../../../../test/fixtures/social/coins/swap-fixture.ts";
import { installTestDom, recordAnimations, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { ALON_ID, ALON_READ } from "../../../../test/fixtures/social/commit/alon.ts";
import { WALLET_FACTS } from "../../../../test/fixtures/social/commit/wallet-reads.ts";
import type { CommitFacts, CommitKit } from "../commit/commit-kit.ts";
import type { MarketView } from "./trade-market-view.ts";
import type { TradeSendInput, TradeSendResult } from "../trade/trade-kit.ts";

const KESTREL = FIXTURE_COINS[2]!;
const LUMEN = FIXTURE_COINS[3]!;
const USDC = FIXTURE_COINS[0]!;
/** A coin whose presale is open, as the picker names it. */
const ALON = { ...LUMEN, key: ALON_ID, coinType: ALON_READ.presale.sale_token, symbol: "ALON", name: "Alon", presale: { presaleId: ALON_ID, venue: "", trading: false, inPresale: true, multiple: null } };
const KNOWN = [...FIXTURE_COINS, ALON];
const WALLET = `0x${"1".repeat(64)}`;

const { document, window } = installTestDom(`http://127.0.0.1/trade?coin=${KESTREL.coinType}`);
const { act, useEffect, useState } = await import("react");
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
const { TradeWindows, useTradeWindows } = await import("./TradeWindows.tsx");
const { useTradeCoin } = await import("./use-trade-coin.ts");
const { useTradePage } = await import("./use-trade-page.ts");

const { publishMarket } = await import("#web/components/launchpad/trade/orders/order-store.ts");
const { suiCoin } = await import("../app-home/swap/swap-dialog-model.ts");

const ignore = () => undefined;
const SUI = suiCoin();
/** Where the coin trades: a pool paid in SUI. */
const KESTREL_VIEW = { coinType: KESTREL.coinType, poolKey: "pool", decimals: 9, quote: SUI, launch: null, major: false, supply: null, graduation: null } satisfies MarketView;

type Asking = "buy" | "limit" | "dca";

/** The page's coin and its windows, with a wallet to change. The chart and the board around them are not here. */
function Page({ owner, onHold }: Readonly<{ owner: string; onHold: (hold: (held: boolean) => void) => void }>) {
  const [held, setHeld] = useState(false);
  useEffect(() => onHold(setHeld), [onHold]);
  const { state, openCoin, followForm } = useTradePage({ owner, held });
  const { coin } = useTradeCoin(state.coin, KNOWN);
  const windows = useTradeWindows({ state, coin });
  const ask = (asking: Asking) => () => asking === "buy" ? windows.openSwap("buy") : windows.openOrder(asking);
  return <>
    <output data-on="">{coin?.symbol}</output>
    <button data-row="" onClick={() => openCoin(coinKey(LUMEN.coinType)!)}>Lumen</button>
    {(["buy", "limit", "dca"] as const).map((asking) => <button data-ask={asking} key={asking} onClick={ask(asking)}>{asking}</button>)}
    <TradeWindows balances={null} closed={false} coin={coin} held={held} holdings={[]} onCoin={(next) => openCoin(coinKey(next.coinType)!)} onForm={(on) => followForm(on.type, on.side)} onHeld={setHeld} onSide={ignore}
      price={null} retry={null} state={state} view={state.coin === coinKey(KESTREL.coinType) ? KESTREL_VIEW : null} windows={windows} />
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
  const motion = recordAnimations();
  let hold: (held: boolean) => void = ignore;
  const keep = (set: typeof hold) => { hold = set; };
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
        <FeedOverlaysProvider value={{ tradeKit: { send }, commitKit } as never}><LaunchpadSignerSourceProvider source={signers.source}><Page onHold={keep} owner={owner} /></LaunchpadSignerSourceProvider></FeedOverlaysProvider>
      </SocialViewerProvider>
    </SearchParamsContext></AppRouterContext>
  ))));
  await render(WALLET);
  const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].findLast((open) => open.getAttribute("aria-hidden") !== "true" && !open.hasAttribute("data-closed"));
  const field = () => dialog()?.querySelector<HTMLInputElement>('input[inputmode="decimal"]');
  const button = () => dialog()!.querySelector<HTMLButtonElement>("[data-trade]")!;
  const click = async (target: HTMLElement | null | undefined) => {
    assert.ok(target, "something to press");
    await act(async () => target.click());
    await act(async () => motion.finishAll());
  };
  return {
    sent, quoted, traded, render, button, dialog, click,
    ask: (asking: Asking) => click(container.querySelector<HTMLElement>(`[data-ask="${asking}"]`)),
    close: () => click(dialog()?.querySelector<HTMLElement>('[aria-label="Close"]')),
    hold: (held: boolean) => act(async () => hold(held)),
    on: () => container.querySelector("[data-on]")!.textContent,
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
  };
}

test("Back or a row while a price is late or the wallet signs changes nothing: what was pressed is what is sent", async (t) => {
  const page = await open(t);
  await page.ask("buy");
  await page.type("2.5");
  await page.press("Buy KSTL");
  await page.row();
  await page.back(`coin=${LUMEN.coinType}`);
  assert.deepEqual([page.on(), page.pays()], ["KSTL", "2.5"], "the form that waits for its price stands");
  await act(async () => page.quoted.resolve());
  await waitFor(() => page.sent.length, "the trade", 5_000);
  const { coins, quote } = page.sent[0]!;
  assert.deepEqual([coins.in.symbol, coins.out.symbol, quote.amount_in], ["SUI", "KSTL", "2500000000"]);
  await act(async () => page.traded.resolve({ status: "traded", title: "Bought KSTL", digest: null }));
  await waitFor(() => page.on() === "LUMN", "the address the page was sent to meanwhile", 5_000);
  assert.equal(page.sent.length, 1);
});

test("a new limit says why it cannot be placed, and its window stays while the wallet has the press", async (t) => {
  const page = await open(t);
  await page.back(`coin=${LUMEN.coinType}`);
  await page.ask("limit");
  assert.match(page.dialog()!.textContent!, /Limit order.*LUMN.*No Limit for LUMN/);
  await page.hold(true);
  await page.close();
  assert.ok(page.dialog(), "an order on its way stays in sight");
  await page.hold(false);
  await page.close();
  await waitFor(() => !page.dialog(), "the window closes");
});

test("a limit on a coin still in presale says so and leads to its form", async (t) => {
  const page = await open(t);
  await page.back(`coin=${ALON.coinType}`);
  await page.ask("limit");
  await waitFor(() => page.button().textContent === "ALON is still in presale", "why no limit can be placed", 5_000);
  await act(async () => page.button().click());
  // No commit kit here, so the presale's page stands in for its form.
  await waitFor(() => page.dialog()?.querySelector(`a[href="/presale/${ALON_ID}"]`), "the presale's own way in", 5_000);
});

test("an amount goes from Swap to Limit and back, stays with its coin, and is gone with its wallet", async (t) => {
  const page = await open(t);
  await act(async () => publishMarket(KESTREL.coinType, { observed: Date.now(), poolKey: "cetus:0x9", cap: 20_000, quotePerToken: 0.1, quoteUsd: 3, quote: SUI }));
  t.after(() => publishMarket(KESTREL.coinType, null));
  await page.ask("buy");
  await page.type("2.5");
  await page.close();
  await page.ask("limit");
  await waitFor(() => page.pays() === "2.5", "the amount typed in Swap", 5_000);
  await page.type("1,00");
  await waitFor(() => page.dialog()!.textContent!.includes("Remove the comma"), "why it cannot be placed", 5_000);
  await page.close();
  await page.ask("buy");
  await waitFor(() => page.pays() === "", "text an order refuses never becomes a number in Swap", 5_000);
  await page.type("3");
  await page.close();
  await page.row();
  await page.ask("buy");
  await waitFor(() => page.pays() === "", "the other coin's own form, empty", 5_000);
  await page.close();
  await page.back(`coin=${KESTREL.coinType}`);
  await page.ask("limit");
  await waitFor(() => page.pays() === "3", "what was typed for this coin", 5_000);
  await page.render(`0x${"2".repeat(64)}`);
  await waitFor(() => page.pays() === "", "nothing of the last wallet", 5_000);
});

test("the coin list over a limit keeps all that was typed under it", async (t) => {
  const page = await open(t);
  await act(async () => publishMarket(KESTREL.coinType, { observed: Date.now(), poolKey: "cetus:0x9", cap: 20_000, quotePerToken: 0.1, quoteUsd: 3, quote: SUI }));
  t.after(() => publishMarket(KESTREL.coinType, null));
  await page.ask("limit");
  await page.type("2.5");
  const field = page.dialog()!.querySelector('input[inputmode="decimal"]');
  await page.click(page.dialog()!.querySelector<HTMLElement>('[aria-label="KSTL. Change coin"]'));
  await page.click(page.dialog()!.querySelector<HTMLElement>('[aria-label="Back"]'));
  assert.equal(page.dialog()!.querySelector('input[inputmode="decimal"]'), field, "the same form");
  assert.equal(page.pays(), "2.5");
});

test("an open swap goes along with the page to another coin", async (t) => {
  const page = await open(t);
  await page.ask("buy");
  await page.type("2.5");
  await page.row();
  await waitFor(() => page.button()?.textContent !== "Buy KSTL" && page.dialog()?.textContent?.includes("LUMN"), "the form of the coin the page is on", 5_000);
  assert.equal(page.pays(), "", "with nothing typed for it yet");
});

test("a swap waits in sight for a coin that is not read yet, and a closed one never opens by itself", async (t) => {
  const page = await open(t);
  await page.ask("buy");
  await page.type("2.5");
  await page.back("coin=0xabc::far::FAR");
  await waitFor(() => !page.pays() && page.dialog(), "no form of the coin before it", 5_000);
  assert.equal(page.dialog()!.querySelector("input"), null);
  await page.close();
  await waitFor(() => !page.dialog(), "the window closes");
  await page.back(`coin=${KESTREL.coinType}`);
  await waitFor(() => page.on() === "KSTL", "the page on a coin it knows", 5_000);
  assert.equal(page.dialog(), undefined);
});

test("an amount that was spent is gone from the next form, also when this one is left at once", async (t) => {
  const page = await open(t);
  await page.ask("buy");
  await page.type("2.5");
  await page.press("Buy KSTL");
  await act(async () => page.quoted.resolve());
  await waitFor(() => page.sent.length, "the trade", 5_000);
  await act(async () => page.traded.resolve({ status: "traded", title: "Bought KSTL", digest: null }));
  await waitFor(() => page.button()?.textContent !== "Buy KSTL", "the trade is over", 5_000);
  await page.close();
  await waitFor(() => !page.dialog(), "the window closes");
  await page.ask("buy");
  await waitFor(() => page.pays() === "", `an empty form, not ${page.pays()}`, 5_000);
});

test("what was paid for USDC in SUI is gone too, though the form keeps it as a sale of SUI", async (t) => {
  const page = await open(t);
  await page.back(`coin=${USDC.coinType}`);
  await waitFor(() => page.on() === "USDC", "the page on USDC", 5_000);
  await page.ask("buy");
  await page.type("2.5");
  await page.press("Swap");
  await act(async () => page.quoted.resolve());
  await waitFor(() => page.sent.length, "the trade", 5_000);
  const { coins } = page.sent[0]!;
  assert.deepEqual([coins.in.symbol, coins.out.symbol], ["SUI", "USDC"]);
  await act(async () => page.traded.resolve({ status: "traded", title: "Swapped", digest: null }));
  await waitFor(() => page.button()?.textContent === "Swapped", "the trade is over", 5_000);
  await page.close();
  await waitFor(() => !page.dialog(), "the window closes");
  await page.ask("buy");
  await waitFor(() => page.pays() === "", `an empty form, not ${page.pays()}`, 5_000);
});

test("a swap that Sui confirms late frees its form, and what it spent is gone", async (t) => {
  const page = await open(t);
  let now: "pending" | "confirmed" = "pending";
  await page.ask("buy");
  await page.type("2.5");
  await page.press("Buy KSTL");
  await act(async () => page.quoted.resolve());
  await waitFor(() => page.sent.length, "the trade", 5_000);
  assert.equal(page.sent[0]!.trackPending, true, "the follow-up check is asked for");
  await act(async () => page.traded.resolve({ status: "pending", title: "Sent", digest: "late", recheck: async () => now }));
  await page.row();
  assert.equal(page.on(), "KSTL", "the page waits while nobody knows");
  now = "confirmed";
  await act(async () => window.dispatchEvent(testEvent("focus")));
  await waitFor(() => page.on() === "LUMN" || page.pays() === "", "the form is free", 5_000);
  await page.close();
  await waitFor(() => !page.dialog(), "the window closes");
  await page.back(`coin=${KESTREL.coinType}`);
  await page.ask("buy");
  await waitFor(() => page.pays() === "", `an empty form, not ${page.pays()}`, 5_000);
});
