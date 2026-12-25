import assert from "node:assert/strict";
import test, { mock } from "node:test";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { installTestDom, isOff, recordAnimations, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { ALON_ID, ALON_NOW, ALON_READ, TSUI } from "../../../../test/fixtures/social/commit/alon.ts";
import { ACCESS_TOKEN, WALLET_FACTS, installWalletReads, walletReads } from "../../../../test/fixtures/social/commit/wallet-reads.ts";
import { createCommitQuotes } from "./commit-quote";
import { fetchCommitSale } from "./commit-client";
import { PUBLIC_BASE_COINS } from "../coins/coin-model.ts";
import { commitSaleOf, commitViewerOf } from "./commit-view";
import type { CommitFacts, CommitKit } from "./commit-kit";
import { QueryRefusal } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

const dom = installTestDom();
const motion = recordAnimations();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { InlineCommit } = await import("./InlineCommit");
const { CommitFormLoading } = await import("./CommitFormParts");
const { SocialViewerProvider } = await import("../SignInGate");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");

installWalletReads([TSUI]);
// The fixture sale is open at ALON_NOW; the panel reads the time itself.
mock.method(Date, "now", () => ALON_NOW);
/** The form's main button. */
const goOf = (container: Element) => container.querySelector<HTMLButtonElement>('[id^="go-"]')!;
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });

const factsOf = (detail = ALON_READ): CommitFacts => {
  const sale = commitSaleOf(detail, { suiUsd: null });
  return { detail, sale, viewer: { ...commitViewerOf({ sale, wallet: null, entry: null, allowlist: null }), quoteBalance: 50 }, wallet: WALLET_FACTS, blockers: [], proof: null };
};

async function typeAmount(container: HTMLElement, value: string) {
  const amount = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]');
  assert.ok(amount);
  await settle();
  await act(async () => { setInputValue(amount, value); amount.dispatchEvent(testEvent("input")); });
}

test("a delayed purchase read shows its supplied loading status, then the real form", async (t) => {
  const client = createTestQueryClient();
  const read = Promise.withResolvers<CommitFacts>();
  const quotes = createCommitQuotes<CommitFacts>({ client, read: () => read.promise });
  const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("unexpected swap"), signedIn: false, signIn() {}, deposit() {}, send: async () => assert.fail("preview only") };
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); quotes.dispose(); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client, <InlineCommit kit={kit} presaleId={ALON_ID} purchase={{}} fallback={<p role="status">Loading purchase details</p>} />)));
  assert.match(container.querySelector('[role="status"]')?.textContent ?? "", /Loading purchase details/);
  assert.equal(container.querySelector('input[inputmode="decimal"]'), null);
  assert.ok(container.querySelector('[aria-busy="true"]'));
  assert.equal(container.querySelector("button"), null, "loading must not impersonate an available purchase");
  await act(async () => { read.resolve(factsOf()); });
  assert.ok(container.querySelector('input[inputmode="decimal"]'));
  assert.equal(container.querySelector('[data-presale-state="loading"]'), null);
});

for (const [pays, coin] of [["the presale's own coin", TSUI], ["another coin", PUBLIC_BASE_COINS[0]!]] as const) test(`the Buy sheet's form is laid out the same while the presale is read as once it is ready, paid in ${pays}`, async (t) => {
  const client = createTestQueryClient();
  const read = Promise.withResolvers<CommitFacts>();
  const quotes = createCommitQuotes<CommitFacts>({ client, read: () => read.promise });
  const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("unexpected swap"), signedIn: true, signIn() {}, deposit() {}, send: async () => assert.fail("preview only") };
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); quotes.dispose(); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}>
    <InlineCommit kit={kit} presaleId={ALON_ID} purchase={{ initialPayCoin: coin.coinType, initialPaymentCoin: coin }} fallback={<CommitFormLoading payCoin={coin} place="window" quoteCoin="TSUI" quoteType={TSUI.coinType} />} />
  </SocialViewerProvider>)));
  // The labels and controls on screen, in order: the same ones in the same places, whatever they say yet. A closed section takes no room.
  const rows = () => [...container.querySelectorAll("[data-transaction-form] :is(dt, label, button, input)")].filter((row) => !row.closest("[inert], [hidden]")).map((row) => row.tagName === "BUTTON" || row.tagName === "INPUT" ? row.tagName : row.textContent);
  const waiting = rows();
  assert.ok(waiting.includes("If target missed"));
  assert.ok([...container.querySelectorAll('[role="status"]')].some((status) => status.textContent === "Loading presale terms"));
  await act(async () => { read.resolve(factsOf()); });
  await settle();
  assert.ok(goOf(container), "the real form");
  assert.deepEqual(waiting, rows());
});

