import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { APP_HOME_LAUNCHES_WINDOW, APP_HOME_PATH } from "@blast/core/modules/social/contracts/app-home.ts";
import { slowCode } from "../../../../../test/fixtures/social/slow-code.ts";
import { installTestDom, recordAnimations, setInputValue, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import { SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { ALON_READ, TSUI } from "../../../../../test/fixtures/social/commit/alon.ts";
import { ACCESS_TOKEN, WALLET_FACTS, walletReads } from "../../../../../test/fixtures/social/commit/wallet-reads.ts";
import type { CommitSale, CommitViewer } from "@blast/core/modules/social/commit/quote.ts";
import type { CommitFacts, CommitKit } from "../../commit/commit-kit.ts";

const tradingCode = slowCode({ loader: "swap-aggregator-code.ts", load: "loadAggregator", warm: "warmAggregator", code: new URL("./SwapAggregator.tsx", import.meta.url) });

const { document, window } = installTestDom();
const { act, useLayoutEffect, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { ShellActionsProvider, useShellAction, useShellActions } = await import("#web/components/blast-ui/shell-actions.tsx");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { SocialAccountContext } = await import("../../use-social-account");
const { SocialViewerProvider } = await import("../../SignInGate.tsx");
const { ShellSwap } = await import("./ShellSwap.tsx");
const { saveDesktopPrefs } = await import("../desktop/desktop-prefs.ts");
const { DEFAULT_HOTKEYS } = await import("#web/components/blast-ui/blocks/home/desktop/hotkeys.ts");
const { usdcCoin } = await import("./swap-dialog-model.ts");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");
const { FeedOverlaysProvider } = await import("../../feed-ui/shell-bridge.tsx");
const { createCommitQuotes } = await import("../../commit/commit-quote.ts");
const { commitSaleOf, commitViewerOf } = await import("../../commit/commit-view.ts");

async function mount(t: TestContext, signedIn: boolean, phone = false, surface = <ShellSwap home={false} />) {
  const match = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => query === SHELL_PHONE_QUERY ? { ...match(query), matches: phone } : match(query));
  const reads: string[] = [];
  const writes: string[] = [];
  const coins = Promise.withResolvers<Response>();
  const retry = Promise.withResolvers<Response>();
  let searches = 0;
  let boards = 0;
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method && init.method !== "GET" && !String(url).endsWith("/trades/quote")) writes.push(String(url));
    reads.push(String(url));
    if (String(url).includes("/trades/coins?")) return ++searches === 1 ? coins.promise : retry.promise;
    if (String(url).includes(APP_HOME_PATH) && ++boards > 1) return Response.json({
      window: APP_HOME_LAUNCHES_WINDOW, clock_ms: 10, as_of: { checkpoint: 1, timestamp_ms: 10, lag_ms: 0 },
      columns: { new: [], graduating: [], graduated: [] },
    });
    return Response.json({}, { status: 503 });
  });
  const signIn = t.mock.fn();
  const trade = t.mock.fn();
  let run: ReturnType<typeof useShellActions>;
  function Actions() {
    const dispatch = useShellActions();
    useLayoutEffect(() => { run = dispatch; }, [dispatch]);
    useShellAction("openSignIn", signIn);
    useShellAction("openTrade", trade);
    return surface;
  }
  const motion = recordAnimations();
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  const router = { bfcacheId: "test", push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {}, hmrRefresh() {} };
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    assert.deepEqual(writes, []);
  });
  await act(async () => root.render(withQueryClient(client, (
    <AppRouterContext value={router}><SocialAccountContext value={{ status: "signed_out", account: null, refresh() {} }}>
      <SocialViewerProvider callsign={signedIn ? "kai" : null} getAccessToken={signedIn ? ACCESS_TOKEN : undefined} signedIn={signedIn}><ShellActionsProvider><Actions /></ShellActionsProvider></SocialViewerProvider>
    </SocialAccountContext></AppRouterContext>
  ))));
  const open = async (key?: string) => {
    await act(async () => { assert.equal(run("openHomeSwap", key), true); });
    await act(async () => motion.finishAll());
  };
  const close = async () => {
    await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] [aria-label="Close"]')!.click());
    await act(async () => motion.finishAll());
    await waitFor(() => !document.querySelector('[role="dialog"]'), "closed swap");
    const count = reads.length;
    await act(async () => client.invalidateQueries());
    assert.equal(reads.length, count, "a closed swap stays quiet on cache invalidation");
  };
  const byKey = () => act(async () => { assert.equal(run("openSwapByKey"), true); });
  return { client, open, byKey, close, reads, coins, retry, signIn, trade, explicit: () => run("openTrade", "sell") };
}

