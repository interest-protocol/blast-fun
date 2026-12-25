import assert from "node:assert/strict";
import test from "node:test";
import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { BALANCE_FAILED } from "../trade/trade-ticket.ts";
import { wordsOf } from "../../../../test/fixtures/generated-picture.ts";
import { installTestDom, isOff, setInputValue, recordAnimations, testEvent } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { LaunchFixture } = await import("#web/app/dev/ui/screens/launch-form.dev.tsx");
const { initialLaunchState, issuesOf, launchStore } = await import("./launch-store");

test("link editing keeps a single field frame and pair search reaches the 50th coin", async (t) => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const quotes = [CREATE_SUI_QUOTE_TYPE, ...Array.from({ length: 49 }, (_, i) => `0x1::test::COIN${i + 2}`)];
  const rules = {
    meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50, protocol_meme_bps: 250, protocol_quote_bps: 150,
    creation_fee: "0", protocol_fee_share_bps: 6_500, pool_fee_meme_bps: 5_000, pool_fee_quote_bps: 1_500,
    quotes, cetus_tiers: {}, bluefin_options: { status: "ready" as const, min_tick: -443_636, max_tick: 443_636 },
  };
  const state = { ...initialLaunchState({ rules, publish: { available: true, reasons: [] } }), phase: "ready" as const };
  launchStore.reset(state);
  const render = () => act(async () => {
    const live = launchStore.get();
    root.render(<LaunchFixture rules={rules} state={live} onLogo={() => undefined} />);
  });
  await render();
  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent!.startsWith("Description & links"))!.click());
  await render();
  assert.ok(launchStore.get().descriptionOpen);
  for (const label of ["X handle", "Telegram", "Website", "Docs URL", "Audit URL"]) {
    const field = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    assert.ok(field.closest("[data-ui-field]"));
  }
  const press = async (label: string) => act(async () => {
    [...document.querySelectorAll("button")].find((button) => wordsOf(button) === label)!.click();
  });
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Trading pair, SUI"]')!.click());
  const search = document.querySelector<HTMLInputElement>('[aria-label="Search coins"]')!;
  assert.ok(search.closest('[role="dialog"]'));
  await act(async () => {
    setInputValue(search, "coin50");
    search.dispatchEvent(testEvent("input"));
  });
  assert.doesNotMatch(search.closest('[role="dialog"]')!.textContent!, /COIN49/);
  await press("COIN50");
  assert.equal(launchStore.get().draft.quote_type, quotes.at(-1));
  assert.equal(launchStore.get().draft.first_buy, 0);
  assert.equal(launchStore.get().draft.graduation_target, 0);
  assert.equal(launchStore.get().amountsFor, quotes.at(-1));
  // A restored coin may be delisted even when there is only one supported replacement.
  rules.quotes = [CREATE_SUI_QUOTE_TYPE];
  await render();
  const picker = () => container.querySelector<HTMLButtonElement>('[data-f="quote_type"]')!;
  assert.equal(picker().disabled, false);
  await act(async () => picker().click());
  await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-pressed="false"]')!.click());
  await render();
  assert.equal(launchStore.get().draft.quote_type, CREATE_SUI_QUOTE_TYPE);
  assert.equal(picker().disabled, true);
  rules.quotes = quotes;

  const legacy = { ...state.draft };
  delete legacy.creator_fee_recipient;
  launchStore.reset({ ...state, context: { ...state.context, creator_x_available: true }, recipientOpen: true, draft: legacy });
  await render();
  await press("X account");
  await render();
  assert.equal(launchStore.get().draft.creator_fee_recipient, "@");
  assert.ok(issuesOf(launchStore.get()).some(issue => issue.path === "creator_fee_recipient"));
  await press("Wallet");
  await render();
  assert.equal(launchStore.get().draft.creator_fee_recipient, undefined, "a legacy Blast account must survive a round trip");
  assert.equal(launchStore.get().advancedOpen, false);

  const paste = async () => {
    const field = container.querySelector<HTMLInputElement>('input[aria-label="Creator wallet"]')!;
    await act(async () => {
      setInputValue(field, "  @alice");
      field.dispatchEvent(testEvent("input"));
    });
    await render();
  };
  const address = "0x" + "b".repeat(64);
  for (const draft of [legacy, { ...legacy, creator_fee_recipient: address }]) {
    launchStore.reset({ ...state, context: { ...state.context, creator_x_available: true }, recipientOpen: true, draft });
    await render();
    await paste();
    assert.equal(launchStore.get().draft.creator_fee_recipient, "@alice");
    await press("Wallet");
    await render();
    assert.equal(launchStore.get().draft.creator_fee_recipient, draft.creator_fee_recipient);
  }
  launchStore.reset({ ...state, recipientOpen: true, draft: { ...legacy, creator_fee_recipient: address } });
  await render();
  await paste();
  assert.equal(launchStore.get().draft.creator_fee_recipient, address, "pasting cannot bypass a disabled X option");
});