test("ALON with nullable USD valuations and TSUI 10 reaches an actionable exact-atom payment form", async (t) => {
  const client = createTestQueryClient();
  const sent: Parameters<CommitKit["send"]>[1][] = [];
  const quotes = createCommitQuotes<CommitFacts>({ client, read: async () => factsOf() });
  const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("unexpected swap quote"), signedIn: true, signIn: () => undefined, deposit: () => undefined,
    send: async (_facts, input) => { sent.push(input); return { status: "sent", digest: "mock" }; } };
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); quotes.dispose(); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}>
    <InlineCommit kit={kit} presaleId={ALON_ID} purchase={{ initialPayCoin: TSUI.coinType }} fallback={<p>Loading presale terms…</p>} />
  </SocialViewerProvider>)));
  await typeAmount(container, "10.000000001");
  const amount = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]');
  assert.equal(amount?.value, "10.000000001");
  const buy = goOf(container);
  assert.equal(isOff(buy), false);
  assert.doesNotMatch(container.textContent!, /Loading presale terms|USDC|\$/);
  await act(async () => buy.click());
  assert.equal(sent[0]?.payWith, "TSUI");
  assert.equal(sent[0]?.quoteAtoms, "10000000001");
  assert.equal(sent[0]?.swapQuoteId, undefined);
});

test("closed, missing, unpriced terms and failed reads resolve to explicit recoverable states", async (t) => {
  const cases = [
    { read: async () => factsOf({ ...ALON_READ, presale: { ...ALON_READ.presale, phase: "cancelled" } }), state: "unavailable", text: /was cancelled/ },
    { read: async () => factsOf({ ...ALON_READ, presale: { ...ALON_READ.presale, phase: "closed" } }), state: "unavailable", text: /has ended/ },
    { read: async () => factsOf({ ...ALON_READ, presale: { ...ALON_READ.presale, phase: "pending", start_ms: ALON_NOW + 60_000 } }), state: "unavailable", text: /hasn’t opened yet/ },
    { read: async () => factsOf({ ...ALON_READ, terms: null }), state: "unavailable", text: /terms are unavailable/ },
    { read: async () => factsOf({ ...ALON_READ, terms: { ...ALON_READ.terms!, presale_price_quote: null } }), state: "unavailable", text: /pricing terms are unavailable/ },
    { read: async (): Promise<CommitFacts> => { throw new QueryRefusal("not_found"); }, state: "unavailable", text: /no longer available/ },
    { read: (): Promise<CommitFacts> => new Promise(() => {}), state: "error", text: /too long/ },
    { read: async (): Promise<CommitFacts> => { throw new Error("offline"); }, state: "error", text: /could not load/ },
  ];
  for (const scenario of cases) await t.test(scenario.state + String(scenario.text), async (sub) => {
    sub.mock.timers.enable({ apis: ["setTimeout"] });
    const client = createTestQueryClient();
    const quotes = createCommitQuotes<CommitFacts>({ client, read: scenario.read });
    const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("unexpected swap quote"), signedIn: true, signIn: () => undefined, deposit: () => undefined, send: async () => assert.fail("unavailable sales cannot be sent") };
    const container = dom.document.createElement("div"); dom.document.body.append(container);
    const root = createRoot(container);
    sub.after(async () => { await act(async () => root.unmount()); quotes.dispose(); client.clear(); container.remove(); });
    await act(async () => root.render(withQueryClient(client, <InlineCommit kit={kit} presaleId={ALON_ID} purchase={{}} fallback={<p>Loading presale terms…</p>} />)));
    await act(async () => { sub.mock.timers.tick(15_000); });
    assert.ok(container.querySelector(`[data-presale-state="${scenario.state}"]`));
    assert.match(container.textContent!, scenario.text);
    assert.doesNotMatch(container.textContent!, /Loading presale terms/);
    assert.equal(container.querySelector('input[inputmode="decimal"]'), null);
    assert.match(container.textContent!, /Try again/);
    assert.equal(container.querySelectorAll("button").length, 1, "one way on: read it again");
    assert.equal(goOf(container), null, "it reads again, it never buys");
  });
});