function findButton(label: string) {
  return [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent.includes(label));
}

const amountField = () => document.querySelector<HTMLInputElement>('[role="dialog"] input[inputmode="decimal"]');

function SwapButton() {
  const run = useShellActions();
  return <button onClick={() => run("openHomeSwap")} type="button">Swap</button>;
}

// First in this file: afterwards the trading code is here.
test("opened by its key before its code is here, Swap keeps what is typed and the keyboard, and gives the keyboard back once, on closing", async t => {
  const code = Promise.withResolvers<void>();
  tradingCode.arrives = code.promise;
  t.after(() => code.resolve());
  const { byKey, close } = await mount(t, true, false, <><ShellSwap home={false} /><SwapButton /></>);
  const opener = findButton("Swap")!;
  opener.focus();
  let returned = 0;
  opener.addEventListener("focus", () => { returned += 1; });
  await byKey();
  await waitFor(() => document.activeElement === amountField(), "the keyboard in the amount while the trading code is on its way");
  const early = amountField()!;
  assert.equal(early.readOnly, false, "a digit typed at once is not lost");
  assert.deepEqual([early.selectionStart, early.selectionEnd], [0, early.value.length], "the first digit replaces the amount Swap opens with");
  await act(async () => { setInputValue(early, "25"); early.dispatchEvent(testEvent("input")); });
  code.resolve();
  const amount = await waitFor(() => { const now = amountField(); return now !== early && now; }, "the trading code");
  await waitFor(() => document.activeElement === amount, "the keyboard in the amount");
  assert.equal(amount.value, "25");
  assert.deepEqual([amount.selectionStart, amount.selectionEnd], [2, 2], "the next digit goes after it");
  assert.equal(returned, 0, "the button behind the window never got the keyboard");
  await close();
  await waitFor(() => document.activeElement === opener, "the keyboard back on the button");
  assert.equal(returned, 1);
});

test("desktop guests use Home's sign-in gate without mounting a second trade surface", async t => {
  const { open, signIn, reads, trade, explicit } = await mount(t, false);
  await open();
  assert.equal(signIn.mock.callCount(), 1);
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(reads.length, 0);
  assert.equal(explicit(), true);
  assert.deepEqual(trade.mock.calls[0]?.arguments, ["sell"]);
});

/** On 2026-12-23 S opened Swap on Home alone; on a coin page nothing heard it. */
test("the trader's own Swap key opens Swap outside Home, never while typing", async t => {
  t.after(() => saveDesktopPrefs({ keys: DEFAULT_HOTKEYS }));
  await mount(t, true, false, <><ShellSwap home={false} /><input aria-label="Amount" /></>);
  const press = (key: string, target: EventTarget = document.body, modifiers = {}) => act(async () => {
    target.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers }));
  });
  const opened = () => document.querySelectorAll('[role="dialog"]').length;
  await press("s", document.querySelector('[aria-label="Amount"]')!);
  await press("s", document.body, { ctrlKey: true });
  await press("p");
  assert.equal(opened(), 0);
  await act(async () => saveDesktopPrefs({ keys: { ...DEFAULT_HOTKEYS, actions: { ...DEFAULT_HOTKEYS.actions, swap: "J" } } }));
  await press("s");
  assert.equal(opened(), 0, "a key the trader gave away opens nothing");
  for (const role of ["menu", "dialog"]) {
    const other = document.body.appendChild(document.createElement("div"));
    other.setAttribute("role", role);
    other.setAttribute("data-open", "");
    await press("j");
    assert.equal(document.querySelector('[aria-label="Pay with SUI. Change coin"]'), null, `an open ${role} keeps the key`);
    other.remove();
  }
  await press("j");
  assert.equal(opened(), 1);
  const amount = document.querySelector<HTMLInputElement>('[role="dialog"] input[inputmode="decimal"]')!;
  await act(async () => { setInputValue(amount, "0.75"); amount.dispatchEvent(testEvent("input")); });
  await press("j");
  assert.equal(opened(), 1);
  assert.equal(document.querySelector<HTMLInputElement>('[role="dialog"] input[inputmode="decimal"]')!.value, "0.75", "a second press keeps what was typed");
});

