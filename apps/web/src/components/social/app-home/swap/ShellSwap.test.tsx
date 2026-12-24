import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { APP_HOME_LAUNCHES_WINDOW, APP_HOME_PATH } from "@blast/core/modules/social/contracts/app-home.ts";
import { installTestDom, recordAnimations, setInputValue, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import { SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";

const { document, window } = installTestDom();
const { act, useLayoutEffect } = await import("react");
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

async function mount(t: TestContext, signedIn: boolean, phone = false, surface = <ShellSwap />) {
  const match = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => query === SHELL_PHONE_QUERY ? { ...match(query), matches: phone } : match(query));
  const reads: string[] = [];
  const writes: string[] = [];
  const coins = Promise.withResolvers<Response>();
  const retry = Promise.withResolvers<Response>();
  let searches = 0;
  let boards = 0;
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method && init.method !== "GET") writes.push(String(url));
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
      <SocialViewerProvider signedIn={signedIn}><ShellActionsProvider><Actions /></ShellActionsProvider></SocialViewerProvider>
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
  return { open, byKey, close, reads, coins, retry, signIn, trade, explicit: () => run("openTrade", "sell") };
}

function findButton(label: string) {
  return [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent.includes(label));
}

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
  await mount(t, true, false, <><ShellSwap /><input aria-label="Amount" /></>);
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