test("a late response for an earlier selection cannot display that presale or its payment amount", async (t) => {
  const client = createTestQueryClient();
  const late = Promise.withResolvers<CommitFacts>();
  const newer = { ...ALON_READ, presale: { ...ALON_READ.presale, presale_id: `0x${"ff".repeat(32)}`, name: "Next", symbol: "NEXT" } };
  const quotes = createCommitQuotes<CommitFacts>({ client, read: (id) => id === ALON_ID ? late.promise : Promise.resolve(factsOf(newer)) });
  const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("unexpected swap quote"), signedIn: true, signIn: () => undefined, deposit: () => undefined, send: async () => ({ status: "sent", digest: "mock" }) };
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); quotes.dispose(); client.clear(); container.remove(); });
  const render = (id: string) => withQueryClient(client, <InlineCommit kit={kit} presaleId={id} purchase={{ initialPayCoin: TSUI.coinType }} fallback={<p>Loading presale terms…</p>} />);
  await act(async () => root.render(render(ALON_ID)));
  assert.ok(container.querySelector('[aria-busy="true"]'));
  await act(async () => root.render(render(newer.presale.presale_id)));
  await act(async () => { late.resolve(factsOf()); });
  assert.equal(container.querySelector('[data-kind="commit"]')?.getAttribute("data-key"), newer.presale.presale_id);
  assert.doesNotMatch(container.textContent!, /ALON|Loading presale terms/);
});

test("a completed malformed HTTP 200 sale read leaves loading and can be retried", async (t) => {
  let valid = false;
  const client = createTestQueryClient();
  const quotes = createCommitQuotes<CommitFacts>({ client, read: async (id) => {
    const result = await fetchCommitSale({ getAccessToken: async () => null, fetch: async () => Response.json(valid ? ALON_READ : { presale: {} }) }, id);
    if (result.status !== "ok") return null;
    const sale = commitSaleOf(result.body, { suiUsd: null });
    return { detail: result.body, sale, viewer: { ...commitViewerOf({ sale, wallet: null, entry: null, allowlist: null }), quoteBalance: 50 }, wallet: WALLET_FACTS, blockers: [], proof: null };
  } });
  const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("unexpected swap quote"), signedIn: true, signIn: () => undefined, deposit: () => undefined, send: async () => ({ status: "sent", digest: "mock" }) };
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); quotes.dispose(); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}>
    <InlineCommit kit={kit} presaleId={ALON_ID} purchase={{ initialPayCoin: TSUI.coinType }} fallback={<p>Loading presale terms…</p>} />
  </SocialViewerProvider>)));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  assert.equal(quotes.peek(ALON_ID).failed, true);
  assert.doesNotMatch(container.textContent!, /Loading presale terms/);
  assert.match(container.textContent!, /could not|couldn’t/i);
  const retry = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Try again");
  assert.ok(retry);
  valid = true;
  await act(async () => { retry.click(); await new Promise((resolve) => setTimeout(resolve, 20)); });
  assert.ok(container.querySelector('input[inputmode="decimal"]'));
  assert.match(container.textContent!, /TSUI/);
  assert.doesNotMatch(container.textContent!, /Loading presale terms|USDC/);
});

test("an unavailable restored payment stays selected with its amount until the user chooses another coin", async (t) => {
  const client = createTestQueryClient();
  const sui = { ...TSUI, key: SUI_COIN_TYPE, coinType: SUI_COIN_TYPE, symbol: "SUI", name: "Sui" };
  const detail = { ...ALON_READ, presale: { ...ALON_READ.presale, quote_type: sui.coinType, quote_symbol: sui.symbol } };
  const quotes = createCommitQuotes<CommitFacts>({ client, read: async () => factsOf(detail) });
  const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("unexpected swap quote"), signedIn: true, signIn: () => undefined, deposit: () => undefined, send: async () => assert.fail("no amount") };
  const originalFetch = globalThis.fetch;
  const reads = walletReads([sui]);
  const balance = Promise.withResolvers<void>();
  reads.state.hold = balance.promise;
  globalThis.fetch = reads.wrap(originalFetch);
  t.after(() => { globalThis.fetch = originalFetch; });
  const container = dom.document.createElement("div"); container.setAttribute("data-blast-ui", ""); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); quotes.dispose(); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}>
    <InlineCommit kit={kit} presaleId={ALON_ID} purchase={{ initialPayCoin: `0x${"a".repeat(64)}::wal::WAL`, draft: { coinType: `0x${"a".repeat(64)}::wal::WAL`, amount: "10", why: "" } }} fallback={<p>Loading presale terms…</p>} />
  </SocialViewerProvider>)));
  assert.equal(container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value, "10");
  assert.equal(container.querySelector("select"), null);
  assert.ok(container.querySelector('[aria-label="Pay with WAL"]'));
  assert.equal(goOf(container).textContent, "Pay with another coin");
  assert.ok(isOff(goOf(container)));
  reads.state.hold = null;
  balance.resolve();
  await waitFor(() => /Balance 0\u00a0WAL/.test(container.textContent!), "the balance");
  assert.equal(goOf(container).textContent, "Pay with another coin", "the balance does not change what to do");
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Pay with WAL"]')!.click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 80)); });
  const direct = [...container.querySelectorAll<HTMLElement>('[aria-label="Quick choices"] button')].find(option => option.textContent === sui.symbol);
  assert.ok(direct);
  await act(async () => direct.click());
  await act(async () => motion.finishAll());
  assert.equal(container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value, "", "an explicit token change requires an amount in the new units");
  await typeAmount(container, "25");
  assert.equal(container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value, "25");
  assert.doesNotMatch(container.textContent!, /Payment coin unavailable|enter an amount/);
  assert.equal(isOff(goOf(container)), false);
});