test("the Swap key over the open portfolio selects the default Sell amount for replacement", async t => {
  const { byKey } = await mount(t, true);
  await byKey();
  const field = document.querySelector<HTMLInputElement>('[role="dialog"] input[inputmode="decimal"]');
  assert.ok(field && field === document.activeElement);
  assert.ok(field.value.length > 0);
  assert.equal(field.selectionStart, 0);
  assert.equal(field.selectionEnd, field.value.length);
});

test("cash rows keep their selected pay coin in the shared Swap dialog", async t => {
  const { open, signIn } = await mount(t, true);
  await open(usdcCoin().coinType);
  assert.equal(signIn.mock.callCount(), 0);
  assert.equal(document.querySelectorAll('[role="dialog"]').length, 1);
  assert.ok(document.querySelector('[aria-label="Pay with USDC. Change coin"]'));
  assert.ok(document.querySelector('[aria-label="Receive SUI. Change coin"]'));
});

test("phone guests see placeholders for slow searches and can retry a failed search in place", async t => {
  const { open, close, reads, coins, retry, signIn } = await mount(t, false, true);
  assert.equal(reads.length, 0);
  await open();
  assert.equal(signIn.mock.callCount(), 0);
  assert.ok(document.querySelector('[aria-label="Pay with SUI. Change coin"]'));
  assert.ok(!reads.some(url => url.includes(APP_HOME_PATH)));
  await act(async () => findButton("Select coin")!.click());
  const input = document.querySelector<HTMLInputElement>('[aria-label="Search coins"]')!;
  await act(async () => { setInputValue(input, "unlisted-zzz"); input.dispatchEvent(testEvent("input")); });
  await waitFor(() => reads.some(url => url.includes("/trades/coins?")), "coin request");
  assert.equal(reads.filter(url => url.includes(APP_HOME_PATH)).length, 1);
  assert.ok(document.querySelector('[aria-label="Searching coins"]'));
  assert.doesNotMatch(document.body.textContent, /No matching coins/);
  coins.resolve(Response.json({}, { status: 503 }));
  await waitFor(() => Boolean(findButton("Try again")), "retry after a failed search");
  assert.doesNotMatch(document.body.textContent, /No matching coins/);
  const button = findButton("Try again")!;
  await act(async () => { button.focus(); button.click(); });
  assert.equal(document.activeElement, button);
  assert.equal(reads.filter(url => url.includes("/trades/coins?")).length, 2);
  retry.resolve(Response.json({ coins: [], next_cursor: null }));
  await waitFor(() => document.body.textContent.includes("No matching coins"), "empty answer");
  assert.equal(document.querySelector('[aria-label="Searching coins"]'), null);
  await close();
});

test("New and Graduated share the same board read and recover in place after failure", async t => {
  const { open, reads } = await mount(t, false, true);
  await open();
  await act(async () => findButton("Select coin")!.click());
  await act(async () => findButton("New")!.click());
  await waitFor(() => Boolean(findButton("Try again")), "retry after a failed board read");
  assert.doesNotMatch(document.body.textContent, /No eligible coins/);
  await act(async () => findButton("Try again")!.click());
  await waitFor(() => document.body.textContent.includes("No eligible coins"), "empty board");
  await act(async () => findButton("Graduated")!.click());
  assert.match(document.body.textContent, /No eligible coins/);
  assert.equal(reads.filter(url => url.includes(APP_HOME_PATH)).length, 2);
});

test("remote search failures keep local matches selectable and offer a retry", async t => {
  const { open, reads, coins, retry } = await mount(t, false, true);
  await open();
  await act(async () => findButton("Select coin")!.click());
  const input = document.querySelector<HTMLInputElement>('[aria-label="Search coins"]')!;
  await act(async () => { setInputValue(input, "usdc"); input.dispatchEvent(testEvent("input")); });
  await waitFor(() => reads.some(url => url.includes("/trades/coins?")), "coin request");
  const matches = () => document.querySelector('[aria-label="Coin list"]')?.textContent ?? "";
  assert.match(matches(), /USDC/);
  coins.resolve(Response.json({}, { status: 503 }));
  await waitFor(() => Boolean(findButton("Try again")), "recover partial results");
  assert.match(matches(), /USDC/);
  await act(async () => findButton("Try again")!.click());
  retry.resolve(Response.json({ coins: [], next_cursor: null }));
  await waitFor(() => !findButton("Try again"), "remote results recovered");
  assert.match(matches(), /USDC/);
});

