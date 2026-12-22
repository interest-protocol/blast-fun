import assert from "node:assert/strict";
import test from "node:test";
import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { installTestDom, setInputValue, testEvent } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { LaunchCard } = await import("./LaunchCard");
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
    root.render(<LaunchCard form={{ state: live, issues: issuesOf(live), rules }} onLogo={() => undefined} />);
  });
  await render();
  await act(async () => container.querySelector<HTMLButtonElement>(".description")!.click());
  await render();
  assert.ok(launchStore.get().descriptionOpen);
  for (const label of ["X handle", "Telegram", "Website", "Docs URL", "Audit URL"]) {
    const field = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    assert.ok(field.closest("[data-ui-field]"));
  }
  const press = async (label: string) => act(async () => {
    [...document.querySelectorAll("button")].find((button) => button.textContent === label)!.click();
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
  const { launchPublishAction } = await import("./launch-store");
  const { createTestQueryClient, withQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");
  const { SocialViewerProvider } = await import("../SignInGate");
  const { ShellActionsProvider, useShellAction } = await import("#web/components/blast-ui/shell-actions.tsx");
  let deposits = 0;
  function Deposit() {
    useShellAction("openDeposit", () => { deposits++; });
    return null;
  }
  const container = document.createElement("div");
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
    const state = { ...base, accountId: "creator", draftId: "draft", phase: "ready" as const, networkFees: "wallet" as const, selfAddress: address, ...change };
    launchStore.reset(state);
    await act(async () => root.render(withQueryClient(client,
      <ShellActionsProvider><Deposit /><SocialViewerProvider signedIn getAccessToken={token}>
        <LaunchCard form={{ state, issues: issuesOf(state), rules: state.rules! }} onLogo={() => undefined} />
      </SocialViewerProvider></ShellActionsProvider>,
    )));
    if (!hold) await act(async () => settleQueries(client));
  }
  const button = () => container.querySelector<HTMLButtonElement>("[data-launch]")!;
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
  launchPublishAction.set(() => { launches++; });
  t.after(() => launchPublishAction.set(null));
  const submit = () => container.querySelector("form")!.requestSubmit();
  const draft = { ...base.draft, name: "Pip", symbol: "PIP", virtual_quote: 268, graduation_target: 759 };
  const complete = { draft, logoUrl: "https://example.com/logo.png" };
  const quantum = { selectPostQuantum: true, rules: { ...rules, creation_fee: "500000000" } };
  atoms = "1436236979";
  await show();
  assert.equal(button().textContent, "Add funds");
  assert.match(container.textContent!, /Add 0.57 SUI to continue/);
  assert.match(container.textContent!, /Add name, ticker and logo/);
  assert.equal(container.querySelector(".note button [data-ui-chevron]"), null);
  assert.ok(container.querySelector('.note button > svg[aria-hidden="true"]'));
  assert.doesNotMatch(container.textContent!, /Recheck balance|Check draft/);
  submit();
  assert.equal(launches, 0);
  await press("Add funds");
  assert.equal(deposits, 1);
  assert.deepEqual(launchStore.get().draft, base.draft);
  await show({ ...complete, publishing: true, receiptError: "Couldn’t check launch progress. Code: request_failed. Reference: launch-12." });
  assert.equal(container.querySelector('[role="status"] .err-code')?.textContent?.trim(), "Code: request_failed. Reference: launch-12.");
  assert.equal(button().textContent, "Retry progress");
  submit();
  assert.equal(launches, 0);
  await press("Retry progress");
  assert.equal(launchStore.get().receiptError, null);
  await show({ ...complete, publishing: true, receipt: null });
  assert.equal(button().textContent, "Add funds", "an unsigned publish plan still needs the reserve");
  await show({ ...complete, publishing: true, receipt: { launchId: null, coinPublished: false, unconfirmed: true } });
  assert.equal(button().textContent, "Add funds", "an unconfirmed digest does not discount the reserve");
  await press("Check launch progress");
  assert.equal(launchStore.get().receipt, undefined);
  await show({ ...complete, publishing: true, receipt: { launchId: null, coinPublished: true } });
  assert.equal(button().textContent, "Resume launch");
  assert.equal(button().disabled, false, "confirmed publication no longer needs the initial reserve");
  await show(quantum);
  assert.equal(button().textContent, "Add funds");
  assert.match(container.textContent!, /Add 1.57 SUI to continue/);
  const summary = container.querySelector('[aria-label="Launch payment"]')!;
  assert.match(summary.textContent!, /Required balance3 SUI \+ gas/);
  assert.doesNotMatch(summary.textContent!, /3\.000002|0\.000002|Blast pays/);
  assert.ok(button().compareDocumentPosition(container.querySelector(".note button")!) & 4, "requirements follow the primary action");
  assert.equal(reads, 1);
  await fund("3000002000");
  assert.equal(button().disabled, false, "Launch can explain missing fields");
  await press("Launch");
  assert.equal(launchStore.get().reviewed, true);
  assert.equal(launches, 0, "funding alone cannot validate missing fields");
  await show({ ...complete, ...quantum });
  assert.equal(button().disabled, false);
  submit();
  assert.equal(launches, 1);
  await fund("3000001999");
  assert.equal(button().textContent, "Add funds");
  assert.match(container.textContent!, /Add 0.01 SUI/);
  await show(complete);
  assert.equal(button().disabled, false);
  await press("Launch $PIP");
  assert.equal(launches, 2);
  for (const invalid of [{ ...draft, first_buy: -1 }, { ...draft, symbol: "" }]) {
    await show({ ...complete, draft: invalid });
    assert.equal(button().disabled, false);
    submit();
    assert.equal(launchStore.get().reviewed, true);
    assert.equal(launches, 2, "invalid Enter only reveals errors");
  }
  for (const change of [{ logoPreview: "blob:pending" }, { logoFailed: true }, { sheetOpen: true }, { reopening: true },
    { rules: { ...rules, creation_fee: "" } }]) {
    await show({ ...complete, ...change });
    assert.ok(button().disabled, JSON.stringify(change));
    submit();
    assert.equal(launches, 2);
  }
  await show({ ...complete, draft: { ...draft, first_buy: 1.5 } });
  assert.equal(button().textContent, "Add funds");
  await show({ ...complete, draft: { ...draft, quote_type: USDC_COIN_TYPE, first_buy: 100 } });
  assert.match(container.textContent!, /Add 75 USDC/);
  await show(complete);
  await fund(null);
  assert.match(container.textContent!, /Couldn’t check your balance/);
  assert.match(container.textContent!, /Reference: balance-test/);
  atoms = "5000000000";
  await press("Retry balance");
  await act(async () => settleQueries(client));
  assert.equal(button().disabled, false);

  const pending = Promise.withResolvers<void>();
  hold = pending.promise;
  address = "0x" + "2".repeat(64);
  await show(complete);
  assert.ok(button().disabled);
  assert.equal(button().getAttribute("aria-busy"), "true");
  hold = undefined;
  address = "0x" + "3".repeat(64);
  atoms = "1000000000";
  await show({ ...complete, ...quantum });
  pending.resolve();
  await act(async () => settleQueries(client));
  assert.equal(button().textContent, "Add funds");
  assert.match(container.textContent!, /Add 2.01 SUI/);
  assert.equal(launches, 2);
});
