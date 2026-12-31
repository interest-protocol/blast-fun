import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import assert from "node:assert/strict";
import test, { beforeEach, type TestContext } from "node:test";
import { registerHooks } from "node:module";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { installTestDom, isOff, setInputValue, testEvent } from "../../../../test/fixtures/social/test-dom.ts";
import { createTransactionProvider } from "../../../../test/fixtures/workspace/transactions/provider.ts";

const dom = installTestDom();
dom.window.reducedMotion = true;
Object.assign(dom.document, { oninput: null });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { SocialViewerProvider } = await import("../SignInGate");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
// Stub the mounted Privy boundary, so the real host still receives its signer through the bridge.
const reactUrl = import.meta.resolve("react");
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.endsWith("/commit/CommitHost.tsx")) {
      if (specifier.endsWith("/PrivySessionProvider.tsx")) return { shortCircuit: true, url: "data:text/javascript,export const usePrivySessionMounted=()=>true" };
      if (specifier === "../coins/signers") return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(`
        import {useEffect} from ${JSON.stringify(reactUrl)};
        export function PrivyCoinSignerBridge({onChange}) {
          useEffect(()=>{onChange({signer:()=>globalThis.commitPendingSignerFixture()});return()=>onChange(null)},[onChange]);
          return null;
        }
      `)}` };
    }
    // The node's answer about a lost buy is the test's; the look itself is the real one, without its waits.
    if (context.parentURL?.endsWith("/commit/commit-flow.ts") && specifier.endsWith("/trade-settlement.ts")) return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(`
      import { followTrade as follow } from ${JSON.stringify(import.meta.resolve("../trade/trade-settlement.ts"))};
      export * from ${JSON.stringify(import.meta.resolve("../trade/trade-settlement.ts"))};
      export const followTrade = (check, wanted) => follow(check, wanted, 1);
      export const readTradeSettlement = (_client, digest) => globalThis.commitSettlementFixture(digest);
    `)}` };
    if (context.parentURL?.endsWith("/trade/sent-trade-check.ts") && specifier === "./trade-settlement.ts") return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(`
      export * from ${JSON.stringify(import.meta.resolve("../trade/trade-settlement.ts"))};
      export const readTradeSettlement = (_client, digest) => globalThis.commitSettlementFixture(digest);
    `)}` };
    return nextResolve(specifier, context);
  },
});
const { useCommitHost } = await import("./CommitHost");
const { InlineCommit } = await import("./InlineCommit");
const { committedAtoms } = await import("../landed-buys");
type CommitKit = import("./commit-kit").CommitKit;
/** Every read of the sale fails from here on, as the connection that lost the answer would. */
function refuseSale(t: TestContext, provider: ReturnType<typeof createTransactionProvider>) {
  const reads = { count: 0, restore: () => fetching.mock.restore() };
  const answered = globalThis.fetch;
  const fetching = t.mock.method(globalThis, "fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    if (!new URL(String(input), "https://blast.test").pathname.endsWith(`/presales/${provider.detail.presale.presale_id}`)) return answered(input, init);
    reads.count += 1;
    return Promise.reject(new TypeError("Failed to fetch"));
  });
  return reads;
}
/** What Sui says about a buy whose answer got lost: nothing until the test says how it ended. */
function lostBuys(t: TestContext) {
  let answer = Promise.withResolvers<"confirmed" | "failed" | "pending">();
  const asked: string[] = [];
  Object.assign(globalThis, { commitSettlementFixture: (digest: string) => { asked.push(digest); return answer.promise; } });
  t.after(() => Reflect.deleteProperty(globalThis, "commitSettlementFixture"));
  return {
    asked,
    end(now: "confirmed" | "failed" | "pending") {
      answer.resolve(now);
      answer = Promise.withResolvers();
    },
  };
}
// Record the public build request while the real host, panel and transaction flow run.
function recordBuilds(t: TestContext, provider: ReturnType<typeof createTransactionProvider>) {
  const builds: unknown[] = [];
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/api/social/me/commits")) {
      builds.push(JSON.parse(String(init?.body)));
    }
    return provider.fetch(input, init);
  });
  return builds;
}

// One stable token source: a new function on each render would make the host build a new quote source.
const ownerToken = async () => "original-owner";
const router = { bfcacheId: "test", push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {}, hmrRefresh() {} };

async function waitFor(check: () => unknown, label: string) {
  // By the clock: a busy machine gets the time it needs.
  for (const end = Date.now() + 30_000; Date.now() < end;) {
    if (check()) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
  }
  assert.fail(label);
}

// No buy of an earlier test is remembered.
beforeEach(() => dom.window.localStorage.clear());

test("R3-41-AC-7: a dialog sends exact USDC atoms once, retains an unknown outcome, and requires a new press to contribute again", async (t) => {
  const provider = createTransactionProvider();
  Object.assign(globalThis, { commitPendingSignerFixture: provider.signer });
  t.after(() => Reflect.deleteProperty(globalThis, "commitPendingSignerFixture"));
  provider.setMode("unknown");
  const lost = lostBuys(t);
  const builds = recordBuilds(t, provider);
  const client = createTestQueryClient();
  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  const root = createRoot(container);
  function Host() {
    const host = useCommitHost({ presaleDeployed: true, balances: { version: 0, changed: provider.moved } });
    return <><ButtonBase onClick={() => host.overlays.openCommitTo?.(provider.detail.presale.presale_id, null)}>Open commit</ButtonBase>{host.node}</>;
  }
  const render = () => root.render(withQueryClient(client, <AppRouterContext value={router}>
    <SocialViewerProvider signedIn callsign="original" getAccessToken={ownerToken}><ToastProvider><Host /></ToastProvider></SocialViewerProvider>
  </AppRouterContext>));
  t.after(async () => { provider.finish(); await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(render);
  await act(async () => container.querySelector<HTMLButtonElement>("button")!.click());
  await waitFor(() => container.querySelector('input[inputmode="decimal"]'), "dialog loaded");
  const typeAmount = async (value: string) => act(async () => {
    const input = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
    setInputValue(input, value);
    input.dispatchEvent(testEvent("input"));
  });
  const submit = () => container.querySelector<HTMLButtonElement>('[data-kind="commit"] [id^="go-"]')!;
  await typeAmount("12.345678");
  await waitFor(() => submit() && !isOff(submit()), "dialog ready");
  await act(async () => submit().click());
  await waitFor(() => provider.counts.executes === 1, "one execution");
  assert.deepEqual(builds, [{
    presale_id: provider.detail.presale.presale_id,
    pay_with: "QUOTE",
    amount: "12345678",
  }]);
  await act(async () => submit().click());
  assert.equal(provider.counts.signs, 1, "another press during execution cannot sign again");
  assert.equal(provider.counts.builds, 1, "another press during execution cannot build again");
  await act(async () => provider.finish());
  await waitFor(() => lost.asked.length === 1, "Sui is asked about the lost buy");
  assert.deepEqual(lost.asked, [provider.intents[0]!.digest]);
  assert.match(submit().textContent!, /Checking your last buy/);
  await act(async () => submit().click());
  assert.deepEqual([provider.counts.signs, provider.counts.builds], [1, 1], "a press while it looks sends nothing");
  // The sale is read again afterwards, and a read that fails too leaves the form and its words where they are.
  const reads = refuseSale(t, provider);
  await act(async () => {
    // Half a minute has passed: the sale read before is no longer fresh.
    await client.invalidateQueries({ queryKey: queryKeys.presales.detail(provider.detail.presale.presale_id), refetchType: "none" });
    lost.end("pending");
  });
  await waitFor(() => provider.counts.moved === 1, "pending outcome returned");
  await waitFor(() => reads.count > 0, "the sale is read again");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 2700)); render(); });
  const pending = container.querySelector('[data-commit-pending]');
  assert.ok(pending, "the still-open form keeps the recovery information");
  assert.match(pending.textContent!, /Your last buy may still go through\. Blast on another device won’t warn you about it\. Check your activity before you buy again\./);
  assert.ok(pending.querySelector("a")?.href.endsWith(provider.intents[0]!.digest));
  reads.restore();
  assert.equal(container.querySelector('[data-kind="commit"] [role="alert"]'), null);
  assert.equal(container.querySelector('[role="dialog"]')?.getAttribute("aria-modal"), "true", "a commitment that is not confirmed keeps the window open");
  assert.equal(provider.counts.executes, 1, "time and rerender never submit");
  assert.equal(isOff(submit()), false, "pending information does not permanently lock explicit actions");

  provider.setMode("confirmed");
  await typeAmount("50");
  await act(async () => submit().click());
  await waitFor(() => lost.asked.length === 2, "the next press first asks about the last buy");
  await act(async () => lost.end("pending"));
  await waitFor(() => submit().textContent === "You may buy twice. Confirm buy", "and then asks the trader");
  assert.ok(container.querySelector("[data-commit-pending] a"), "with the way to the last buy");
  assert.equal(provider.counts.executes, 1, "nothing was sent");
  assert.equal(provider.counts.builds, 1);
  await act(async () => submit().click());
  await waitFor(() => provider.counts.executes === 2, "a later explicit contribution executes");
  await act(async () => provider.finish());
  await waitFor(() => container.querySelector('[role="dialog"]')?.getAttribute("aria-modal") !== "true", "only a confirmed commitment closes the window");
  assert.equal(provider.counts.executes, 2);
  assert.deepEqual(builds[1], {
    presale_id: provider.detail.presale.presale_id,
    pay_with: "QUOTE",
    amount: "50000000",
  });
});

test("R3-41-AC-7 and OA-43: an inline SUI contribution sends nine-decimal atoms once and keeps an unknown outcome separate from cancellation", async (t) => {
  const provider = createTransactionProvider();
  Object.assign(provider.detail.presale, {
    quote_symbol: "SUI",
    quote_type: SUI_COIN_TYPE,
    quote_decimals: 9,
    min_commitment_atoms: "1000000000",
    wallet_cap_atoms: "5000000000000",
    target_atoms: "10000000000000",
    raised_atoms: "123450000000",
  });
  Object.assign(globalThis, { commitPendingSignerFixture: provider.signer });
  t.after(() => Reflect.deleteProperty(globalThis, "commitPendingSignerFixture"));
  provider.setMode("unknown");
  const lost = lostBuys(t);
  const builds = recordBuilds(t, provider);
  const client = createTestQueryClient();
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  let confirmed = 0;
  let quotes: CommitKit["quotes"] | undefined;
  function Host() {
    const host = useCommitHost({ presaleDeployed: true, balances: { version: 0, changed: provider.moved } });
    quotes = host.overlays.commitKit!.quotes;
    return <><InlineCommit kit={host.overlays.commitKit!} presaleId={provider.detail.presale.presale_id} fallback={null} purchase={{ initialPayCoin: SUI_COIN_TYPE, onConfirmed: () => { confirmed++; } }} />{host.node}</>;
  }
  const render = () => root.render(withQueryClient(client, <AppRouterContext value={router}>
    <SocialViewerProvider signedIn callsign="original" getAccessToken={ownerToken}><ToastProvider><Host /></ToastProvider></SocialViewerProvider>
  </AppRouterContext>));
  t.after(async () => { provider.finish(); await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(render);
  const submit = () => container.querySelector<HTMLButtonElement>('[data-inline-commit] [id^="go-"]')!;
  await waitFor(() => container.querySelector('input[inputmode="decimal"]'), "inline loaded");
  await act(async () => {
    const input = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
    setInputValue(input, "12.345678901");
    input.dispatchEvent(testEvent("input"));
  });
  await waitFor(() => submit() && !isOff(submit()), "inline ready");
  const amount = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  await act(async () => submit().click());
  await waitFor(() => provider.counts.executes === 1, "one execution");
  assert.deepEqual(builds, [{
    presale_id: provider.detail.presale.presale_id,
    pay_with: "QUOTE",
    amount: "12345678901",
  }]);
  await act(async () => submit().click());
  assert.equal(provider.counts.signs, 1);
  assert.equal(provider.counts.builds, 1);
  await act(async () => provider.finish());
  await waitFor(() => lost.asked.length === 1, "Sui is asked about the lost buy");
  assert.match(submit().textContent!, /Checking your last buy/);
  // A tap on the waiting button reads the sale again. The connection that lost the answer loses that read too, and the form stays.
  const reads = refuseSale(t, provider);
  await act(async () => {
    await client.invalidateQueries({ queryKey: queryKeys.presales.detail(provider.detail.presale.presale_id), refetchType: "none" });
    assert.equal(await quotes!.refresh(provider.detail.presale.presale_id), null);
  });
  assert.ok(reads.count > 0, "the sale was read again");
  assert.equal(container.querySelector('input[inputmode="decimal"]'), amount, "a failed read during the look keeps the form");
  assert.match(submit().textContent!, /Checking your last buy/);
  const readsBefore = reads.count;
  await act(async () => lost.end("pending"));
  await waitFor(() => provider.counts.moved === 1, "pending outcome returned");
  await waitFor(() => reads.count > readsBefore, "the sale is read again");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 2700)); render(); });
  const pending = container.querySelector('[data-inline-commit] [data-commit-pending]');
  assert.ok(pending, "inline keeps pending separate from refusal " + container.textContent);
  assert.match(pending.textContent!, /Your last buy may still go through\. Blast on another device won’t warn you about it\. Check your activity before you buy again\./);
  assert.ok(pending.querySelector("a")?.href.endsWith(provider.intents[0]!.digest));
  assert.equal(container.querySelector('[data-inline-commit] [role="alert"]'), null);
  assert.equal(container.querySelector('input[inputmode="decimal"]'), amount, "pending does not reset the form");
  assert.equal(provider.counts.executes, 1);
  assert.equal(confirmed, 0);
  assert.equal(isOff(submit()), false);
  reads.restore();

  provider.setMode("cancelled");
  await act(async () => submit().click());
  await waitFor(() => lost.asked.length === 2, "the next press first asks about the last buy");
  await act(async () => lost.end("failed"));
  // A no in the wallet is a calm status, never an alert.
  await waitFor(() => [...container.querySelectorAll('[data-inline-commit] [role="status"]')].some((node) => /didn’t confirm|cancel|reject/i.test(node.textContent ?? "")), "explicit later cancellation is a calm refusal");
  assert.equal(container.querySelector('[data-inline-commit] [data-commit-pending]'), null);
  assert.equal(container.querySelector('[data-inline-commit] [role="alert"]'), null, "a cancel is not an error");
  assert.equal(provider.counts.signs, 2);
  assert.deepEqual(builds[1], {
    presale_id: provider.detail.presale.presale_id,
    pay_with: "QUOTE",
    amount: "12345678901",
  });
  assert.equal(provider.counts.executes, 1, "cancelled signature never executes");
  assert.equal(confirmed, 0);

  // This one failed on Sui: the form says so and is free again.
  provider.setMode("unknown");
  await act(async () => submit().click());
  await waitFor(() => provider.counts.executes === 2, "the next press sends again");
  await act(async () => provider.finish());
  await waitFor(() => lost.asked.length === 3, "and is looked for in turn");
  await act(async () => lost.end("failed"));
  await waitFor(() => /The buy failed on Sui\. Your coins did not move\./.test(container.querySelector('[data-inline-commit] [role="alert"]')?.textContent ?? ""), "the failure is said");
  assert.deepEqual([confirmed, isOff(submit())], [0, false]);
  assert.equal(container.querySelector("[data-held-commitment]"), null, "nothing went in so far");

  // And this one landed: the window closes on the form as it was sent, and every reader of the sale counts the buy at once.
  await act(async () => submit().click());
  await waitFor(() => provider.counts.executes === 3, "a third press sends again");
  await act(async () => provider.finish());
  await waitFor(() => lost.asked.length === 4, "and is looked for in turn");
  await act(async () => lost.end("confirmed"));
  await waitFor(() => confirmed === 1 && provider.counts.moved === 2, "a buy that landed counts, answer or not");
  assert.equal(container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value, "12.345678901");
  assert.equal(committedAtoms(client, provider.detail.presale.presale_id), "12345678901");
  assert.match(container.querySelector("[data-held-commitment]")?.textContent ?? "", /^You committed12\.3\d* SUI/);
  assert.equal(container.querySelector('[data-inline-commit] [data-commit-pending]'), null);
});