/** On 2026-12-25 Swap said "No matching coins" for TARD, a coin on its curve that Home's Most traded listed. */
test("Swap's search finds a coin on its curve, with its check, and says nothing is there only once answered", async t => {
  const { open, reads, coins } = await mount(t, false, true);
  await open();
  await act(async () => findButton("Select coin")!.click());
  const input = document.querySelector<HTMLInputElement>('[aria-label="Search coins"]')!;
  await act(async () => { setInputValue(input, "tard"); input.dispatchEvent(testEvent("input")); });
  const asked = await waitFor(() => reads.find(url => url.includes("/trades/coins?")), "coin request");
  const query = new URL(asked, "https://blast.test").searchParams;
  assert.deepEqual([query.get("q"), query.get("include_launch"), query.get("sort")], ["tard", "1", "volume"]);
  assert.doesNotMatch(document.body.textContent, /No matching coins/);
  coins.resolve(Response.json({ coins: [{
    coin_type: `0x${"6c".repeat(32)}::tard::TARD`, launch_id: `0x${"6d".repeat(32)}`, symbol: "TARD", name: "Tard", decimals: 9,
    icon_url: null, usd_price: null, presale_id: null, verified_team: true,
  }], next_cursor: null }));
  await waitFor(() => document.querySelector('[aria-label="TARD, Tard, Verified"]'), "the curve coin in the list");
});

/** On 2026-12-24 a presale coin picked in Swap waited forever for a price nobody can give. */
test("picking a coin still in presale leaves Swap's quote for that presale", async t => {
  const { open, reads, coins } = await mount(t, false, true);
  await open();
  await act(async () => findButton("Select coin")!.click());
  const input = document.querySelector<HTMLInputElement>('[aria-label="Search coins"]')!;
  await act(async () => { setInputValue(input, "raise"); input.dispatchEvent(testEvent("input")); });
  await waitFor(() => reads.some(url => url.includes("/trades/coins?")), "coin request");
  const presaleId = `0x${"7a".repeat(32)}`;
  coins.resolve(Response.json({ coins: [{
    coin_type: `0x${"5b".repeat(32)}::raise::RAISE`, symbol: "RAISE", name: "Raise", decimals: 9, icon_url: null, usd_price: null,
    presale_id: presaleId, in_presale: true, quote_symbol: "USDC", quote_type: usdcCoin().coinType,
  }], next_cursor: null }));
  const row = await waitFor(() => document.querySelector<HTMLElement>('[aria-label="RAISE, Raise, in presale"]'), "the presale in the list");
  assert.match(row.closest(".k-row")!.textContent!, /Presale/);
  await act(async () => row.click());
  // No commit kit here, so the presale's page stands in for its form.
  const way = await waitFor(() => document.querySelector<HTMLAnchorElement>(`a[href="/presale/${presaleId}"]`), "the presale's own way in");
  assert.equal(way.textContent, "Open the presale page");
  assert.ok(!reads.some(url => url.includes("/trades/quote")), "a presale is never asked for a quote");
});

type PresaleCase = Readonly<{ phone?: boolean; presale?: Partial<typeof ALON_READ.presale>; terms?: Partial<NonNullable<typeof ALON_READ.terms>>; sale?: Partial<CommitSale>; viewer?: Partial<CommitViewer> }>;

