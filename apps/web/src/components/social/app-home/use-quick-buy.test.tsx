import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { fixtureTradeQuote, fixtureWallet } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import type { TradeKit } from "../trade/trade-kit";
import type { UseSocialAccount } from "../use-social-account";
import type { RowBuy } from "./phone-home-model";
import type { QuickBuys } from "./use-home-controller";
import type { QuickBuyTap } from "./use-quick-buy";
import { NotSent } from "../trade/trade-turns.ts";

const { document } = installTestDom();
const { act, useLayoutEffect } = await import("react");
const { createRoot, hydrateRoot } = await import("react-dom/client");
const { renderToString } = await import("react-dom/server");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { FeedOverlaysProvider } = await import("../feed-ui/shell-bridge");
const { SocialViewerProvider } = await import("../SignInGate");
const { SocialAccountContext } = await import("../use-social-account");
const { createQuickBuys } = await import("./use-home-controller");
const { withinPress } = await import("./portfolio/exact-balance.ts");
const { useQuickBuy } = await import("./use-quick-buy.tsx");

const NOVA = "0xc01::nova::NOVA";
const buy = {
  route: "swap", pay: "sui", amount: "2", pill: { amount: "2", coin: "SUI", enough: true },
  action: { side: "buy", slippageBps: 100, coin: { coin_type: NOVA, symbol: "NOVA", decimals: 9, icon_url: null } },
} as unknown as RowBuy;
const ACCOUNT = { status: "ready", account: { account_id: "account", wallets: [{ address: "0xa11ce", kind: "embedded" }] }, refresh: () => {} } as unknown as UseSocialAccount;
const words = () => [...document.querySelectorAll("[data-sonner-toast]")].map((toast) => (toast.textContent ?? "").replace(/\s+/g, " ")).join(" / ");

/** Home over the wallet in the shell, each with its own buy buttons. */
async function open(t: import("node:test").TestContext, kit: TradeKit) {
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 503 }));
  const quickBuys = createQuickBuys();
  const busy = () => quickBuys.read().busy.has("nova");
  const taps: Record<string, QuickBuyTap> = {};
  function Board({ name, store }: Readonly<{ name: string; store: QuickBuys }>) {
    const quick = useQuickBuy(store, name === "home" ? "page" : "shell");
    useLayoutEffect(() => { taps[name] = quick.tap; });
    return quick.runner;
  }
  const client = createTestQueryClient();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  const other = createQuickBuys();
  const page = (home: boolean, session = "first", portfolio = true) => act(async () => root.render(
    <AppRouterContext value={{ push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never}>
      {withQueryClient(client, <SocialViewerProvider signedIn sessionIdentity={session} getAccessToken={async () => null}>
        <SocialAccountContext value={ACCOUNT}><FeedOverlaysProvider value={{ tradeKit: kit, trading: true }}><ToastProvider>{home && <Board name="home" store={quickBuys} />}{portfolio && <Board name="portfolio" store={other} />}</ToastProvider></FeedOverlaysProvider></SocialAccountContext>
      </SocialViewerProvider>)}
    </AppRouterContext>,
  ));
  await page(true);
  return { busy, page, quickBuys, taps };
}
const at = { key: "nova", href: "/coin/nova", symbol: "NOVA", walletAddress: "0xa11ce" };

test("from the press to its result a buy always shows a sign: Buying at once, and a busy button until the result is on the page", async (t) => {
  let answer: (failed: Error) => void = () => {};
  let quotes = 0;
  const { busy, page, quickBuys, taps } = await open(t, {
    signedIn: true, signIn: () => {}, wallet: async () => null, send: async () => { throw new Error("never sent"); },
    quote: () => { quotes += 1; return new Promise((_, reject) => { answer = reject; }); },
  });
  const press = () => taps.home!(buy, at);

  press();
  assert.ok(busy(), "the button answers in the same tick, before any request");
  await waitFor(() => words().includes("Buying NOVA for 2 SUI"), "the Buying message");
  press();
  taps.portfolio!(buy, { ...at, key: NOVA });
  await waitFor(() => quotes === 1, "one buy");
  await waitFor(() => words().includes("Already buying NOVA. One press is enough."), "a second press says why it buys nothing");

  // What is on the page at the moment the button lets go.
  let atRelease: string | undefined;
  quickBuys.subscribe(() => { if (!busy()) atRelease ??= words(); });
  answer(new Error("offline"));
  await waitFor(() => !busy(), "the button lets go");
  assert.match(atRelease!, /Couldn’t check the buy/, "the result was already on the page");
  await waitFor(() => !words().includes("Buying"), "Buying is gone");
  assert.equal(quotes, 1, "a second press bought nothing, on this list or another");

  // The route comes too late to buy with: nothing is sent, and the next press works.
  taps.home!(buy, { ...at, route: withinPress(new Promise<RowBuy>(() => {}), 10) });
  await waitFor(() => words().includes("NOVA not bought. Open the coin to buy it.") && !busy(), "a late route ends the press");
  assert.equal(quotes, 1, "a late route buys nothing");
  press();
  await waitFor(() => quotes === 2, "the next press buys");
  answer(new Error("offline"));
  await waitFor(() => !busy(), "and ends");

  // How the coin trades is still being read: the same sign, and the same lock on every list.
  let routed: (buy: RowBuy | null) => void = () => {};
  const curve = { ...buy, route: "curve" } as RowBuy;
  taps.home!(buy, { ...at, route: new Promise((resolve) => { routed = resolve; }) });
  assert.ok(busy(), "busy before the route is known");
  await waitFor(() => words().includes("Buying NOVA for 2 SUI"), "Buying before the route is known");
  taps.portfolio!(buy, { ...at, key: NOVA });
  assert.equal(quotes, 2, "the other list waits");

  // A curve buy runs with its page. Left before its route came: nothing was sent.
  await page(false);
  routed(curve);
  await waitFor(() => words().includes("Nothing was sent"), "a buy that never started says so");
  assert.ok(!words().includes("Buying"), "and Buying does not stay");
  await page(true);
  taps.home!(curve, at);
  await page(false);
  await waitFor(() => words().includes("Couldn’t follow the buy"), "leaving the page says so");
  await waitFor(() => !words().includes("Buying") && !words().includes("Couldn’t check"), "neither Buying nor the last result stays");

  // Another account never sees a trade the last one left on its way.
  taps.portfolio!(buy, { ...at, key: NOVA });
  await waitFor(() => words().includes("Buying NOVA for 2 SUI"), "a buy on its way");
  await page(false, "other");
  await waitFor(() => !words().includes("Buying"), "it closes with the change of account");
});