test("Buy estimates nothing before an amount, says its terms as rows, and sends exact atoms with an explicit action", async (t) => {
  const client = createTestQueryClient();
  const quotes = createCommitQuotes<CommitFacts>({ client, read: async () => factsOf() });
  const sent: Parameters<CommitKit["send"]>[1][] = [];
  const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("unexpected swap quote"), signedIn: true, signIn: () => undefined, deposit: () => undefined,
    send: async (_facts, input) => { sent.push(input); return { status: "sent", digest: "mock" }; } };
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); quotes.dispose(); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}>
    <InlineCommit kit={kit} presaleId={ALON_ID} purchase={{ initialPayCoin: TSUI.coinType }} fallback={<p>Loading presale terms…</p>} />
  </SocialViewerProvider>)));
  const form = container.querySelector("[data-transaction-form]")!;
  assert.doesNotMatch(form.textContent!, /≈/, "no amount, no estimate");
  assert.equal(goOf(container).textContent, "Enter an amount");
  assert.ok([...form.querySelectorAll("[aria-expanded]")].every((each) => each.getAttribute("aria-expanded") === "false"));
  const row = (label: string) => [...form.querySelectorAll("dt")].find((term) => term.textContent === label)?.nextElementSibling?.textContent;
  assert.equal(row("If it closed now"), undefined, "nothing is raised yet");
  assert.match(form.textContent!, /At most, if the target is met/);
  assert.equal(row("If target missed"), "Full refund");
  assert.match(row("Locked") ?? "", /^Until launch, closes in /);
  assert.ok(row("Tokens unlock"), "when the tokens come is said before the press");
  const amount = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(amount, "10.000000001");
    amount.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  const buy = goOf(container);
  assert.equal(buy.textContent, "Buy ALON · 10.000000001 TSUI");
  assert.equal(isOff(buy), false);
  assert.match(form.textContent!, /≈ 90,000/);
  await act(async () => buy.click());
  assert.equal(sent[0]?.quoteAtoms, "10000000001");
});

test("the raise the page reads moves the open form's figures, and the form asks the server for nothing", async (t) => {
  const client = createTestQueryClient();
  let reads = 0;
  const quotes = createCommitQuotes<CommitFacts>({ client, read: async () => { reads++; return factsOf(); } });
  const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("unexpected swap quote"), signedIn: true, signIn() {}, deposit() {}, send: async () => assert.fail("preview only") };
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); quotes.dispose(); client.clear(); container.remove(); });
  const render = (active: boolean) => act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}>
    <InlineCommit kit={kit} presaleId={ALON_ID} purchase={{ active, initialPayCoin: TSUI.coinType }} fallback={<p>Loading presale terms…</p>} />
  </SocialViewerProvider>)));
  const raise = async (raised_atoms: string) => {
    client.setQueryData(queryKeys.presales.detail(ALON_ID), { ...ALON_READ, raise: {}, backers: {}, presale: { ...ALON_READ.presale, raised_atoms } });
    await settle();
  };
  const filled = () => [...container.querySelectorAll("dt")].find((term) => term.textContent === "If it closed now")?.nextElementSibling?.textContent;
  await render(true);
  await typeAmount(container, "10");
  assert.equal(filled(), undefined, "short of its target, no part of it is filled");
  assert.match(container.textContent!, /At most, if the target is met.*If target missedFull refund/);
  assert.match(container.textContent!, /≈ 90,000/);
  await raise("200000000000000");
  assert.equal(filled(), "24% filled, rest refunded", "four times the target is raised, and the typed amount on top: 24.99%, cut");
  assert.match(container.textContent!, /≈ 22,\d{3}/);
  await raise("100000000000000");
  assert.equal(filled(), "24% filled, rest refunded", "an older read never takes the raise back");
  await render(false);
  await raise("500000000000000");
  assert.equal(filled(), "24% filled, rest refunded", "a window on its way out keeps its figures");
  assert.equal(reads, 1);
  assert.equal(client.getQueryState(queryKeys.presales.detail(ALON_ID))?.fetchStatus, "idle");
});