test("Launch checks the selected wallet, rechecks a top-up and includes only SUI costs", async (t) => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { SUI_COIN_TYPE, USDC_COIN_TYPE } = await import("@blast/core/lib/sui/coin-types.ts");
  const { invalidateAfter } = await import("#web/lib/query/invalidate.ts");
  const { useLaunchState } = await import("./launch-store");
  const { createTestQueryClient, withQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");
  const { SocialViewerProvider } = await import("../SignInGate");
  const { ShellActionsProvider, useShellAction } = await import("#web/components/blast-ui/shell-actions.tsx");
  let deposits = 0;
  function Deposit() {
    useShellAction("openDeposit", () => { deposits++; });
    return null;
  }
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  const client = createTestQueryClient({ queries: { retryDelay: 0 } });
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const rules = {
    meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50, protocol_meme_bps: 250, protocol_quote_bps: 150,
    creation_fee: "0", protocol_fee_share_bps: 6_500, pool_fee_meme_bps: 5_000, pool_fee_quote_bps: 1_500,
    quotes: [CREATE_SUI_QUOTE_TYPE, USDC_COIN_TYPE], cetus_tiers: {}, bluefin_options: { status: "ready" as const, min_tick: -443_636, max_tick: 443_636 },
  };
  const base = initialLaunchState({
    rules, publish: { available: true, reasons: [] },
    post_quantum: { worker: "0x" + "9".repeat(64), fee_mist: "2500000000" },
  });
  let address = "0x" + "1".repeat(64);
  let atoms: string | null = "1999999999";
  let reads = 0;
  let hold: Promise<void> | undefined;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const coin = new URL(String(input), "https://blast.fun").searchParams.get("balance_coin");
    if (coin === USDC_COIN_TYPE) return Response.json({ address, coin_type: coin, atoms: "25000000", as_of_ms: 1 });
    if (coin !== SUI_COIN_TYPE) return Response.json({ error: { code: "not_found" } }, { status: 404 });
    const owner = address;
    const amount = atoms;
    await hold;
    if (atoms === null) return Response.json({ error: { code: "not_found" } }, { status: 404, headers: { "x-request-id": "balance-test" } });
    return Response.json({ address: owner, coin_type: coin, atoms: amount, as_of_ms: ++reads });
  });
  const token = async () => "token";
  async function show(change: Partial<typeof base> = {}) {
    const state = { ...base, accountId: "creator", draftId: "draft", phase: "ready" as const, checkingWallet: false, networkFees: "wallet" as const, selfAddress: address, ...change };
    await act(async () => { launchStore.reset(state); });
    await act(async () => root.render(withQueryClient(client,
      <ShellActionsProvider><Deposit /><SocialViewerProvider signedIn getAccessToken={token}>
        <Live />
      </SocialViewerProvider></ShellActionsProvider>,
    )));
    if (!hold) await act(async () => settleQueries(client));
  }
  function Live() {
    return <LaunchFixture onLaunch={() => { launches++; }} state={useLaunchState()} />;
  }
  const confirm = () => document.querySelector<HTMLButtonElement>("[data-confirm-launch]");
  const button = () => container.querySelector<HTMLButtonElement>("[data-launch]")!;
  const fact = (label: string) => [...container.querySelectorAll("dt")].find((name) => name.textContent === label)?.nextElementSibling?.textContent ?? null;
  const press = async (label: string) => act(async () => {
    [...container.querySelectorAll("button")].find((item) => item.textContent === label)!.click();
  });
  async function fund(value: string | null) {
    atoms = value;
    await act(async () => {
      await invalidateAfter(client, { kind: "balances" });
      await settleQueries(client);
    });
  }
  let launches = 0;
  /** Enter in every field, and what a browser makes of it: it presses the form's submit button, or submits a form without one. */
  const enter = () => {
    const form = container.querySelector("form")!;
    const submit = [...form.elements].find((element): element is HTMLButtonElement => element instanceof window.HTMLButtonElement && element.type === "submit");
    const fields = [...form.querySelectorAll<HTMLInputElement>("input[data-f]")];
    assert.ok(fields.length >= 3);
    for (const field of fields) {
      const key = new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      if (!field.dispatchEvent(key)) continue;
      if (submit) submit.click();
      else form.requestSubmit();
    }
  };
  const draft = { ...base.draft, name: "Pip", symbol: "PIP", virtual_quote: 268, graduation_target: 759 };
  const complete = { draft, logoUrl: "https://example.com/logo.png" };
  const quantum = { selectPostQuantum: true, rules: { ...rules, creation_fee: "500000000" } };
  atoms = "1436236979";
  await show();
  assert.equal(button().textContent, "Add 0.57 SUI");
  assert.match(fact("Then")!, /^Add name, ticker and logo$/);
  assert.doesNotMatch(container.textContent!, /Recheck balance|Check draft/);
  await press("Add 0.57 SUI");
  assert.equal(launches, 0);
  assert.equal(deposits, 1);
  assert.deepEqual(launchStore.get().draft, base.draft);
  await show({ ...complete, publishing: true, receiptError: "Couldn’t check launch progress. Code: request_failed. Reference: launch-12." });
  assert.equal(container.querySelector('[role="alert"] [data-diagnostic]')?.getAttribute("data-diagnostic")?.trim(), "Code: request_failed. Reference: launch-12.");
  assert.equal(button().textContent, "Retry progress");
  await press("Retry progress");
  assert.equal(launches, 0);
  assert.equal(launchStore.get().receiptError, null);
  await show({ ...complete, publishing: true, receipt: null });
  assert.equal(button().textContent, "Add 0.57 SUI", "an unsigned publish plan still needs the reserve");
  await show({ ...complete, publishing: true, receipt: { launchId: null, coinPublished: false, unconfirmed: true } });
  assert.equal(button().textContent, "Add 0.57 SUI", "an unconfirmed digest does not discount the reserve");
  await press("Check launch progress");
  assert.equal(launchStore.get().receipt, undefined);
  await show({ ...complete, publishing: true, receipt: { launchId: null, coinPublished: true } });
  assert.equal(button().textContent, "Resume launch");
  assert.equal(isOff(button()), false, "confirmed publication no longer needs the initial reserve");
  await show(quantum);
  assert.equal(button().textContent, "Add 1.57 SUI");
  const summary = container.querySelector('[aria-label="Costs and terms"]')!;
  assert.match(summary.textContent!, /Required balance3 SUI \+ gas/);
  assert.doesNotMatch(summary.textContent!, /3\.000002|0\.000002|Blast pays/);
  assert.equal(fact("Then"), "Add name, ticker and logo", "what else is missing is a row, never small text by the button");
  assert.equal(reads, 1);
  await fund("3000002000");
  assert.equal(button().textContent, "Add name, ticker and logo");
  assert.ok(!button().classList.contains("pri"), "no pink button while something is missing");
  await press("Add name, ticker and logo");
  assert.equal(launchStore.get().reviewed, true);
  assert.equal(launches, 0, "funding alone cannot validate missing fields");
  await show({ ...complete, ...quantum });
  assert.equal(isOff(button()), false);
  await act(async () => enter());
  assert.equal(launches, 0, "Enter in a field of a coin that is ready never launches");
  await press("Launch $PIP");
  assert.equal(launches, 0, "Launch only opens the review");
  assert.equal(launchStore.get().reviewing, true);
  assert.match(confirm()!.closest('[role="dialog"]')!.textContent!, /Launch fee3 SUI/);
  assert.match(confirm()!.closest('[role="dialog"]')!.textContent!, /You signUp to 3 times/, "the post-quantum payment, and what Blast could not do itself");
  // Held while the draft underneath changes: what is let go is not what was read.
  const key = (type: string) => confirm()!.dispatchEvent(new window.KeyboardEvent(type, { key: " ", bubbles: true, cancelable: true }));
  await act(async () => { key("keydown"); });
  await act(async () => launchStore.set({ rules: { ...rules, creation_fee: "500000001" } }));
  // A browser clicks as the key lifts. A click that comes later is no longer that press.
  await act(async () => { key("keyup"); confirm()!.click(); });
  assert.equal(launches, 0, "a press that began on other terms launches nothing");
  await act(async () => launchStore.set({ rules: quantum.rules }));
  const motion = recordAnimations();
  // The balance falls while the review is open: its button says so and signs nothing.
  await fund("3000001999");
  assert.equal(confirm()!.textContent, "Add 0.01 SUI");
  await act(async () => confirm()!.click());
  assert.equal(launches, 0);
  assert.equal(launchStore.get().reviewing, false, "the way to a deposit closes the review");
  assert.equal(deposits, 1, "not over the sheet that is still closing");
  await act(async () => motion.finishAll());
  assert.equal(deposits, 2);
  await show(complete);
  await press("Launch $PIP");
  assert.equal(confirm()!.textContent, "Confirm launch");
  await act(async () => confirm()!.click());
  assert.equal(launches, 1, "the confirm is the one press that launches");
  // Another wallet, or another draft: what was reviewed is gone.
  for (const change of [{ selfAddress: "0x" + "9".repeat(64) }, { draftId: "other" }]) {
    await show(complete);
    await press("Launch $PIP");
    await act(async () => launchStore.set(change));
    assert.equal(launchStore.get().reviewing, false, JSON.stringify(change));
  }
  assert.equal(launches, 1);
  for (const invalid of [{ ...draft, first_buy: -1 }, { ...draft, symbol: "" }]) {
    await show({ ...complete, draft: invalid });
    await act(async () => button().click());
    assert.equal(launchStore.get().reviewed, true);
    assert.equal(launches, 1, "a press on an invalid draft only shows its errors");
  }
  for (const change of [{ logoPreview: "blob:pending" }, { logoFailed: true }, { sheetOpen: true }, { reopening: true },
    { rules: { ...rules, creation_fee: "" } }]) {
    await show({ ...complete, ...change });
    assert.ok(isOff(button()), JSON.stringify(change));
    await act(async () => button().click());
    assert.equal(launches, 1);
    assert.equal(launchStore.get().reviewing, false);
  }
  await show({ ...complete, draft: { ...draft, first_buy: 1.5 } });
  assert.match(button().textContent, /^Add [\d.]+ SUI$/);
  await show({ ...complete, draft: { ...draft, quote_type: USDC_COIN_TYPE, first_buy: 100 } });
  assert.equal(button().textContent, "Add 75 USDC");
  await show(complete);
  await fund(null);
  assert.match(container.innerHTML, /Reference: balance-test/);
  atoms = "5000000000";
  await press(BALANCE_FAILED);
  await act(async () => settleQueries(client));
  assert.equal(isOff(button()), false);

  const pending = Promise.withResolvers<void>();
  hold = pending.promise;
  address = "0x" + "2".repeat(64);
  await show(complete);
  assert.ok(isOff(button()));
  assert.equal(button().getAttribute("aria-busy"), "true");
  assert.match(container.textContent!, /Checking SUI balance/);
  await show();
  assert.equal(button().textContent, "Add name, ticker and logo", "what is missing does not wait for the balance");
  hold = undefined;
  address = "0x" + "3".repeat(64);
  atoms = "1000000000";
  await show({ ...complete, ...quantum });
  pending.resolve();
  await act(async () => settleQueries(client));
  assert.equal(button().textContent, "Add 2.01 SUI");
  assert.equal(launches, 1);
});