/** Swap with RAISE picked, a presale paid in SUI, over a kit that records its sends and answers when the test says. */
async function mountPresale(t: TestContext, { phone = true, ...given }: PresaleCase = {}) {
  const presaleId = `0x${"7a".repeat(32)}`;
  const sale = { ...ALON_READ.presale, presale_id: presaleId, symbol: "RAISE", name: "Raise", price_usd: null, quote_symbol: "SUI", quote_type: SUI_COIN_TYPE,
    start_ms: Date.now() - 3_600_000, end_ms: Date.now() + 3_600_000, wallet_cap_atoms: null, min_commitment_atoms: null, ...given.presale };
  const detail = { ...ALON_READ, presale: sale, terms: { ...ALON_READ.terms!, ...given.terms } };
  const sui = { ...TSUI, key: "sui", coinType: SUI_COIN_TYPE, symbol: "SUI", name: "Sui" };
  const quotesClient = createTestQueryClient();
  const quotes = createCommitQuotes<CommitFacts>({ client: quotesClient, read: async () => {
    const facts = { ...commitSaleOf(detail, { suiUsd: null })!, ...given.sale };
    return { detail, sale: facts, viewer: { ...commitViewerOf({ sale: facts, wallet: null, entry: null, allowlist: null }), quoteBalance: 50, ...given.viewer }, wallet: WALLET_FACTS, blockers: [], proof: null };
  } });
  const sends: Readonly<{ atoms: string | undefined; confirmed: (() => void) | undefined; end: (result: Awaited<ReturnType<CommitKit["send"]>>) => void }>[] = [];
  const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("the sale takes SUI"), signedIn: true, signIn() {}, deposit() {}, send: (_facts, input, options) => {
    const answer = Promise.withResolvers<Awaited<ReturnType<CommitKit["send"]>>>();
    sends.push({ atoms: input.quoteAtoms, confirmed: options?.onConfirmed, end: answer.resolve });
    return answer.promise;
  } };
  t.after(() => { quotes.dispose(); quotesClient.clear(); });
  const toasts: string[] = [];
  const swap = await mount(t, true, phone, <ToastRoute show={(title) => { toasts.push(title); }}><FeedOverlaysProvider value={{ commitKit: kit }}><ShellSwap home={false} /></FeedOverlaysProvider></ToastRoute>);
  t.mock.method(globalThis, "fetch", walletReads([sui]).wrap(globalThis.fetch));
  await swap.open();
  await act(async () => findButton("Select coin")!.click());
  const input = document.querySelector<HTMLInputElement>('[aria-label="Search coins"]')!;
  await act(async () => { setInputValue(input, "raise"); input.dispatchEvent(testEvent("input")); });
  await waitFor(() => swap.reads.some(url => url.includes("/trades/coins?")), "coin request");
  swap.coins.resolve(Response.json({ coins: [{
    coin_type: sale.sale_token, symbol: "RAISE", name: "Raise", decimals: 9, icon_url: null, usd_price: null,
    presale_id: presaleId, in_presale: true, quote_symbol: "SUI", quote_type: SUI_COIN_TYPE,
  }], next_cursor: null }));
  const row = await waitFor(() => document.querySelector<HTMLElement>('[aria-label="RAISE, Raise, in presale"]'), "the presale in the list");
  await act(async () => row.click());
  const form = () => document.querySelector<HTMLElement>('[role="dialog"] [data-kind="commit"]');
  const go = () => form()!.querySelector<HTMLButtonElement>('[id^="go-"]')!;
  const buy = async (value: string) => {
    const amount = await waitFor(() => form()?.querySelector<HTMLInputElement>('input[inputmode="decimal"]'), "the presale's form");
    await act(async () => { setInputValue(amount, value); amount.dispatchEvent(testEvent("input")); });
    await waitFor(() => go().getAttribute("aria-disabled") !== "true", "a ready button");
    await act(async () => go().click());
  };
  /** The sale as its own read has it once its coin trades. */
  const launch = () => act(async () => { swap.client.setQueryData(queryKeys.presales.detail(presaleId), { ...detail, presale: { ...sale, phase: "trading" } }); });
  /** Swap's own amount, once its ordinary form is back. */
  const swapAmount = () => waitFor(() => !form() && document.querySelector<HTMLInputElement>('[role="dialog"] input[inputmode="decimal"]'), "the ordinary swap");
  return { ...swap, form, go, buy, launch, sends, toasts, swapAmount };
}

test("a presale picked in Swap has the keyboard at its own form, not on the window or its Close", async t => {
  const { form } = await mountPresale(t, { phone: false });
  await waitFor(form, "the presale's form");
  await waitFor(() => document.activeElement?.closest('[role="dialog"]') && document.activeElement !== document.querySelector('[role="dialog"]'), "the keyboard in the window");
  assert.ok(document.activeElement!.contains(form()), `on ${document.activeElement!.getAttribute("aria-label")}`);
});

test("a presale is bought from Swap's own window, once, and a confirmed buy closes it", async t => {
  const { buy, go, sends } = await mountPresale(t);
  await buy("10");
  await act(async () => go().click());
  assert.deepEqual(sends.map(({ atoms }) => atoms), ["10000000000"]);
  await act(async () => { sends[0]!.confirmed!(); sends[0]!.end({ status: "sent", digest: "d" }); });
  await waitFor(() => document.querySelector('[role="dialog"]')?.getAttribute("aria-modal") !== "true", "the window closes");
});

