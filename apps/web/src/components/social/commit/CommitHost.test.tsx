import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { installTestDom, isOff, recordAnimations, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { ALON_ID, ALON_READ, TSUI_TYPE } from "../../../../test/fixtures/social/commit/alon.ts";
import type { CommitResult } from "./commit-flow";
import type { CommitHostValue } from "./CommitHost";
import { QueryRefusal, QueryTransientError } from "#web/lib/query/client.ts";
import type { SocialWallet } from "@blast/core/modules/social/contracts/coins.ts";

declare global { var __contributionExecution: (canSubmit: () => boolean) => Promise<CommitResult>; }
const dom = installTestDom();
dom.window.reducedMotion = true;
const motion = recordAnimations();
const execution = registerHooks({ load(url, context, nextLoad) {
  if (url.endsWith("/social/commit/commit-run.ts")) return { format: "module", shortCircuit: true,
    source: `export async function runCommitFor(input) { input.onPhase?.("signing"); return globalThis.__contributionExecution(input.canSubmit); }` };
  return nextLoad(url, context);
} });
const { act } = await import("react");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { SocialViewerProvider } = await import("../SignInGate");
const { SocialAccountContext } = await import("../use-social-account");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { toast: sonner } = await import("sonner");
const { useCommitHost } = await import("./CommitHost");
const { createRoot } = await import("react-dom/client");
const { QueryObserver } = await import("@tanstack/react-query");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { useBalances } = await import("../coins/balances");
const { walletBalanceRevision } = await import("#web/lib/query/invalidate.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { walletIdentityQuery, walletIdentityScope } = await import("../queries");
const wallet: SocialWallet = { address: `0x${"a".repeat(64)}`, signer: "wallet", fee: "wallet", as_of_ms: 0,
  coins: [{ coin_type: TSUI_TYPE, symbol: "TSUI", name: "Test SUI", decimals: 9, atoms: "5000000000000", usd_price: null, value_usd: null, icon_url: null, presale: null }] };

// Real host, dialog, form, toast and reads; only signing/execution is replaced.
test("a confirmed contribution closes its window and says so once, and one that did not go in keeps the window open with the reason", async (t) => {
  t.mock.method(Date, "now", () => ALON_READ.presale.start_ms + 1_000);
  t.after(() => execution.deregister());
  let atoms = "5000000000000";
  let balanceReads = 0;
  let canSubmit = () => false;
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => {
    const { pathname, searchParams } = new URL(String(url), "https://blast.test");
    if (pathname.endsWith("/viewer")) return Response.json({ presales: {} });
    if (!pathname.endsWith("/wallet")) return Response.json(ALON_READ);
    if (searchParams.get("identity") === "1") return Response.json({ ...wallet, coins: null });
    if (searchParams.get("balance_coin") === TSUI_TYPE) {
      balanceReads++;
      return Response.json({ address: wallet.address, coin_type: TSUI_TYPE, atoms, as_of_ms: Date.now() });
    }
    assert.fail("checkout must not ask for the wallet listing");
  });
  const client = createTestQueryClient();
  let host: CommitHostValue;
  let refreshes = 0;
  function Host() {
    const balances = useBalances(() => { refreshes++; throw new Error("refresh offline"); });
    host = useCommitHost({ presaleDeployed: true, balances });
    return <><ButtonBase onClick={() => host.overlays.openCommitTo?.(ALON_ID, null)}>Blast</ButtonBase>{host.node}</>;
  }
  const container = dom.document.createElement("div"); container.setAttribute("data-blast-ui", ""); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  const router = { bfcacheId: "test", push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {}, hmrRefresh() {} };
  const token = async () => "test-access-token";
  const show = (callsign: string) => act(async () => root.render(withQueryClient(client,
    <AppRouterContext value={router}><SocialAccountContext value={{ status: "signed_out", account: null, refresh() {} }}>
      <SocialViewerProvider signedIn callsign={callsign} getAccessToken={token}><ToastProvider><Host /></ToastProvider></SocialViewerProvider>
    </SocialAccountContext></AppRouterContext>)));
  await show("kai");
  const opener = container.querySelector<HTMLButtonElement>("button")!;
  const open = async () => { await act(async () => { opener.focus(); opener.click(); }); };
  // Wait on conditions, never a fixed delay: the first press loads `./commit-run` lazily, and a busy runner loses a tick race.
  const begin = async () => {
    const pending = Promise.withResolvers<CommitResult>();
    let calls = 0;
    globalThis.__contributionExecution = (check) => { calls++; canSubmit = check; return pending.promise; };
    const amount = await waitFor(() => container.querySelector<HTMLInputElement>('input[inputmode="decimal"]'), "the amount field");
    await act(async () => { setInputValue(amount, "1000"); amount.dispatchEvent(testEvent("input")); });
    // The buy button itself, not any enabled primary: TanStack Query tells the panel about a new balance read
    // on a later macrotask, and until then a short balance still offers "Add TSUI", which closes the dialog.
    const buy = await waitFor(() => {
      const button = container.querySelector<HTMLButtonElement>('[data-kind="commit"] [id^="go-"]');
      return button && !isOff(button) && button.textContent!.startsWith("Buy ALON") && button;
    }, "an enabled buy button");
    await act(async () => { buy.click(); buy.click(); });
    await waitFor(() => calls > 0 && /Confirm in your wallet/.test(container.textContent!), "the press to reach signing");
    assert.equal(calls, 1, "two presses in one tick sign once");
    return pending;
  };
  const sent = (last: string): Extract<CommitResult, { status: "sent" }> => ({ status: "sent", digest: `4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLK${last}`, amount: "1000000000001", registered: true, why: null });
  // Count toasts shown, not toasts still on screen: a slow runner outlives the 7 s toast timer.
  const before = sonner.getHistory().length;
  await open();
  let pending = await begin();
  const readsBeforeRefusal = balanceReads;
  atoms = "950000000000";
  await act(async () => { pending.resolve({ status: "failed", code: "insufficient_balance", digest: null, message: "Your balance changed." }); });
  assert.equal(balanceReads, readsBeforeRefusal + 1);
  assert.equal(container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value, "1000");
  assert.match(container.textContent!, /950\sTSUI/);
  assert.equal(container.querySelector('[data-kind="commit"] [id^="go-"]')?.textContent, "Add TSUI");
  atoms = "5000000000000";
  await act(async () => { await client.invalidateQueries({ queryKey: queryKeys.me.wallet() }); });
  pending = await begin();
  const revisionBeforeConfirm = walletBalanceRevision(client);
  await act(async () => { pending.resolve(sent("i")); });
  assert.equal(walletBalanceRevision(client), revisionBeforeConfirm + 1, "one confirmation triggers one balance invalidation");
  const leaving = container.querySelector<HTMLElement>('[role="dialog"]')!;
  assert.equal(leaving.getAttribute("aria-modal"), null, "the window is on its way out");
  // The balance behind it moves while it leaves: the form keeps the words it was sent with.
  atoms = "0";
  await act(async () => { await client.invalidateQueries({ queryKey: queryKeys.me.wallet() }); });
  assert.doesNotMatch(leaving.textContent!, /Add TSUI|Not enough|Couldn’t/, "no refusal flashes on a window that is leaving");
  assert.equal(leaving.querySelector('[role="alert"]'), null);
  atoms = "5000000000000";
  await act(async () => { await client.invalidateQueries({ queryKey: queryKeys.me.wallet() }); });
  assert.equal(sonner.getHistory().length, before + 1, "the corner message tells it, once");
  assert.equal(refreshes, 1);
  await act(async () => motion.finishAll());
  assert.equal(container.querySelector('[role="dialog"]'), null);
  assert.equal(dom.document.activeElement === opener, true, "focus goes back to the opener");

  await open(); pending = await begin();
  await act(async () => { dom.document.dispatchEvent(testEvent("keydown", { key: "Escape" })); });
  await act(async () => motion.finishAll());
  await act(async () => { pending.resolve(sent("j")); });
  assert.equal(sonner.getHistory().length, before + 2, "a purchase whose window was closed before it landed is told exactly once");

  await open(); pending = await begin();
  await act(async () => { host.overlays.openCommitTo?.(ALON_ID, null); });
  await act(async () => { pending.resolve(sent("k")); });
  assert.ok(container.querySelector('input[inputmode="decimal"]'), "a window opened since then is another one, and stays");
  assert.equal(sonner.getHistory().length, before + 3);
  await act(async () => { host.overlays.openCommitTo?.(ALON_ID, null); });
  pending = await begin();
  await act(async () => { pending.resolve(sent("k")); });
  assert.equal(sonner.getHistory().length, before + 3, "the same confirmed digest cannot notify twice");

  pending = await begin();
  const identity = walletIdentityQuery(walletIdentityScope({ callsign: "kai" }), async () => null).queryKey;
  const trades = (address: string | null) => { client.setQueryData(identity, { ...wallet, address, coins: null }); return canSubmit(); };
  assert.deepEqual([canSubmit(), trades(null), trades(`0x${"b".repeat(64)}`), trades(wallet.address)], [true, true, false, true], "row 258: only another wallet of the account ends the buy");
  await act(async () => { pending.resolve({ status: "refused", message: "Signing cancelled." }); });
  assert.match(container.textContent!, /Signing cancelled/);
  pending = await begin();
  await act(async () => { pending.resolve({ status: "failed", message: "Transaction failed on chain.", digest: sent("m").digest }); });
  assert.match(container.textContent!, /Transaction failed on chain/);
  assert.equal(container.querySelector('[role="dialog"]')?.getAttribute("aria-modal"), "true", "a commitment that failed keeps its window open");
  assert.equal(sonner.getHistory().length, before + 3);
  pending = await begin();
  assert.equal(canSubmit(), true);
  await show("mia");
  assert.equal(canSubmit(), false, "row 258: another account ends the buy");
  await act(async () => root.unmount());
  await act(async () => { pending.resolve(sent("n")); });
  assert.equal(sonner.getHistory().length, before + 4, "confirmation survives the submitting host unmounting");
});


test("host quote failures preserve safe codes, response references and retry metadata", async (t) => {
  let response = Response.json({ error: { code: "rate_limited", message: "private database detail" } }, {
    status: 429, headers: { "X-Request-ID": "commit-quote-reference", "Retry-After": "17" },
  });
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => new URL(String(url), "https://blast.test").pathname.endsWith("/wallet") ? Response.json(wallet) : response.clone());
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.me.wallet(), wallet);
  let host: CommitHostValue;
  function Host() {
    host = useCommitHost({ presaleDeployed: true, balances: { version: 0, changed() {} } });
    return null;
  }
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  const router = { bfcacheId: "test", push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {}, hmrRefresh() {} };
  await act(async () => root.render(withQueryClient(client,
    <AppRouterContext value={router}><SocialAccountContext value={{ status: "signed_out", account: null, refresh() {} }}>
      <SocialViewerProvider signedIn callsign="kai" getAccessToken={async () => "test-access-token"}><ToastProvider><Host /></ToastProvider></SocialViewerProvider>
    </SocialAccountContext></AppRouterContext>)));
  const quotes = host!.overlays.commitKit!.quotes;
  await act(async () => { assert.equal(await quotes.fresh(ALON_ID), null); });
  const refused = quotes.peek(ALON_ID).error;
  assert.ok(refused instanceof QueryRefusal);
  assert.equal(refused.code, "rate_limited");
  assert.equal(refused.requestId, "commit-quote-reference");
  assert.equal(refused.httpStatus, 429);
  assert.equal(refused.retryAfterSeconds, 17);
  assert.match(refused.message, /Code: rate_limited\. Reference: commit-quote-reference\./);
  assert.doesNotMatch(refused.message, /private database detail/);

  response = Response.json({ private: "malformed success detail" }, { headers: { "X-Request-ID": "commit-invalid-reference" } });
  await act(async () => { assert.equal(await quotes.refresh(ALON_ID), null); });
  const invalid = quotes.peek(ALON_ID).error;
  assert.ok(invalid instanceof QueryTransientError);
  assert.equal(invalid.code, "invalid_response");
  assert.equal(invalid.httpStatus, 200);
  assert.equal(invalid.requestId, "commit-invalid-reference");
  assert.match(invalid.message, /Code: invalid_response\. Reference: commit-invalid-reference\./);
  assert.doesNotMatch(invalid.message, /malformed success detail/);
});

