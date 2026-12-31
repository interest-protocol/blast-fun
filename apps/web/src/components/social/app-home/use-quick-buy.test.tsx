import assert from "node:assert/strict";
import test from "node:test";

import { wordsOf } from "../../../../test/fixtures/generated-picture.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { ReactNode } from "react";

import { PRESET_DEFAULT_PREFS, presetPrefsCookieLine, type PresetPrefs } from "#web/components/blast-ui/preset-prefs.ts";
import type { TradeKit } from "../trade/trade-kit";
import type { UseSocialAccount } from "../use-social-account";
import type { RowBuy } from "./phone-home-model";
import type { QuickBuys } from "./use-home-controller";
import type { QuickBuyTap } from "./use-quick-buy";

const { document } = installTestDom();
const { act, useLayoutEffect, useState } = await import("react");
const { createRoot, hydrateRoot } = await import("react-dom/client");
const { renderToString } = await import("react-dom/server");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { FeedOverlaysProvider } = await import("../feed-ui/shell-bridge");
const { SocialViewerProvider } = await import("../SignInGate");
const { SocialAccountContext } = await import("../use-social-account");
const { createQuickBuys } = await import("./use-home-controller");
const { dropWaitingBuys, tradeRounds } = await import("../trade/trade-rounds.ts");
const { keepOpenTrade } = await import("#web/components/launchpad/trade/open-trade.ts");
const { fixtureTradeQuote } = await import("../../../../test/fixtures/social/trade/trade-fixtures.ts");
const { withinPress } = await import("./portfolio/exact-balance.ts");
const { useQuickBuy } = await import("./use-quick-buy.tsx");
const { PresetPrefsProvider, usePresetPrefs } = await import("#web/components/blast-ui/use-preset-prefs.tsx");
const { MOST_BUYS } = await import("#web/components/blast-ui/blocks/home/desktop/buy-mode.ts");
const { dismissToast } = await import("#web/components/blast-ui/toast-actions.ts");
const { setDevicePref } = await import("#web/components/blast-ui/device-prefs.ts");

const NOVA = "0xc01::nova::NOVA";
const buy = {
  route: "swap", pay: "sui", amount: "2", pill: { amount: "2", coin: "SUI", enough: true },
  action: { side: "buy", slippageBps: 100, coin: { coin_type: NOVA, symbol: "NOVA", decimals: 9, icon_url: null } },
} as unknown as RowBuy;
const ACCOUNT = { status: "ready", account: { account_id: "account", wallets: [{ address: "0xa11ce", kind: "embedded" }] }, refresh: () => {} } as unknown as UseSocialAccount;
const words = () => [...document.querySelectorAll("[data-sonner-toast]")].map((toast) => wordsOf(toast).replace(/\s+/g, " ")).join(" / ");

/** Home over the wallet in the shell, each with its own buy buttons. */
async function open(t: import("node:test").TestContext, quote: TradeKit["quote"], batch: () => Promise<unknown> = async () => ({ refused: "never sent" }), push: (href: string) => void = () => {}, row: ReactNode = null) {
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 503 }));
  const kit = {
    signedIn: true, signIn: () => {}, wallet: async () => null, send: async () => { throw new Error("never sent"); },
    quote, batch,
  } as unknown as TradeKit;
  const quickBuys = createQuickBuys();
  const busy = () => quickBuys.read().busy.has("nova");
  const taps: Record<string, QuickBuyTap> = {};
  function Board({ name, store }: Readonly<{ name: string; store: QuickBuys }>) {
    const quick = useQuickBuy(store);
    useLayoutEffect(() => { taps[name] = quick.tap; });
    return null;
  }
  const client = createTestQueryClient();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  const other = createQuickBuys();
  const page = (home: boolean, session = "first") => act(async () => root.render(
    <AppRouterContext value={{ push, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never}>
      {withQueryClient(client, <SocialViewerProvider signedIn sessionIdentity={session} getAccessToken={async () => null}>
        <SocialAccountContext value={ACCOUNT}><FeedOverlaysProvider value={{ tradeKit: kit, trading: true }}><ToastProvider>{home && <Board name="home" store={quickBuys} />}<Board name="portfolio" store={other} />{row}</ToastProvider></FeedOverlaysProvider></SocialAccountContext>
      </SocialViewerProvider>)}
    </AppRouterContext>,
  ));
  await page(true);
  return { busy, page, quickBuys, taps };
}
/** What the browser reports for a pointer. Letting go on a button is a pointerup, then its click. */
const point = (type: "pointerdown" | "pointerup" | "pointercancel", on: Element, pointerId = 1) =>
  on.dispatchEvent(Object.assign(new window.Event(type, { bubbles: true }), { pointerId }));