test("reading an allowlist again keeps the amount, and no press buys before it has answered", async (t) => {
  const client = createTestQueryClient();
  const unread: CommitFacts = { ...factsOf(), blockers: ["allowlist_unavailable"] };
  const answers = [Promise.resolve(unread)];
  const next = () => { const answer = Promise.withResolvers<CommitFacts>(); answers.push(answer.promise); return answer; };
  let reads = 0;
  const quotes = createCommitQuotes<CommitFacts>({ client, read: () => answers[reads++] ?? assert.fail("one read per press") });
  let sends = 0;
  const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("unexpected swap quote"), signedIn: true, signIn() {}, deposit() {}, send: async () => { sends++; return { status: "sent", digest: "mock" }; } };
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); quotes.dispose(); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}>
    <InlineCommit kit={kit} presaleId={ALON_ID} purchase={{ initialPayCoin: TSUI.coinType }} fallback={<p>Loading presale terms…</p>} />
  </SocialViewerProvider>)));
  await typeAmount(container, "10");
  const press = () => act(async () => goOf(container).click());
  const typed = () => container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value;
  for (const end of ["fails", "answers"] as const) {
    assert.match(goOf(container).textContent!, /Allowlist didn’t load. Try again/);
    const answer = next();
    await press();
    assert.equal(goOf(container).nextElementSibling?.textContent, "Checking the allowlist");
    assert.ok(isOff(goOf(container)));
    await press();
    assert.deepEqual([reads, typed()], [answers.length, "10"], "one read, and the amount stays");
    await act(async () => { if (end === "fails") answer.reject(new TypeError("Failed to fetch")); else answer.resolve(factsOf()); });
    await settle();
    assert.equal(typed(), "10", `the amount stays when the read ${end}`);
  }
  assert.equal(goOf(container).textContent, "Buy ALON · 10 TSUI");
  assert.equal(sends, 0, "reading again never sends");
  await press();
  assert.equal(sends, 1);
});

test("a confirmed purchase closes only the window that sent it, while it is still on screen", async (t) => {
  const client = createTestQueryClient();
  const quotes = createCommitQuotes<CommitFacts>({ client, read: async () => factsOf() });
  let confirm: NonNullable<Parameters<CommitKit["send"]>[2]>["onConfirmed"];
  let received = 0;
  const pending = Promise.withResolvers<Awaited<ReturnType<CommitKit["send"]>>>();
  const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("unexpected swap quote"), signedIn: true, signIn() {}, deposit() {}, send: (_facts, _input, options) => { confirm = options?.onConfirmed; return pending.promise; } };
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); quotes.dispose(); client.clear(); });
  const render = (active: boolean) => withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}>
    <InlineCommit purchase={{ active, onConfirmed: () => { received++; }, initialPayCoin: TSUI.coinType }} kit={kit} presaleId={ALON_ID}
      fallback={<p>Loading</p>} />
  </SocialViewerProvider>);
  await act(async () => root.render(render(true)));
  await typeAmount(container, "10");
  await act(async () => goOf(container).click());
  assert.ok(confirm);
  await act(async () => { confirm!(); });
  assert.equal(received, 1);
  await act(async () => root.render(render(false)));
  confirm();
  assert.equal(received, 1, "closing the sheet during signing leaves confirmation to the host toast");
  await act(async () => root.render(<p>Another purchase</p>));
  confirm();
  assert.equal(received, 1, "an unmounted form cannot overwrite its replacement");
  await act(async () => { pending.resolve({ status: "sent", digest: "mock" }); });
});

