import assert from "node:assert/strict";
import test from "node:test";
import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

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
  await act(async () => root.render(<LaunchCard form={{ state, issues: issuesOf(state), rules }} onLogo={() => undefined} />));
  const press = async (label: string) => act(async () => {
    [...document.querySelectorAll("button")].find((button) => button.textContent === label)!.click();
  });
  for (const label of ["X", "Telegram", "Site"]) {
    await press(label);
    const field = document.querySelector<HTMLInputElement>(`input[aria-label="${label} link"]`)!;
    await waitFor(() => field && document.activeElement === field, "the link editor receives focus", 2000);
    assert.ok(field.closest("[data-ui-field]"));
    await press("Done");
  }
  await press("More");
  const search = document.querySelector<HTMLInputElement>('[aria-label="Search coins"]')!;
  assert.ok(search.closest('[role="dialog"]'));
  await act(async () => {
    setInputValue(search, "coin50");
    search.dispatchEvent(testEvent("input"));
  });
  assert.doesNotMatch(search.closest('[role="dialog"]')!.textContent!, /COIN49/);
  await press("COIN50");
  assert.equal(launchStore.get().draft.quote_type, quotes.at(-1));
});

test("Launch checks the selected wallet, rechecks a top-up and includes only SUI costs", async (t) => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { SUI_COIN_TYPE, USDC_COIN_TYPE } = await import("@blast/core/lib/sui/coin-types.ts");
  const { onlineManager } = await import("@tanstack/react-query");
  t.after(() => onlineManager.setOnline(true));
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
    if (coin !== SUI_COIN_TYPE) return Response.json({ error: { code: "not_found" } }, { status: 404 });
    await hold;
    if (atoms === null) return Response.json({ error: { code: "not_found" } }, { status: 404, headers: { "x-request-id": "balance-test" } });
    return Response.json({ address, coin_type: coin, atoms, as_of_ms: ++reads });
  });
  const token = async () => "token";
  async function show(change: Partial<typeof base> = {}) {
    const state = { ...base, phase: "ready" as const, networkFees: "wallet" as const, selfAddress: address, ...change };
    launchStore.reset(state);
    await act(async () => root.render(withQueryClient(client,
      <ShellActionsProvider><Deposit /><SocialViewerProvider signedIn getAccessToken={token}>
        <LaunchCard form={{ state, issues: issuesOf(state), rules: state.rules! }} onLogo={() => undefined} />
      </SocialViewerProvider></ShellActionsProvider>,
    )));
    await act(async () => settleQueries(client));
  }
  const button = () => container.querySelector<HTMLButtonElement>("[data-launch]")!;
  const press = async (label: string) => act(async () => {
    [...container.querySelectorAll("button")].find((item) => item.textContent === label)!.click();
  });
  const recheck = async () => {
    await press("Recheck balance");
    await act(async () => settleQueries(client));
  };
  await show();
  assert.doesNotMatch(container.textContent!, /Free to launch/);
  assert.equal(button().disabled, true);
  assert.match(document.getElementById(button().getAttribute("aria-describedby")!)!.textContent!, /Add 0\.000000001 SUI to cover the 2 SUI gas reserve/);
  await press("Add funds");
  assert.equal(deposits, 1);
  await press("Check draft");
  assert.equal(launchStore.get().reviewed, true);
  await waitFor(() => document.activeElement?.hasAttribute("data-f"), "Check draft focuses the first invalid field");
  assert.equal(button().disabled, true);
  atoms = "2000000000";
  const delayed = Promise.withResolvers<void>();
  hold = delayed.promise;
  const control = (label: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === label)!;
  const retry = control("Recheck balance");
  const deposit = control("Add funds");
  retry.focus();
  await press("Recheck balance");
  await waitFor(() => retry.getAttribute("aria-busy") === "true", "Recheck enters its pending state");
  assert.ok(document.activeElement === retry, "Recheck retains focus after a top-up");
  assert.equal(retry.getAttribute("aria-disabled"), "true");
  assert.equal(deposit.isConnected, true);
  assert.equal(button().disabled, true);
  delayed.resolve();
  await act(async () => settleQueries(client));
  assert.equal(button().disabled, false);
  await show({ draft: { ...base.draft, quote_type: CREATE_SUI_QUOTE_TYPE, first_buy: 0.5 }, rules: { ...rules, creation_fee: "1000000000" } });
  assert.equal(button().disabled, true);
  assert.match(container.textContent!, /Add 1\.5 SUI to launch. You need 3\.5 SUI/);
  await show({ draft: { ...base.draft, quote_type: USDC_COIN_TYPE, first_buy: 100 } });
  assert.equal(button().disabled, false);
  assert.equal(reads, 2, "editing the draft reuses the same wallet read");
  address = "0x" + "2".repeat(64);
  atoms = null;
  await show();
  assert.equal(button().disabled, true);
  assert.match(container.textContent!, /Couldn’t check your SUI balance/);
  assert.match(container.querySelector(".err-code")!.textContent!, /Code: \w+\./);
  atoms = "0";
  const firstRetry = Promise.withResolvers<void>();
  hold = firstRetry.promise;
  const noData = control("Recheck balance");
  noData.focus();
  await press("Recheck balance");
  await waitFor(() => noData.getAttribute("aria-busy") === "true", "retry after a failed first read stays busy");
  assert.ok(document.activeElement === noData, "Recheck retains focus after a failed first read");
  assert.equal(button().disabled, true);
  firstRetry.resolve();
  await act(async () => settleQueries(client));
  assert.equal(button().disabled, true);
  assert.match(container.textContent!, /Add 2 SUI to cover/);
  atoms = null;
  await recheck();
  assert.match(container.querySelector(".err-code")!.textContent!, /Reference: balance-test/);
  const retryRead = Promise.withResolvers<void>();
  hold = retryRead.promise;
  atoms = "0";
  const failedRetry = control("Recheck balance");
  onlineManager.setOnline(false);
  await press("Recheck balance");
  await waitFor(() => failedRetry.getAttribute("aria-busy") === "true", "a paused retry stays busy");
  assert.equal(failedRetry.getAttribute("aria-disabled"), "true");
  assert.equal(client.isFetching(), 0);
  onlineManager.setOnline(true);
  await waitFor(() => client.isFetching() > 0, "the queued retry resumes on reconnect");
  assert.equal(failedRetry.getAttribute("aria-busy"), "true");
  assert.equal(button().disabled, true);
  retryRead.resolve();
  await act(async () => settleQueries(client));
  assert.match(container.textContent!, /Add 2 SUI to cover/);
  // Blast pays for publishing, but the selected wallet still pays the launch fee.
  const quantum = { selectPostQuantum: true, rules: { ...rules, creation_fee: "500000000" } };
  await show(quantum);
  assert.doesNotMatch(container.textContent!, /gas reserve/);
  assert.equal(button().disabled, true);
  atoms = "1440000000";
  await recheck();
  assert.equal(button().disabled, true);
  assert.match(document.getElementById(button().getAttribute("aria-describedby")!)!.textContent!, /Add 1\.56 SUI to launch, plus gas/);
  await press("Add funds");
  assert.equal(deposits, 2);
  for (const balance of ["3000000000", "3000000001", "3000001999"]) {
    atoms = balance;
    await recheck();
    assert.equal(button().disabled, true);
    assert.match(container.textContent!, /Add SUI for gas/);
  }
  atoms = "3499999999";
  await recheck();
  assert.equal(button().disabled, false);
  await show({ ...quantum, draft: { ...base.draft, quote_type: CREATE_SUI_QUOTE_TYPE, first_buy: 0.5 } });
  assert.equal(button().disabled, true);
  assert.match(container.textContent!, /Add 0\.000000001 SUI to launch, plus gas/);
  await show({ ...quantum, draft: { ...base.draft, quote_type: USDC_COIN_TYPE, first_buy: 100 } });
  assert.equal(button().disabled, false);
  atoms = "0";
  await show({ ...quantum, draft: { ...base.draft, first_buy: 1 } });
  await recheck();
  assert.equal(button().disabled, true);
  await show({ publishing: true });
  assert.equal(button().disabled, false);
  assert.doesNotMatch(container.textContent!, /gas reserve/);
});