const pointerClick = (on: Element, pointerId = 1) =>
  on.dispatchEvent(Object.assign(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }), { pointerId }));
const letGo = (on: Element, pointerId = 1) => {
  point("pointerup", on, pointerId);
  pointerClick(on, pointerId);
};
const at = { key: "nova", href: "/coin/nova", symbol: "NOVA", walletAddress: "0xa11ce" };

test("from the press to its result a buy always shows a sign: Buying at once, and a busy button until the result is on the page", async (t) => {
  let answer: (failed: Error) => void = () => {};
  let quotes = 0;
  const { busy, page, quickBuys, taps } = await open(t, () => { quotes += 1; return new Promise((_, reject) => { answer = reject; }); });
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
  assert.match(atRelease!, /NOVA not bought\. Nothing was sent\. Try again\./, "the result was already on the page");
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
  taps.home!(buy, { ...at, route: new Promise((resolve) => { routed = resolve; }) });
  assert.ok(busy(), "busy before the route is known");
  await waitFor(() => words().includes("Buying NOVA for 2 SUI"), "Buying before the route is known");
  taps.portfolio!(buy, { ...at, key: NOVA });
  assert.equal(quotes, 2, "the other list waits");

  // The press goes on without its page, and says how it ended on the next one.
  await waitFor(() => !words().includes("not bought"), "the last result has gone");
  await page(false);
  routed(buy);
  await waitFor(() => quotes === 3, "it is priced without its page");
  answer(new Error("offline"));
  await waitFor(() => words().includes("NOVA not bought. Nothing was sent. Try again."), "its result");
  await waitFor(() => !words().includes("Buying"), "and Buying does not stay");
  assert.ok(!busy());

  // Another account never sees a trade the last one left on its way.
  taps.portfolio!(buy, { ...at, key: NOVA });
  await waitFor(() => words().includes("Buying NOVA for 2 SUI"), "a buy on its way");
  await page(false, "other");
  await waitFor(() => !words().includes("NOVA"), "it closes with the change of account");
  answer(new Error("offline"));
  await waitFor(() => [...tradeRounds.getState().values()].every(({ out, next }) => out === null && next === null), "the end of that buy");
  assert.doesNotMatch(words(), /NOVA/, "and neither does its end");
});

test("each click of Blast mode is its own buy, a ⚡ meanwhile is not, and Settings can prevent the second one", async (t) => {
  t.after(() => setDevicePref("oneBuy", false));
  const answers: ((failed: Error) => void)[] = [];
  const { busy, taps } = await open(t, () => new Promise((_, reject) => { answers.push(reject); }));
  const click = () => taps.home!(buy, { ...at, again: true });
  for (let count = 0; count < MOST_BUYS + 1; count += 1) click();
  taps.home!(buy, at);
  await waitFor(() => answers.length > 0, "the prices");
  await waitFor(() => words().includes("Already buying NOVA. One press is enough."), "the ⚡ and one click too many say why");
  assert.equal(answers.length, MOST_BUYS);
  for (const answer of answers.splice(1)) answer(new Error("offline"));
  await waitFor(() => [...tradeRounds.getState().values()].every(({ next }) => next?.coins.length === 1), "one of them is still on its way");
  assert.ok(busy(), "so the ⚡ stays busy");

  setDevicePref("oneBuy", true);
  click();
  assert.equal(answers.length, 1);
  answers.pop()!(new Error("offline"));
  await waitFor(() => !busy(), "all of them ended");
  click();
  await waitFor(() => answers.length === 1, "one at a time still buys");
  answers.pop()!(new Error("offline"));
  await waitFor(() => !busy(), "its end");
});