const coinButton = () => document.querySelector<HTMLButtonElement>('[role="dialog"] [aria-label="Receive RAISE. Change coin"]');
const coinList = () => document.querySelector('[aria-label="Search coins"]');

/** On 2026-12-25 a wallet off the allowlist could not pick another coin: the refusal had turned the whole form off. */
const REFUSED: Readonly<Record<string, PresaleCase & Readonly<{ says: string }>>> = {
  "not on the allowlist": { presale: { allowlisted: true }, viewer: { allowlist: { on: false, cap: null } }, says: "You’re not on the allowlist" },
  "a full raise": { presale: { raised_atoms: ALON_READ.presale.target_atoms }, terms: { hard_cap_from_ms: 0 }, says: "Sale is full" },
  "a spent wallet limit": { sale: { walletCap: 5 }, viewer: { committed: 5 }, says: "Wallet limit reached" },
  "an ended sale": { presale: { end_ms: Date.now() - 1000 }, says: "This presale has ended." },
};
for (const [name, { says, ...refused }] of Object.entries(REFUSED)) for (const phone of [true, false]) {
  test(`${name}: another coin can still be picked in Swap on a ${phone ? "phone" : "desktop"}`, async t => {
    await mountPresale(t, { ...refused, phone });
    await waitFor(() => document.querySelector('[role="dialog"]')?.textContent.includes(says), says);
    const settable = [...document.querySelectorAll('[role="dialog"] input, [role="dialog"] .k-preset, [role="dialog"] [aria-label^="Pay with"]')].filter((control) => !control.matches(":disabled"));
    assert.deepEqual(settable.map((control) => control.outerHTML), [], "no amount can be set");
    await act(async () => coinButton()!.click());
    await waitFor(coinList, "the coin list");
  });
}

test("only a buy on its way holds the coin it is buying", async t => {
  const { buy, sends } = await mountPresale(t);
  await waitFor(coinButton, "the coin button");
  assert.equal(coinButton()!.matches(":disabled"), false);
  await buy("10");
  assert.equal(coinButton()!.matches(":disabled"), true);
  await act(async () => sends[0]!.end({ status: "refused", message: "Nothing was sent." }));
  assert.equal(coinButton()!.matches(":disabled"), false);
});

test("a presale coin that launches while Swap shows it becomes an ordinary swap with nothing typed", async t => {
  const { form, launch, reads, swapAmount, toasts } = await mountPresale(t);
  await waitFor(form, "the presale's form");
  await launch();
  const amount = await swapAmount();
  assert.equal(amount.value, "", "the amount Swap opened with is not put under a live button");
  assert.ok(!reads.some(url => url.endsWith("/trades/quote")), "and nothing is priced");
  assert.deepEqual(toasts, []);
  await act(async () => { setInputValue(amount, "2"); amount.dispatchEvent(testEvent("input")); });
  await waitFor(() => reads.some(url => url.endsWith("/trades/quote")), "a price once the trader types");
});

test("a launch never takes the form from a buy that is out, and a refusal stays readable after it", async t => {
  const { buy, form, launch, reads, sends, swapAmount, toasts } = await mountPresale(t);
  await buy("10");
  await launch();
  assert.ok(form(), "the buy keeps the form it was sent from");
  await act(async () => sends[0]!.end({ status: "refused", message: "This presale has ended." }));
  assert.equal((await swapAmount()).value, "", "a second tap in the same place buys nothing");
  assert.deepEqual(toasts, ["This presale has ended."]);
  assert.ok(!reads.some(url => url.endsWith("/trades/quote")));
});

test("a page with a Swap of its own keeps it when the shell's comes later, as on the way from Home", async t => {
  const own = t.mock.fn();
  let leaveHome: () => void = () => undefined;
  function Page() {
    const [home, setHome] = useState(true);
    useShellAction("openHomeSwap", own);
    useShellAction("openSwapByKey", own);
    useLayoutEffect(() => { leaveHome = () => setHome(false); }, []);
    return <ShellSwap home={home} />;
  }
  const { open, byKey } = await mount(t, true, false, <Page />);
  await act(async () => leaveHome());
  await open();
  await byKey();
  assert.equal(own.mock.callCount(), 2);
  assert.equal(document.querySelector('[role="dialog"]'), null, "no second window over the page");
});
