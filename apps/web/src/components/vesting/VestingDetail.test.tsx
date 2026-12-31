import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { installTestDom, isOff, waitFor } from "../../../test/fixtures/social/test-dom.ts";
import type { VestingDetail as Detail } from "@blast/core/modules/vesting/model.ts";

installTestDom();
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "./use-vesting-wallet") {
      return {
        url: "data:text/javascript,export function useVestingWallet() { return globalThis.vestingTestWallet; }",
        shortCircuit: true,
      };
    }
    if (specifier === "next/navigation") {
      return {
        url: "data:text/javascript,export const useRouter = () => ({ push() {} }); export const usePathname = () => '/vesting/fixture';",
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});
const { VestingDetail } = await import("./VestingDetail");
hooks.deregister();
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");

for (const [action, buttonLabel, statusLabel] of [
  ["claim", "Claim vested coins", "Preparing your claim…"],
  ["cancel", "Cancel vesting", "Preparing cancellation"],
  ["close", "Close empty schedule", "Preparing schedule closure"],
] as const) {
  test(`${action} preparation stays on its own button and resets after failure`, async (t) => {
    const wallet = `0x${"a".repeat(64)}`;
    const schedule: Detail["schedule"] = {
      schedule_id: `0x${"b".repeat(64)}`,
      coin_type: "0x2::sui::SUI",
      beneficiary: wallet,
      creator: wallet,
      total: "1000000000",
      released: action === "close" ? "1000000000" : "0",
      refunded: "0",
      refund_recipient: action === "cancel" ? wallet : null,
      cancel_cap_id: null,
      terms:
        action === "claim"
          ? {
              kind: "checkpoints",
              checkpoints: [
                { timestamp_ms: "1", cumulative_amount: "1000000000" },
              ],
            }
          : { kind: "checkpoints", checkpoints: null, checkpoint_count: "1" },
      status: "active",
      created_timestamp_ms: null,
      created_digest: null,
      coin_name: "Sui",
      coin_symbol: "SUI",
      coin_decimals: 9,
      coin_icon_url: null,
      indexed: true,
    };
    const pending = Promise.withResolvers<never>();
    const prepare = t.mock.fn((intent: { action: string }) => {
      assert.equal(intent.action, action);
      return pending.promise;
    });
    const globals = globalThis as unknown as Record<string, unknown>;
    globals.vestingTestWallet = {
      wallet,
      viewer: { signedIn: true },
      busy: false,
      phase: "idle",
      prepare,
      node: null,
    };
    const client = new QueryClient({
      defaultOptions: {
        queries: { staleTime: Infinity, gcTime: 0, retry: false },
      },
    });
    client.setQueryData(
      ["blast", "me", "vesting-eligibility", schedule.schedule_id, wallet, null],
      action === "cancel",
    );
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    t.after(async () => {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
      delete globals.vestingTestWallet;
    });
    await act(async () =>
      root.render(
        <QueryProvider client={client}>
          <VestingDetail
            initial={{ now_ms: Date.now(), schedule, events: [] }}
          />
        </QueryProvider>,
      ),
    );
    const button = [...host.querySelectorAll("button")].find(
      (item) => item.textContent === buttonLabel,
    )!;
    const off = (item: HTMLButtonElement) => item.disabled || item.getAttribute("aria-disabled") === "true";
    assert.ok(button && !off(button));
    await act(async () => button.click());
    assert.equal(prepare.mock.calls[0]?.arguments[0]?.action, action);
    assert.equal(
      button.querySelector('[role="status"]')?.getAttribute("aria-label") ?? button.textContent,
      statusLabel,
    );
    assert.equal(host.querySelectorAll('button [role="status"]').length, action === "claim" ? 0 : 1);
    assert.ok(
      [...host.querySelectorAll("button")]
        .filter((item) =>
          /claim|Cancel vesting|Close empty schedule/i.test(
            item.textContent ?? "",
          ),
        )
        .every(off),
    );
    await act(async () =>
      pending.reject(new Error("Preparation unavailable. Retry.")),
    );
    assert.equal(host.querySelector('button [role="status"]'), null);
    assert.equal(off(button), false);
    assert.match(
      host.querySelector('[role="alert"]')?.textContent ?? "",
      /Preparation unavailable/,
    );
  });
}