test("buys stopped together before they left say so once, and the coin takes a click again", async (t) => {
  const { busy, taps } = await open(t, () => new Promise(() => {}));
  for (let count = 0; count < 3; count += 1) taps.home!(buy, { ...at, again: true });
  assert.ok(busy());
  assert.equal(dropWaitingBuys(at.walletAddress), true);
  assert.ok(!busy());
  await waitFor(() => words().includes("Waiting buys canceled"), "the one message");
  assert.equal(words().split("canceled").length, 2);
  assert.doesNotMatch(words(), /not bought/);
});

test("a press on the page's first render waits for the session, and never asks a trader to sign in", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 503 }));
  const quickBuys = createQuickBuys();
  let firstTap: QuickBuyTap | undefined;
  function Board() {
    const { tap } = useQuickBuy(quickBuys);
    useLayoutEffect(() => { firstTap ??= tap; });
    return null;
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
    const quick = useQuickBuy(quickBuys);
    useLayoutEffect(() => { tap = quick.tap; });
    return null;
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

test("a last buy nobody can say the end of lets no second one go, in Blast mode too, and the message opens the coin's form", async (t) => {
  window.localStorage.clear();
  t.after(() => window.localStorage.clear());
  const signs = "0x00000000000000000000000000000000000000000000000000000000000a11ce";
  const quote = (async (request) => ({ status: "ok", quote: fixtureTradeQuote(request, { signedIn: true, nowMs: Date.now(), wallet: { coins: [{ coin_type: request.in_coin, atoms: request.amount_in }] } as never }) })) as TradeKit["quote"];
  const opened: string[] = [];
  const { busy, taps } = await open(t, quote, async () => ({
    api: { getAccessToken: async () => "token", fetch: () => assert.fail("nothing is asked of the server") },
    canSubmit: () => true, stillActive: () => true, moved() {}, client: () => assert.fail("nothing is sent"),
    wallet: async () => ({ address: signs, signer: "privy" }), embedded: () => ({ fee: "sponsored", address: signs, signTransaction: () => assert.fail("nothing is signed") }),
  }), (href) => opened.push(href));
  keepOpenTrade({ coin: NOVA, address: signs }, { digest: "lost", side: "buy", sponsored: false, lastEpoch: null }, Date.now() - 60_000);
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((button) => button.textContent === "Open NOVA");
  for (const again of [undefined, true, true] as const) taps.home!(buy, { ...at, walletAddress: signs, ...(again && { again }) });
  await waitFor(() => buttons().length > 0, "it says so");
  await waitFor(() => !busy(), "and the button is free");
  assert.ok(words().includes("Your last buy may still go through. Open the coin to check it."));
  await act(async () => buttons()[0]!.click());
  assert.deepEqual(opened, [at.href]);
  assert.ok(!busy(), "opening it buys nothing");
});

test("regression: a press never buys an amount another tab set while the old one was on screen", async (t) => {
  const quoted: string[] = [];
  const preset = (amount: string, change: Partial<PresetPrefs> = {}): PresetPrefs => ({ ...PRESET_DEFAULT_PREFS, pay: "sui", amount, amounts: { ...PRESET_DEFAULT_PREFS.amounts, sui: amount }, ...change });
  const store = createQuickBuys();
  function Row() {
    const [{ amount }, update] = usePresetPrefs();
    const { tap } = useQuickBuy(store);
    return <>
      <button data-testid="buy" onClick={() => { quoted.push(`tap ${amount}`); tap({ ...buy, amount, pill: { ...buy.pill, amount } } as RowBuy, at); }}>Buy {amount}</button>
      <button data-testid="set" onClick={() => update(() => preset("9"))}>Set 9</button>
    </>;
  }
  document.cookie = presetPrefsCookieLine(preset("2"), false);
  t.after(() => { document.cookie = presetPrefsCookieLine(PRESET_DEFAULT_PREFS, false); });
  let quotes = 0;
  await open(t, async () => { quotes += 1; throw new Error("offline"); }, undefined, undefined, <PresetPrefsProvider initial={preset("2")}><Row /></PresetPrefsProvider>);
  let now = 100_000;
  t.mock.method(performance, "now", () => now);
  const button = (name = "buy") => document.querySelector<HTMLButtonElement>(`[data-testid=${name}]`)!;
  /** Another tab saves a preset; coming back to this one shows it. */
  const back = (prefs: PresetPrefs) => act(async () => {
    document.cookie = presetPrefsCookieLine(prefs, false);
    window.dispatchEvent(new window.Event("focus"));
  });
  const press = async (name = "buy") => {
    point("pointerdown", button(name));
    await act(async () => letGo(button(name)));
  };
  const bought = async (count: number, why: string) => {
    await waitFor(() => quotes === count, why);
    await waitFor(() => !words().includes("Buying"), "its end");
  };

  await back(preset("50"));
  assert.equal(button().textContent, "Buy 50");
  await press();
  await waitFor(() => words().includes("Your Quick Buy just changed. Check it, then press again."), "the press that brought the tab back says why");
  assert.equal(quotes, 0, "and buys nothing");
  now += 1_000;
  await press();
  await bought(1, "the next one buys what it shows");

  // The amount changes between the press and its release, however long the finger stays down.
  point("pointerdown", button());
  await back(preset("70"));
  now += 5_000;
  await act(async () => letGo(button()));
  assert.equal(quotes, 1);
  // A click with no press before it, as assistive tools send.
  await act(async () => button().click());
  await bought(2, "a click after the amount was there to read");

  // The other coin or price limit is a change too; new percents are not, and neither is the trader's own choice here.
  await back(preset("70", { slippageBps: 700 }));
  await press();
  assert.equal(quotes, 2);
  now += 1_000;
  await back(preset("70", { slippageBps: 700, percents: [10, 20, 30] }));
  await press();
  await bought(3, "percents spend nothing");
  await press("set");
  await press();
  await bought(4, "an amount set on this page");
  assert.equal(quoted.at(-1), "tap 9");
});

test("regression: letting go of a Buy buys only the coin and amount that were on it when it was pressed", async (t) => {
  const preset = (pay: PresetPrefs["pay"]): PresetPrefs => ({ ...PRESET_DEFAULT_PREFS, pay, amount: PRESET_DEFAULT_PREFS.amounts[pay] });
  const store = createQuickBuys();
  let swap = () => {};
  function Row() {
    const [{ pay, amount }, update] = usePresetPrefs();
    const { tap } = useQuickBuy(store);
    const [coin, setCoin] = useState("NOVA");
    const toggle = () => update((now) => preset(now.pay === "sui" ? "usdc" : "sui"));
    // Home's own key for the currency.
    useLayoutEffect(() => {
      swap = () => setCoin((now) => now === "NOVA" ? "ORBIT" : "NOVA");
      const key = (event: KeyboardEvent) => { if (event.key === "u") toggle(); };
      document.addEventListener("keydown", key);
      return () => document.removeEventListener("keydown", key);
    });
    const press = () => tap({ ...buy, pay, amount, pill: { ...buy.pill, amount } } as RowBuy, at);
    return <>
      <button data-testid="buy" data-quick-buy="" aria-label={`Quick buy ${amount} ${pay} of ${coin}`} onClick={press}>Buy</button>
      {/* Another coin with the same name. */}
      <button data-testid="next" data-quick-buy="" aria-label={`Quick buy ${amount} ${pay} of ${coin}`} onClick={press}>Buy</button>
      <button data-testid="signal" onClick={press}>Buy</button>
      <button data-testid="pay" onClick={toggle}>Currency</button>
    </>;
  }
  document.cookie = presetPrefsCookieLine(preset("sui"), false);
  t.after(() => { document.cookie = presetPrefsCookieLine(PRESET_DEFAULT_PREFS, false); });
  let quotes = 0;
  await open(t, async () => { quotes += 1; throw new Error("offline"); }, undefined, undefined, <PresetPrefsProvider initial={preset("sui")}><Row /></PresetPrefsProvider>);
  // One moment for everything: which press began first is known without a clock.
  let now = 1_000_000;
  t.mock.method(performance, "now", () => now);
  const button = (name = "buy") => document.querySelector<HTMLButtonElement>(`[data-testid=${name}]`)!;
  const down = (id = 1, name = "buy") => act(async () => { point("pointerdown", button(name), id); });
  const up = (id = 1, name = "buy") => act(async () => letGo(button(name), id));
  const type = (kind: "keydown" | "keyup", key: string) => button().dispatchEvent(new window.KeyboardEvent(kind, { key, bubbles: true }));
  const key = (kind: "keydown" | "keyup", name: string) => act(async () => { type(kind, name); });
  // The browser clicks the focused button in the same turn: on Enter going down, and on the space bar coming up.
  const enter = () => act(async () => { type("keydown", "Enter"); button().click(); });
  const spaceUp = () => act(async () => { type("keyup", " "); button().click(); });
  const stopped = async (release: () => Promise<void>, why: string) => {
    dismissToast("quick-buy-amount");
    await waitFor(() => !words().includes("just changed"), "the last message has gone");
    const before = quotes;
    await release();
    await waitFor(() => words().includes("Your Quick Buy just changed. Check it, then press again."), why);
    assert.equal(quotes, before, why);
  };
  const buys = async (release: () => Promise<void>, why: string) => {
    const before = quotes;
    await release();
    await waitFor(() => quotes === before + 1, why);
    await waitFor(() => !store.read().busy.has(at.key), "its end");
  };
  const press = async () => { await down(); await up(); };

  await down();
  await key("keydown", "u");
  await key("keydown", "Shift");
  await stopped(up, "a mouse button held through U");
  await buys(press, "the next press buys what it shows, however soon");
  await down(1, "signal");
  await key("keydown", "u");
  await stopped(() => up(1, "signal"), "a Buy whose name doesn't say the amount");

  await down();
  await key("keydown", "u");
  await buys(enter, "Enter is a press of its own, on the new amount");
  await stopped(up, "and doesn't answer for the button still held");

  await key("keydown", " ");
  await key("keydown", "u");
  await stopped(spaceUp, "the space bar held through U");
  await key("keydown", " ");
  await buys(spaceUp, "the space bar alone");

  await down(1);
  await down(2, "pay");
  await up(2, "pay");
  await stopped(() => up(1), "one finger on Buy while another changes the currency");

  await down();
  await key("keydown", "u");
  await key("keydown", "u");
  await stopped(up, "the currency changed and is back to what it was");

  await down();
  await stopped(() => up(1, "next"), "let go on the button of another coin");
  await down();
  await act(async () => swap());
  await stopped(up, "the button became another coin's");

  // A press the browser canceled says nothing about the next click, which an assistive tool makes without one.
  await down();
  await key("keydown", "u");
  await act(async () => { point("pointercancel", button()); });
  await buys(() => act(async () => button().click()), "a click alone after a canceled press");
  await act(async () => button("pay").click());
  await buys(() => act(async () => button().click()), "clicks alone");

  // The click of a press can come after another press, and still answers for its own.
  const click = (id: number) => act(async () => { pointerClick(button(), id); });
  await down(1);
  await act(async () => { point("pointerup", button(), 1); });
  await key("keydown", "u");
  await down(2);
  await act(async () => { point("pointerup", button(), 2); });
  await stopped(() => click(1), "a late click");
  await buys(() => click(2), "the press after the change");

  // Every other kind of click has its row in `preset-press.test.ts`. An assistive tool's is told why, and buys the second time.
  now += 1_000;
  await stopped(() => click(9), "a click with no press");
  now += 1_000;
  await buys(() => click(9), "the same click a second later");
});