test("a press on the page's first render waits for the session, and never asks a trader to sign in", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 503 }));
  const quickBuys = createQuickBuys();
  let firstTap: QuickBuyTap | undefined;
  function Board() {
    const { tap, runner } = useQuickBuy(quickBuys, "page");
    useLayoutEffect(() => { firstTap ??= tap; });
    return runner;
  }
  const opened: string[] = [];
  const client = createTestQueryClient();
  const loading = { status: "loading", account: null, refresh: () => {} } as unknown as UseSocialAccount;
  const page = <AppRouterContext value={{ push: (href: string) => opened.push(href), replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never}>
    {withQueryClient(client, <SocialViewerProvider sessionPending signedIn={false}>
      <SocialAccountContext value={loading}><ToastProvider><Board /></ToastProvider></SocialAccountContext>
    </SocialViewerProvider>)}
  </AppRouterContext>;
  const host = document.body.appendChild(document.createElement("div"));
  host.innerHTML = renderToString(page);
  const root = await act(async () => hydrateRoot(host, page));
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  });
  firstTap!(buy, { key: "nova", href: "/coin/nova", symbol: "NOVA" });
  await waitFor(() => words().includes("Loading your account. Try again in a moment."), "the wait message");
  assert.deepEqual(opened, [], "sign-in stays closed");
  assert.equal(quickBuys.read().busy.size, 0, "and nothing buys");
});

test("Sign in again goes to the sign-in page where no sign-in window is there to open", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 503 }));
  const quickBuys = createQuickBuys();
  const opened: string[] = [];
  const client = createTestQueryClient();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  const noWallet = { status: "ready", account: { account_id: "account", wallets: [] }, refresh: () => {} } as unknown as UseSocialAccount;
  let tap: QuickBuyTap | undefined;
  function Board() {
    const quick = useQuickBuy(quickBuys, "page");
    useLayoutEffect(() => { tap = quick.tap; });
    return quick.runner;
  }
  const page = (signedIn: boolean) => act(async () => root.render(
    <AppRouterContext value={{ push: (href: string) => opened.push(href), replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never}>
      {withQueryClient(client, <SocialViewerProvider getAccessToken={async () => null} sessionIdentity="first" signOut={() => page(false)} signedIn={signedIn}>
        <SocialAccountContext value={noWallet}><ToastProvider><Board /></ToastProvider></SocialAccountContext>
      </SocialViewerProvider>)}
    </AppRouterContext>,
  ));
  await page(true);
  await waitFor(() => {
    tap!(buy, { key: "nova", href: "/coin/nova", symbol: "NOVA" });
    return words().includes("Your Blast account has no wallet yet. Sign in again to trade.");
  }, "a reconnect that did not help", 5_000);
  assert.equal(opened.length, 0);
  const signIn = [...document.querySelectorAll<HTMLButtonElement>("[data-sonner-toast] button")].find((button) => button.textContent === "Sign in")!;
  await act(async () => signIn.click());
  await waitFor(() => opened.length > 0, "the sign-in page", 5_000);
  assert.deepEqual(opened.map((href) => href.split("?")[0]), ["/sign-in"]);
});

test("a pool buy that still waits when Home is left is not sent and says so; the wallet's goes on, also when the shell takes the wallet away", async (t) => {
  const lefts: (AbortSignal | undefined)[] = [];
  const { page, taps } = await open(t, {
    signedIn: true, signIn: () => {}, wallet: async () => null,
    quote: async (request) => ({ status: "ok", quote: fixtureTradeQuote(request, { signedIn: true, nowMs: Date.now(), wallet: fixtureWallet() }) }),
    send: async ({ onTurn, left }) => {
      lefts.push(left);
      onTurn?.("waiting");
      await new Promise((resolve) => left?.addEventListener("abort", resolve));
      return { status: "refused", code: "not_sent", message: (left?.reason as NotSent).message };
    },
  });
  const press = (where: string, symbol: string) => {
    const key = symbol.toLowerCase();
    taps[where]!({ ...buy, action: { ...buy.action, coin: { ...buy.action.coin, coin_type: `0xc02::${key}::${symbol}`, symbol } } }, { ...at, key, symbol });
  };
  press("home", "DOG");
  press("portfolio", "CAT");
  await waitFor(() => lefts.length === 2, "both buys in line");
  await page(false);
  await waitFor(() => words().includes("DOG not bought. You left the page before its turn. Nothing was sent."), "the words of the page that was left");
  assert.deepEqual(lefts.map((left) => left?.aborted), [true, false]);
  assert.ok(lefts[0]!.reason instanceof NotSent);
  await page(false, "first", false);
  assert.equal(lefts[1]!.aborted, false, "a phone that is turned leaves nothing");
  assert.ok(!words().includes("CAT not bought"));
});