/** The one main button beside the claimable amount. */
const claimButton = (host: Element) => host.querySelector<HTMLButtonElement>("[class*=claimAction]")!;
const beneficiary = `0x${"a".repeat(64)}`;
const otherWallet = `0x${"c".repeat(64)}`;
const baseSchedule: Detail["schedule"] = {
  schedule_id: `0x${"b".repeat(64)}`,
  coin_type: "0x2::coin::TOKEN",
  beneficiary,
  creator: otherWallet,
  total: "124968397112711982",
  released: "0",
  refunded: "0",
  refund_recipient: otherWallet,
  cancel_cap_id: null,
  terms: {
    kind: "linear",
    start_ms: "1792276800000",
    period_ms: "2592000000",
    periods: "12",
    cliff_ms: "0",
  },
  status: "active",
  created_timestamp_ms: null,
  created_digest: null,
  coin_name: "Test",
  coin_symbol: "TOKEN",
  coin_decimals: 9,
  coin_icon_url: null,
  indexed: true,
};

async function mountDetail(
  t: TestContext,
  options: {
    schedule?: Detail["schedule"];
    now?: number;
    wallet?: string | null;
    loading?: boolean;
    sessionPending?: boolean;
    signedIn?: boolean;
    walletError?: boolean;
    retryWallet?: () => Promise<void>;
    authority?: boolean;
    execute?: () => Promise<unknown>;
    refresh?: () => Promise<unknown>;
  } = {},
) {
  t.mock.method(window.HTMLCanvasElement.prototype, "getContext", () => null);
  // The detail's clock ticks to Date.now() after a second; pin it to the fixture's time so a slow run
  // does not read the real date (before the first release, nothing is claimable).
  const nowMs = options.now ?? 1792276800000 - 1;
  t.mock.method(Date, "now", () => nowMs);
  const schedule = options.schedule ?? baseSchedule;
  const address = options.wallet === undefined ? beneficiary : options.wallet;
  const attempt = {
    action: "claim",
    request_id: "fixture",
    state: "submitted",
    digest: "BMwg3HvPTPQaKr9Lnk5jjNkw1bseCftzVgdaGksass4W",
    gas_budget: "1",
    transaction_bytes: "not-signable",
    expires_at_ms: Date.now() + 60000,
  };
  (globalThis as unknown as Record<string, unknown>).vestingTestWallet = {
    wallet: address,
    viewer: { signedIn: options.signedIn ?? !!address, sessionPending: options.sessionPending ?? false },
    busy: false,
    phase: "idle",
    node: null,
    walletLoading: !!options.loading,
    walletError: !!options.walletError,
    retryWallet: options.retryWallet ?? (async () => {}),
    prepare: async () => attempt,
    execute: options.execute ?? (async () => attempt),
    refresh: options.refresh ?? (async () => attempt),
  };
  const client = new QueryClient({
    defaultOptions: {
      queries: { staleTime: Infinity, gcTime: 0, retry: false },
    },
  });
  client.setQueryData(
    ["blast", "me", "vesting-eligibility", schedule.schedule_id, address, null],
    !!options.authority,
  );
  const host = document.createElement("div");
  host.setAttribute("data-blast-ui", "");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  });
  const render = (currentSchedule = schedule) =>
    root.render(
      <QueryProvider client={client}>
        <VestingDetail
          initial={{
            now_ms: nowMs,
            schedule: currentSchedule,
            events: [],
          }}
        />
      </QueryProvider>,
    );
  await act(async () => render());
  return { host, client, render };
}