test("a loaded wallet can choose other payment coins without a wallet listing", async (t) => {
  const client = createTestQueryClient();
  const quotes = createCommitQuotes<CommitFacts>({ client, read: async () => ({ ...factsOf(), wallet: {
    address: `0x${"aa".repeat(32)}`, signer: "privy", fee: "sponsored", coins: null, as_of_ms: ALON_NOW,
  } }) });
  const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("unexpected swap quote"), signedIn: true, signIn: () => undefined, deposit: () => undefined, send: async () => assert.fail("preview only") };
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); quotes.dispose(); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}>
    <InlineCommit kit={kit} presaleId={ALON_ID} purchase={{}} fallback={<p>Loading presale terms…</p>} />
  </SocialViewerProvider>)));
  assert.equal(container.querySelector("select"), null);
  assert.ok(container.querySelector('button[aria-label^="Pay with"]'));
  assert.doesNotMatch(container.textContent!, /Coins unavailable/);
  assert.doesNotMatch(container.textContent!, /check a swap route|Pay directly/);
});

test("the buy box closes within a second of the sale's end, with no clock from the page around it", async (t) => {
  let now = ALON_NOW;
  t.mock.method(Date, "now", () => now);
  t.mock.timers.enable({ apis: ["setInterval"] });
  const client = createTestQueryClient();
  const ending = { ...ALON_READ, presale: { ...ALON_READ.presale, end_ms: ALON_NOW + 1_500 } };
  const quotes = createCommitQuotes<CommitFacts>({ client, read: async () => factsOf(ending) });
  const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("unexpected swap"), signedIn: false, signIn() {}, deposit() {}, send: async () => assert.fail("preview only") };
  const container = dom.document.createElement("div"); container.setAttribute("data-blast-ui", ""); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); quotes.dispose(); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client, <InlineCommit kit={kit} presaleId={ALON_ID} purchase={{}} fallback={<p>Loading presale terms…</p>} />)));
  await settle();
  const pass = (ms: number) => act(async () => { now += ms; t.mock.timers.tick(ms); });
  await pass(1_000);
  assert.ok(container.querySelector('input[inputmode="decimal"]'), "still open half a second before the end");
  await pass(1_000);
  assert.ok(!container.querySelector('input[inputmode="decimal"]'), "closed half a second after the end");
  assert.match(container.textContent!, /This presale has ended\./);
});

test("the buy box of a list sale opens to everyone by itself, and says so where it said who may buy", async (t) => {
  let now = ALON_NOW;
  t.mock.method(Date, "now", () => now);
  t.mock.timers.enable({ apis: ["setInterval"] });
  const client = createTestQueryClient();
  const list: typeof ALON_READ = {
    ...ALON_READ,
    presale: { ...ALON_READ.presale, allowlisted: true, min_commitment_atoms: null, min_commitment_usd: null, wallet_cap_atoms: null, wallet_cap_usd: null },
    terms: { ...ALON_READ.terms!, public_buy: { from_ms: ALON_NOW + 1_500, min_atoms: "2000000000", hard_cap_from_ms: null } },
  };
  const sale = commitSaleOf(list, { suiUsd: null }, ALON_NOW);
  const facts: CommitFacts = { ...factsOf(list), sale, viewer: { ...commitViewerOf({ sale, wallet: null, entry: null, allowlist: { on: false, cap: null } }), quoteBalance: 50 } };
  const quotes = createCommitQuotes<CommitFacts>({ client, read: async () => facts });
  const kit: CommitKit = { quotes, quotePayment: async () => assert.fail("unexpected swap"), signedIn: true, signIn() {}, deposit() {}, send: async () => assert.fail("preview only") };
  const container = dom.document.createElement("div"); container.setAttribute("data-blast-ui", ""); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); quotes.dispose(); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}>
    <InlineCommit kit={kit} presaleId={ALON_ID} purchase={{ initialPayCoin: TSUI.coinType }} fallback={<p>Loading presale terms…</p>} />
  </SocialViewerProvider>)));
  await settle();
  const row = (label: string) => [...container.querySelectorAll("dt")].find((term) => term.textContent === label)?.nextElementSibling?.textContent;
  const pass = (ms: number) => act(async () => { now += ms; t.mock.timers.tick(ms); });
  await pass(1_000);
  assert.equal(row("Who can join"), "Allowlist only");
  assert.equal(isOff(goOf(container)), true);
  const rows = container.querySelectorAll("dt").length;
  await pass(1_000);
  assert.equal(row("Who can join"), "Anyone");
  assert.equal(container.querySelectorAll("dt").length, rows, "the button under the pointer stays where it is");
  await typeAmount(container, "2");
  assert.equal(goOf(container).textContent, "Buy ALON · 2 TSUI");
  assert.equal(isOff(goOf(container)), false);
});