test("with no dialog open, passing time never redraws the host that wraps every screen", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: ALON_READ.presale.start_ms });
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const client = createTestQueryClient();
  let draws = 0;
  function Host() {
    draws++;
    const balances = useBalances(() => {});
    return useCommitHost({ presaleDeployed: true, balances }).node;
  }
  const root = createRoot(dom.document.createElement("div"));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  const router = { bfcacheId: "test", push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {}, hmrRefresh() {} };
  await act(async () => root.render(withQueryClient(client,
    <AppRouterContext value={router}><SocialAccountContext value={{ status: "signed_out", account: null, refresh() {} }}>
      <SocialViewerProvider signedIn={false} callsign={null} getAccessToken={undefined}><ToastProvider><Host /></ToastProvider></SocialViewerProvider>
    </SocialAccountContext></AppRouterContext>)));
  const settled = draws;
  for (let second = 0; second < 10; second++) await act(async () => { t.mock.timers.tick(1_000); });
  assert.equal(draws, settled);
});

test("the window over a post follows the raise while it is open, and keeps the figures it leaves with", async (t) => {
  t.mock.method(Date, "now", () => ALON_READ.presale.start_ms + 1_000);
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => {
    const { pathname, searchParams } = new URL(String(url), "https://blast.test");
    if (pathname.endsWith("/viewer")) return Response.json({ presales: {} });
    if (!pathname.endsWith("/wallet")) return Response.json(ALON_READ);
    if (searchParams.get("balance_coin")) return Response.json({ address: wallet.address, coin_type: TSUI_TYPE, atoms: "5000000000000", as_of_ms: Date.now() });
    return Response.json({ ...wallet, coins: null });
  });
  const client = createTestQueryClient();
  let host: CommitHostValue;
  function Host() {
    host = useCommitHost({ presaleDeployed: true, balances: { version: 0, changed() {} } });
    return host.node;
  }
  const container = dom.document.createElement("div"); container.setAttribute("data-blast-ui", ""); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  const router = { bfcacheId: "test", push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {}, hmrRefresh() {} };
  await act(async () => root.render(withQueryClient(client,
    <AppRouterContext value={router}><SocialAccountContext value={{ status: "signed_out", account: null, refresh() {} }}>
      <SocialViewerProvider signedIn callsign="kai" getAccessToken={async () => "test-access-token"}><ToastProvider><Host /></ToastProvider></SocialViewerProvider>
    </SocialAccountContext></AppRouterContext>)));
  const filled = () => [...container.querySelectorAll("dt")].find((term) => term.textContent === "If it closed now")?.nextElementSibling?.textContent;
  const raise = (raised_atoms: string) => act(async () => { client.setQueryData(queryKeys.presales.detail(ALON_ID), { ...ALON_READ, raise: {}, backers: {}, presale: { ...ALON_READ.presale, raised_atoms } }); });
  await act(async () => host.overlays.openCommitTo?.(ALON_ID, null));
  const amount = await waitFor(() => container.querySelector<HTMLInputElement>('input[inputmode="decimal"]'), "the amount field");
  await act(async () => { setInputValue(amount, "10"); amount.dispatchEvent(testEvent("input")); });
  assert.equal(filled(), undefined);
  await raise("200000000000000");
  await waitFor(() => filled() === "24% filled, rest refunded", "the raise of the public read");
  assert.equal(amount.value, "10", "what was typed stays");
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  let told = "";
  t.after(new QueryObserver<typeof ALON_READ>(client, { queryKey: queryKeys.presales.detail(ALON_ID), enabled: false }).subscribe(({ data }) => { told = data?.presale.raised_atoms ?? ""; }));
  await raise("500000000000000");
  await waitFor(() => told === "500000000000000", "every reader of the sale to hear of the new raise");
  assert.equal(filled(), "24% filled, rest refunded", "a window on its way out keeps its figures");
});