const CLAIMABLE_AT = 1794868800000;
for (const [name, options, words, release] of [
  ["future release", {}, "Nothing to claim yet", "First release: 16 Nov ’26"],
  ["signed out before the first release", { wallet: null }, "Nothing to claim yet", "First release: 16 Nov ’26"],
  ["wrong wallet", { now: CLAIMABLE_AT, wallet: otherWallet }, "Only the recipient can claim", null],
  ["no wallet yet", { now: CLAIMABLE_AT, wallet: null, signedIn: true }, "Your Blast wallet isn’t ready yet", null],
  ["wallet loading", { now: CLAIMABLE_AT, loading: true }, "Claim vested coins", null],
  ["missing terms", { schedule: { ...baseSchedule, terms: { kind: "checkpoints" as const, checkpoints: null, checkpoint_count: "3" } } }, "The release data is unavailable", null],
  ["canceled", { schedule: { ...baseSchedule, status: "canceled" as const } }, "This vesting is canceled", null],
  ["closed", { schedule: { ...baseSchedule, status: "closed" as const } }, "This vesting is closed", null],
  ["fully claimed", { now: 1830000000000, schedule: { ...baseSchedule, released: baseSchedule.total } }, "All coins are claimed", null],
] as const) {
  test(`${name}: the claim button says why it is off`, async (t) => {
    const { host } = await mountDetail(t, options);
    const button = claimButton(host);
    assert.equal(button.textContent, words);
    assert.ok(isOff(button));
    const note = host.querySelector("#vesting-next-release");
    assert.equal(button.getAttribute("aria-describedby"), note?.id ?? null);
    assert.equal(note?.textContent?.startsWith(release ?? "") ?? false, release !== null);
  });
}

test("a visitor signs in on the claim button, and only when there is something to claim", async (t) => {
  const { host } = await mountDetail(t, { now: CLAIMABLE_AT, wallet: null });
  const button = claimButton(host);
  assert.equal(button.textContent, "Sign in");
  assert.ok(!isOff(button));
});

test("a wallet that did not load is read again from the claim button, before the first release too", async (t) => {
  const retry = t.mock.fn(async () => {});
  const { host } = await mountDetail(t, { walletError: true, retryWallet: retry });
  const button = claimButton(host);
  assert.equal(button.textContent, "Your wallet didn’t load. Try again");
  await act(async () => button.click());
  assert.equal(retry.mock.callCount(), 1);
});

test("refund recipient is separate and cannot cancel without verified key ownership", async (t) => {
  const { host } = await mountDetail(t, { wallet: otherWallet });
  assert.ok(
    host.querySelector(
      `[aria-label="Copy full beneficiary address: ${beneficiary}"]`,
    ),
  );
  assert.doesNotMatch(
    host.textContent!,
    /Your wallet holds the cancellation key/,
  );
  const cancel = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Cancel vesting",
  );
  assert.equal(cancel, undefined);
  assert.match(host.textContent!, /This wallet cannot cancel this vesting\./);
  assert.doesNotMatch(host.textContent!, /cancellation key required/);
});

test("stale schedule blocks a claim and exposes recovery", async (t) => {
  const { host, client } = await mountDetail(t, { now: 1794868800000 });
  await act(async () => {
    client
      .getQueryCache()
      .find({ queryKey: ["vesting", baseSchedule.schedule_id] })!
      .setState({ status: "error", error: new Error("read unavailable") });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const fetch = t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => undefined));
  const button = claimButton(host);
  assert.equal(button.textContent, "The schedule didn’t load. Try again");
  assert.match(host.textContent!, /Displaying the last confirmed schedule/);
  await act(async () => button.click());
  await waitFor(() => fetch.mock.callCount() > 0, "the schedule is read again");
});

test("claim balances shorten decimals while inspection and review retain the exact payout", async (t) => {
  const total = "123456123456789";
  const { host } = await mountDetail(t, {
    schedule: {
      ...baseSchedule,
      total,
      terms: {
        kind: "checkpoints",
        checkpoints: [{ timestamp_ms: "1", cumulative_amount: total }],
      },
    },
  });
  const inspect = host.querySelector(
    '[aria-label="Copy full claimable amount: 123,456.123456789 TOKEN"]',
  )!;
  assert.match(inspect.textContent!, /≈ 123,456\.12/);
  assert.doesNotMatch(inspect.textContent!, /123456789/);
  assert.equal(host.querySelector("details, summary"), null);
  const claim = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Claim vested coins",
  )!;
  await act(async () => claim.click());
  const review = document.querySelector('[role="dialog"]')!;
  assert.match(review.textContent!, /123,456\.123456789/);
  assert.match(review.textContent!, /You receive/);
  assert.ok(review.querySelector('[aria-label="Close"]'));
  assert.ok(review.querySelector(`[aria-label="Copy full beneficiary address: ${beneficiary}"]`));
  assert.doesNotMatch(review.textContent!, /≈/);
});

test("the primary balance and irrevocable policy are visible without opening metadata", async (t) => {
  const { host } = await mountDetail(t, {
    now: 1794868800000,
    schedule: { ...baseSchedule, refund_recipient: null },
  });
  const amount = host.querySelector(
    '[aria-label^="Copy full claimable amount:"]',
  )!;
  assert.match(amount.textContent!, /≈ 10\.41M/);
  assert.doesNotMatch(amount.textContent!, /10,414,033/);
  assert.match(amount.getAttribute("aria-label")!, /10,414,033\.09/);
  assert.match(
    host.textContent!,
    /Irrevocable/,
  );
  assert.doesNotMatch(host.textContent!, /Contract details|Vesting created/);
  assert.equal(host.querySelector('button[aria-label*="timestamp"]'), null);
});

test("cancellation authority loading, unknown, failure and denial stay distinct", async (t) => {
  const { host, client } = await mountDetail(t);
  const query = client.getQueryCache().find({
    queryKey: [
      "blast",
      "me",
      "vesting-eligibility",
      baseSchedule.schedule_id,
      beneficiary,
      null,
    ],
  })!;
  const update = async (state: Parameters<typeof query.setState>[0]) => {
    await act(async () => {
      query.setState(state);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };
  const message = () =>
    host.querySelector("#vesting-cancel-explanation")!.textContent!;
  assert.equal(message(), "This wallet cannot cancel this vesting.");
  await update({ data: undefined, status: "pending", fetchStatus: "fetching" });
  assert.equal(message(), "Checking cancellation permissions…");
  await update({ status: "success", fetchStatus: "idle" });
  assert.equal(message(), "Cancellation permissions are unknown.");
  await update({ status: "error", error: new Error("unavailable") });
  assert.equal(message(), "Unable to check cancellation permissions.");
  assert.ok(
    [...host.querySelectorAll("button")].some(
      (button) => button.textContent === "Retry authority check",
    ),
  );
  assert.equal(
    [...host.querySelectorAll("button")].some(
      (button) => button.textContent === "Cancel vesting",
    ),
    false,
  );
});

test("authorized cancellation keeps its button stable during permission refresh", async (t) => {
  const { host, client } = await mountDetail(t, { authority: true });
  const cancel = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Cancel vesting",
  )!;
  assert.ok(cancel && !cancel.disabled);
  const query = client.getQueryCache().find({
    queryKey: [
      "blast",
      "me",
      "vesting-eligibility",
      baseSchedule.schedule_id,
      beneficiary,
      null,
    ],
  })!;
  await act(async () => {
    query.setState({ fetchStatus: "fetching" });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.ok(cancel.isConnected && cancel.disabled);
  assert.equal(cancel.getAttribute("aria-busy"), "true");
  await act(async () => {
    query.setState({ data: false, status: "success", fetchStatus: "idle" });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(cancel.isConnected, false);
  assert.match(host.textContent!, /This wallet cannot cancel this vesting\./);
});

test("pending submission offers status checks without signing again", async (t) => {
  const execute = t.mock.fn(async () => ({ state: "submitted" }));
  const refresh = t.mock.fn(async () => ({ state: "submitted" }));
  const { host } = await mountDetail(t, {
    now: 1794868800000,
    execute,
    refresh,
  });
  const button = (label: string) =>
    [...document.querySelectorAll("button")].find(
      (button) => button.textContent === label,
    )!;
  await act(async () => button("Claim vested coins").click());
  await act(async () => button("Confirm in wallet").click());
  assert.match(document.body.textContent!, /Confirmation is pending/);
  assert.equal(document.querySelector('[role="alert"]'), null);
  await act(async () => button("Check transaction status").click());
  assert.equal(execute.mock.callCount(), 1);
  assert.equal(refresh.mock.callCount(), 1);
  assert.ok(isOff(claimButton(host)), "one transaction at a time");
});

function activeReview() {
  return document.querySelector('[role="dialog"][aria-modal="true"]');
}

function reviewButton(label: string) {
  return [...(activeReview()?.querySelectorAll("button") ?? [])].find((button) => button.textContent === label);
}

for (const ambiguous of [false, true]) {
  test(ambiguous ? "lost submission response offers status only" : "wallet rejection returns to a fresh review", async (t) => {
    const { VestingReviewRequiredError, VestingSubmissionPendingError } = await import("./execute-reviewed");
    const execute = t.mock.fn(async () => { throw ambiguous ? new VestingSubmissionPendingError("Lost response") : new VestingReviewRequiredError("Wallet rejected"); });
    const refresh = t.mock.fn(async () => ({ state: "submitted" }));
    const { host } = await mountDetail(t, { now: 1794868800000, execute, refresh });
    const claim = [...host.querySelectorAll("button")].find((button) => button.textContent === "Claim vested coins");
    assert.ok(claim);
    await act(async () => claim.click());
    const confirm = await waitFor(() => reviewButton("Confirm in wallet"), "a review that can confirm in the wallet");
    await act(async () => confirm.click());
    await waitFor(() => execute.mock.callCount() === 1, "one wallet execution");
    if (ambiguous) {
      const checkStatus = await waitFor(() => reviewButton("Check transaction status"), "a status check after the lost response");
      await act(async () => checkStatus.click());
      await waitFor(() => refresh.mock.callCount() === 1, "one status refresh");
      assert.equal(execute.mock.callCount(), 1);
    } else {
      await waitFor(() => /Wallet rejected/.test(host.querySelector('[role="alert"]')?.textContent ?? ""), "the wallet rejection alert");
      await waitFor(() => activeReview() === null, "wallet rejection to close the active review");
      await act(async () => claim.click());
      await waitFor(() => reviewButton("Confirm in wallet"), "a new review that can confirm in the wallet");
    }
  });
}

test("dismissing a pending review reopens the same attempt without preparing again", async (t) => {
  const execute = t.mock.fn(async () => ({ state: "submitted" }));
  const refresh = t.mock.fn(async () => ({ state: "submitted" }));
  await mountDetail(t, { now: 1794868800000, execute, refresh });
  const globals = globalThis as unknown as { vestingTestWallet: { prepare: (...args: unknown[]) => unknown } };
  const prepare = t.mock.method(globals.vestingTestWallet, "prepare");
  const button = (label: string) => [...document.querySelectorAll("button")].find(button => button.textContent === label)!;
  await act(async () => button("Claim vested coins").click());
  await act(async () => button("Confirm in wallet").click());
  await act(async () => document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  await act(async () => button("Check transaction status").click());
  await act(async () => button("Check transaction status").click());
  assert.equal(prepare.mock.callCount(), 1);
  assert.equal(execute.mock.callCount(), 1);
  assert.equal(refresh.mock.callCount(), 1);
  assert.match(document.querySelector('[role="dialog"]')!.textContent!, /View transaction/);
});

test("pending detail recovery belongs to its account and is restored on return", async (t) => {
  const refresh = t.mock.fn(async () => ({ state: "submitted" }));
  const { host, render } = await mountDetail(t, { now: 1794868800000, refresh });
  const globals = globalThis as unknown as { vestingTestWallet: { wallet: string; viewer: { signedIn: boolean; sessionIdentity?: string }; prepare: () => Promise<unknown> } };
  const original = globals.vestingTestWallet;
  const button = (label: string) => [...document.querySelectorAll("button")].find(button => button.textContent === label);
  await act(async () => button("Claim vested coins")!.click());
  await act(async () => button("Confirm in wallet")!.click());
  await act(async () => document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  globals.vestingTestWallet = { ...original, viewer: { signedIn: true, sessionIdentity: "another-account" } };
  await act(async () => render());
  assert.equal(activeReview() === null, true, "the other account has no active review");
  assert.ok(button("Claim vested coins"));
  assert.equal(refresh.mock.callCount(), 0);
  globals.vestingTestWallet = original;
  await act(async () => render());
  assert.ok(button("Check transaction status"));
  await act(async () => button("Check transaction status")!.click());
  await act(async () => button("Check transaction status")!.click());
  assert.equal(refresh.mock.callCount(), 1);
  assert.ok(isOff(claimButton(host)), "one transaction at a time");
});


test("unresolved authentication never asserts a settled sign-in requirement", async (t) => {
  const { host } = await mountDetail(t, { wallet: null, sessionPending: true });
  const explanation = host.querySelector("#vesting-cancel-explanation");
  assert.doesNotMatch(explanation?.textContent ?? "", /Sign in/);
  assert.match(explanation?.textContent ?? "", /Checking/);
  assert.equal([...host.querySelectorAll("button")].some(button => button.textContent === "Cancel vesting" && !button.disabled), false);
});


for (const signedIn of [false, true]) {
  test(`pending authentication blocks cached authority and claim (signedIn=${signedIn})`, async (t) => {
    const { host } = await mountDetail(t, { now: 1794868800000, sessionPending: true, signedIn, authority: true });
    assert.match(host.querySelector("#vesting-cancel-explanation")!.textContent!, /Checking cancellation permissions/);
    assert.equal(claimButton(host).nextElementSibling?.textContent, "Checking your wallet", "read out, not shown");
    assert.ok(host.querySelector('#vesting-cancel-explanation [role="status"][aria-label="Checking cancellation permissions…"]'));
    assert.doesNotMatch(claimButton(host).textContent!, /Sign in/);
    const claim = [...host.querySelectorAll("button")].find(button => button.textContent === "Claim vested coins");
    assert.ok(claim && isOff(claim));
    assert.ok([...host.querySelectorAll("button")].filter(button => /Cancel vesting/.test(button.textContent ?? "")).every(button => button.disabled));
  });
}

test("confirmed signed-out cancellation guidance is separate from unresolved wallet and permission", async (t) => {
  const { host, client, render } = await mountDetail(t, { wallet: null, signedIn: false });
  const wallet = (globalThis as unknown as { vestingTestWallet: { wallet: string | null; viewer: { signedIn: boolean; sessionPending: boolean }; walletLoading: boolean } }).vestingTestWallet;
  const message = () => host.querySelector("#vesting-cancel-explanation")!.textContent!;
  assert.match(message(), /^Sign in/);
  await act(async () => { wallet.viewer.signedIn = true; wallet.walletLoading = true; render(); });
  assert.equal(message(), "Loading your wallet…");
  await act(async () => {
    wallet.walletLoading = false;
    wallet.wallet = beneficiary;
    client.setQueryData(["blast", "me", "vesting-eligibility", baseSchedule.schedule_id, beneficiary, null], true);
    render();
  });
  assert.equal(host.querySelector("#vesting-cancel-explanation"), null);
  const cancel = [...host.querySelectorAll("button")].find(button => button.textContent === "Cancel vesting");
  assert.ok(cancel && !cancel.disabled);
  assert.equal(cancel.getAttribute("aria-describedby"), null);
});

test("wallet, principal and schedule changes cannot reuse another permission result", async (t) => {
  const pending = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", () => pending.promise);
  const { host, render } = await mountDetail(t, { authority: true });
  const wallet = (globalThis as unknown as { vestingTestWallet: { wallet: string; viewer: { signedIn: boolean; sessionIdentity?: string } } }).vestingTestWallet;
  const message = () => host.querySelector("#vesting-cancel-explanation")?.textContent;
  const granted = "Your wallet holds the cancellation key.";
  assert.equal(message(), undefined);
  assert.doesNotMatch(host.textContent!, /Cancelable · cancellation key required|Your wallet holds the cancellation key\./);
  assert.ok([...host.querySelectorAll("button")].some(button => button.textContent === "Cancel vesting" && !button.disabled));
  await act(async () => { wallet.wallet = otherWallet; render(); });
  assert.equal(message(), "Checking cancellation permissions…");
  assert.equal([...host.querySelectorAll("button")].some(button => button.textContent === "Cancel vesting" && !button.disabled), false);
  await act(async () => { wallet.wallet = beneficiary; wallet.viewer.sessionIdentity = "different-principal"; render(); });
  assert.equal(message(), "Checking cancellation permissions…");
  await act(async () => { wallet.viewer.sessionIdentity = undefined; render({ ...baseSchedule, schedule_id: `0x${"d".repeat(64)}` }); });
  assert.equal(message(), "Checking cancellation permissions…");
  assert.doesNotMatch(host.textContent!, new RegExp(granted));
});


test("an open transaction review cannot sign while its principal is hydrating", async (t) => {
  const execute = t.mock.fn(async () => { throw new Error("must not sign"); });
  const { host, render } = await mountDetail(t, { now: 1794868800000, execute });
  const wallet = (globalThis as unknown as { vestingTestWallet: { viewer: { signedIn: boolean; sessionPending?: boolean; sessionIdentity?: string } } }).vestingTestWallet;
  wallet.viewer.sessionIdentity = "fixture-owner";
  await act(async () => render());
  const claim = [...host.querySelectorAll("button")].find(button => button.textContent === "Claim vested coins")!;
  await act(async () => claim.click());
  const confirm = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Confirm in wallet")!;
  assert.ok(confirm && !isOff(confirm));
  await act(async () => { wallet.viewer.sessionPending = true; render(); });
  assert.ok(isOff(confirm));
  await act(async () => confirm.click());
  assert.equal(execute.mock.callCount(), 0);
});


for (const indexed of [true, false]) {
  test(`empty activity is omitted (indexed=${indexed})`, async (t) => {
    const { host } = await mountDetail(t, { schedule: { ...baseSchedule, indexed } });
    assert.ok(![...host.querySelectorAll("h2")].some(heading => heading.textContent === "Activity"));
    assert.doesNotMatch(host.textContent!, /No lifecycle events|indexing catches up/);
  });
}

test("canceled schedules distinguish the refunded balance from planned dates", async (t) => {
  const { host } = await mountDetail(t, {
    schedule: { ...baseSchedule, status: "canceled", released: "2000000000", refunded: "3000000000", total: "5000000000" },
    now: 1794868800000,
  });
  assert.match(host.textContent!, /Refunded3\s*TOKEN/);
  assert.match(host.textContent!, /No more releases are due/);
  assert.match(host.textContent!, /Planned end/);
  assert.doesNotMatch(host.textContent!, /Final release/);
  assert.equal(claimButton(host).textContent, "This vesting is canceled");
});

test("a canceled single release keeps its planned date with the refund, without a projection", async (t) => {
  const { host } = await mountDetail(t, {
    schedule: {
      ...baseSchedule, status: "canceled", released: "0", refunded: baseSchedule.total,
      terms: { kind: "checkpoints", checkpoints: [{ timestamp_ms: "1827662400000", cumulative_amount: baseSchedule.total }] },
    },
    now: 1797451200000,
  });
  assert.match(host.textContent!, /Refunded/);
  assert.match(host.textContent!, /Planned unlock/);
  assert.ok(host.querySelector('time[datetime="2027-12-01T12:00:00.000Z"]'));
  assert.doesNotMatch(host.textContent!, /Release schedule|View all|original projection|All tokens unlock/);
});

test("missing release data omits optional figures and chart and says so on the claim button", async (t) => {
  const { host } = await mountDetail(t, {
    schedule: { ...baseSchedule, terms: { kind: "checkpoints", checkpoints: null, checkpoint_count: "1" } },
  });
  assert.ok(![...host.querySelectorAll("dt")].some(label => label.textContent === "Locked"));
  assert.equal(host.querySelector('[aria-label^="Copy full claimable amount:"]'), null);
  assert.ok(![...host.querySelectorAll("h3")].some(heading => heading.textContent === "Release schedule"));
  assert.doesNotMatch(host.textContent!, /Release dates are unavailable|—/);
  assert.equal(claimButton(host).textContent, "The release data is unavailable");
});

test("cliff dates and confirmed gas information remain visible", async (t) => {
  const schedule = { ...baseSchedule, terms: { ...baseSchedule.terms, kind: "linear" as const, start_ms: "1792276800000", period_ms: "2592000000", periods: "12", cliff_ms: "1000" } };
  const { host, client, render } = await mountDetail(t, { schedule, now: 1794868800000 });
  assert.ok([...host.querySelectorAll("dt")].some(label => label.textContent === "Cliff"));
  assert.doesNotMatch(host.textContent!, /At the cliff|Review network gas before signing/);
  const wallet = (globalThis as unknown as { vestingTestWallet: { fee?: string } }).vestingTestWallet;
  await act(async () => {
    wallet.fee = "sponsored";
    client.setQueryData(["vesting", schedule.schedule_id], { now_ms: 1794868800000, schedule, events: [{ event_id: "created", kind: "created", timestamp_ms: schedule.terms.start_ms, digest: "BMwg3HvPTPQaKr9Lnk5jjNkw1bseCftzVgdaGksass4W", payload: {} }] });
    render();
  });
  assert.match(host.textContent!, /Gas covered by Blast/);
});

test("expanded releases reuse preview rows and paginate without duplicating dates", async (t) => {
  const schedule = { ...baseSchedule, terms: { kind: "linear" as const, start_ms: "1792276800000", period_ms: "2592000000", periods: "12", cliff_ms: "0" } };
  const { host } = await mountDetail(t, { schedule, now: 1792276800000 });
  const click = async (label: string) => {
    await act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
  };
  const preview = host.querySelector('dl[aria-label="Upcoming releases"]')!;
  const first = preview.querySelector("time")!.dateTime;
  await click("View all releases");
  const list = host.querySelector('dl[aria-label="All releases"]')!;
  assert.equal(list.className, preview.className);
  assert.equal(list.children.length, 8);
  assert.equal(list.querySelector("time")!.dateTime, first);
  assert.match(list.textContent!, /Total/);
  assert.equal(host.contains(preview), false);
  await click("Next page");
  assert.equal(list.children.length, 4);
  await click("Previous page");
  assert.equal(list.querySelector("time")!.dateTime, first);
  await click("Show fewer releases");
  assert.equal(host.querySelector('dl[aria-label="Upcoming releases"]')!.children.length, 3);
});

test("one self-lock shows the full unlock once, keeps exact values and offers no empty release list", async (t) => {
  const total = "10672914546573066";
  const schedule: Detail["schedule"] = {
    ...baseSchedule, creator: beneficiary, refund_recipient: null, total, coin_symbol: "QSUI",
    coin_type: otherWallet + "::qsui::QSUI", created_timestamp_ms: "1797313383673",
    terms: { kind: "checkpoints", checkpoints: [{ timestamp_ms: "1827662400000", cumulative_amount: total }] },
  };
  const { host } = await mountDetail(t, { schedule, now: 1797451200000 });
  assert.match(host.textContent!, /One-time release/);
  assert.match(host.textContent!, /1 Dec 2027 · 12:00 UTC/);
  assert.match(host.textContent!, /100%/);
  assert.doesNotMatch(host.textContent!, /Release schedule|View all|Next unlock|First release|Final release/);
  assert.equal(host.querySelector('progress, [aria-label^="Cumulative"]'), null);
  assert.equal(host.querySelector('[aria-label="Copy full total allocation: 10,672,914.546573066 QSUI"]')?.textContent, "10.67MQSUI");
  assert.ok(host.querySelector('button[aria-label*="Copy creator and recipient address"]'));
  assert.equal(claimButton(host).textContent, "Nothing to claim yet");
});

const oneRelease: Detail["schedule"] = { ...baseSchedule, terms: { kind: "checkpoints", checkpoints: [{ timestamp_ms: "1827662400000", cumulative_amount: baseSchedule.total }] } };
for (const [kind, schedule] of [["stepped", baseSchedule], ["one-time", oneRelease]] as const) {
  test(`with amounts hidden, your own ${kind} schedule shows none`, async (t) => {
    const { host } = await mountDetail(t, { schedule, now: CLAIMABLE_AT });
    await act(async () => setShellPref("amountsHidden", true));
    // The whole is 124.96M, a twelfth of it 10.41M.
    assert.doesNotMatch(host.innerHTML, /124[.,]9|124,968|10[.,]41|62[.,]48/);
    assert.match(host.textContent!, /••••/);
  });
  test(`with amounts hidden, someone else's ${kind} schedule keeps its figures`, async (t) => {
    const { host } = await mountDetail(t, { schedule, now: CLAIMABLE_AT, wallet: `0x${"d".repeat(64)}` });
    await act(async () => setShellPref("amountsHidden", true));
    assert.match(host.textContent!, /124\.9/);
  });
}

test("with amounts hidden, the review of a claim still says what you receive", async (t) => {
  const { host } = await mountDetail(t, { now: CLAIMABLE_AT });
  await act(async () => setShellPref("amountsHidden", true));
  await act(async () => claimButton(host).click());
  assert.match(document.querySelector('[role="dialog"]')!.textContent!, /You receive10,414,033/);
});

test("a longer schedule with one payment left keeps its chart and history", async (t) => {
  const { host } = await mountDetail(t, { now: 1792276800000 + 11 * 2592000000 });
  assert.match(host.textContent!, /Release schedule/);
  assert.match(host.textContent!, /View all releases/);
  assert.doesNotMatch(host.textContent!, /One-time release/);
});
