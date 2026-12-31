import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { bcs } from "@mysten/sui/bcs";
import { TransactionError, type ClientWithCoreApi } from "@mysten/sui/client";
import { RpcError } from "@mysten/sui/grpc";
import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";
import { defineBlastDeployment, getBlastDeployment, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { LaunchpadTransactions } from "@interest-protocol/blast-sdk/launchpad";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";

import { fixturePrivySigner, fixtureWalletSigner, NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID, TRADE_MEME_TYPE } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import type { TradeSettlement } from "#web/components/social/trade/trade-kit.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
// After the test browser is there: a stop signal made before it is not one of its own.
const { createCurveTradeControllers, followPendingTrade, leaveTrades } = await import("./curve-trade-provider-model");
const { switchAccountSession } = await import("#web/components/social/account-selection.ts");
const { dropOpenTrade, keepOpenTrade, leaveOpenTrade, leftOpen, lookForOpenTrades, unattended } = await import("./open-trade");
const { useOpenTrade, useTradeQuestions } = await import("./use-open-trade");
const { readOpenTrade } = await import("#web/components/social/trade/sent-trade-check.ts");
const { readTradeSettlement } = await import("#web/components/social/trade/trade-settlement.ts");
type LastTrade = import("./use-open-trade").LastTrade;

const signer = fixtureWalletSigner();
const place = { coin: TRADE_LAUNCH_ID, address: signer.address };

/** A 10 SUI buy whose answer got lost, by the controllers a form holds. */
async function lostBuy(t: TestContext) {
  window.localStorage.clear();
  const fixture = createTradeFixtureChain({ execution: "unknown" });
  fixture.state.confirmation = "pending";
  const controllers = createCurveTradeControllers({
    chain: { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" },
    signers: { kinds: ["wallet"], current: () => signer, connect: async () => signer },
    launchId: TRADE_LAUNCH_ID,
    commitOutcome: () => {},
  });
  controllers.buy.edit({ ...controllers.buy.getState().input, amount: "10" });
  controllers.buy.submit({ confirmInWallet: true });
  await waitFor(() => controllers.buy.getState().phase === "ambiguous", "the lost answer");
  t.after(() => window.localStorage.clear());
  return { fixture, controllers };
}

/** The page is loaded again a minute after the press: no form is on the trade. */
function reload(controllers: Awaited<ReturnType<typeof lostBuy>>["controllers"]) {
  leaveTrades(controllers);
  const [key] = Object.keys(window.localStorage);
  const [kept] = JSON.parse(window.localStorage.getItem(key!)!);
  window.localStorage.setItem(key!, JSON.stringify([{ ...kept, atMs: kept.atMs - 60_000 }]));
}

type Ask = (digest: string) => Promise<TradeSettlement>;

const sui = ({ client }: Awaited<ReturnType<typeof lostBuy>>["fixture"]): Ask => (digest) => readTradeSettlement(client, digest);

const lookOn = (ask: Ask, ends: string[]) => lookForOpenTrades(place, ({ digest }) => ask(digest), () => true, ({ side }, end) => void ends.push(`${side} ${end}`));

async function form(t: TestContext, ask: Ask, ends: string[] = []) {
  let last: LastTrade | null = null;
  function Form() {
    last = useOpenTrade({ coin: place.coin, wallet: place, here: true, look: () => lookOn(ask, ends), onOver() {} });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const close = () => act(async () => root.unmount());
  t.after(close);
  await act(async () => root.render(<Form />));
  return { ends, last: () => last, close };
}

test("after a reload the form knows of the lost buy: it warns, and says so once when the buy lands after all", async (t) => {
  const { fixture, controllers } = await lostBuy(t);
  const before = await form(t, sui(fixture));
  assert.deepEqual(before.last(), { side: "buy", now: "checking" }, "the coin's other forms wait with its own");
  await before.close();
  reload(controllers);
  const page = await form(t, sui(fixture));
  await waitFor(() => page.last()?.now === "unsure", "the warning", 750);
  assert.equal(page.last()?.side, "buy");
  fixture.state.confirmation = "checkpointed";
  await waitFor(() => page.last() === null, "the landed buy", 5_000);
  assert.deepEqual(page.ends, ["buy confirmed"]);
  assert.deepEqual(leftOpen(place), [], "and nothing is left to look for");
});

test("a lost curve buy that the wallet paid for is over once another transaction used up its coins, and not before", async (t) => {
  const { controllers } = await lostBuy(t);
  reload(controllers);
  const [kept] = leftOpen(place);
  assert.equal(kept!.lastEpoch, null, "it has no last epoch, so no time ends it");
  const [coin] = kept!.objects!;
  const other = "7Q8jV9wYb3kUuKZ1gkqV7mB5dXo2f4tT6hRrE9sPpNcA";
  let version = coin!.version;
  const core = {
    getObject: async () => ({ object: { version, previousTransaction: other } }),
    getTransaction: async ({ digest }: { digest: string }) => digest === kept!.digest ? notFound(digest)
      : { Transaction: { digest: other, checkpoint: "9", effects: { status: { success: true }, transactionDigest: other, changedObjects: [{ objectId: coin!.id, inputVersion: coin!.version }] } } },
  };
  const read = () => readOpenTrade({ core } as unknown as ClientWithCoreApi, kept!);
  await assert.rejects(read(), { reason: "notFound" });
  version = "99999";
  assert.equal(await read(), "failed");
});

/** Lets the time pass, second by second. */
const waiter = (t: TestContext) => async (ms: number) => {
  for (let passed = 0; passed < ms; passed += 1_000) {
    t.mock.timers.tick(1_000);
    await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
  }
};

for (const back of [false, true]) {
  test(`a buy that lands long after its page was left is told once${back ? ", with a form of the coin open again" : ""}`, async (t) => {
    const { fixture, controllers } = await lostBuy(t);
    const state = controllers.buy.getState();
    if (state.phase !== "ambiguous") return assert.fail(state.phase);
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
    const wait = waiter(t);
    const ends: string[] = [];
    followPendingTrade(fixture.client, controllers.buy, { digest: state.digest, place }, () => true, () => lookOn(sui(fixture), ends));
    leaveTrades(controllers);
    await wait(40_000);
    const page = back ? await form(t, sui(fixture), ends) : null;
    if (page) assert.equal(page.last()?.now, "unsure", "the form does not wait another half minute");
    fixture.state.confirmation = "checkpointed";
    await wait(60_000);
    assert.deepEqual(ends, ["buy confirmed"]);
    assert.equal(page?.last() ?? null, null);
    assert.deepEqual(leftOpen(place), []);
  });
}

test("a form waits half a minute for a lost buy, then is free with the amount in place and leaves the buy open", async (t) => {
  const { fixture, controllers } = await lostBuy(t);
  const state = controllers.buy.getState();
  if (state.phase !== "ambiguous") return assert.fail(state.phase);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  followPendingTrade(fixture.client, controllers.buy, { digest: state.digest, place }, () => true, () => {});
  const wait = waiter(t);
  await wait(29_000);
  assert.equal(controllers.buy.getState().phase, "ambiguous");
  assert.deepEqual(unattended(place), [], "its own form is on it");
  await wait(2_000);
  assert.deepEqual([controllers.buy.getState().phase, controllers.buy.getState().input.amount], ["editing", "10"]);
  assert.deepEqual(leftOpen(place).map(({ digest }) => digest), [state.digest]);
});

test("a buy that settles in its own form is not kept", async (t) => {
  const { fixture, controllers } = await lostBuy(t);
  assert.equal(Object.keys(window.localStorage).length, 1);
  fixture.state.confirmation = "checkpointed";
  controllers.buy.recheck();
  await waitFor(() => controllers.buy.getState().phase === "succeeded", "the landed buy");
  assert.equal(Object.keys(window.localStorage).length, 0);
});

test("a sponsor that refuses the signed trade, and an account that changes after the signature, leave nothing open", async (t) => {
  t.after(() => window.localStorage.clear());
  window.localStorage.clear();
  const fixture = createTradeFixtureChain({ quoteType: CREATE_TEST_SUI_QUOTE_TYPE });
  const chain = { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" } as const;
  let onSigned = () => {};
  let kept = 0;
  const buy = async (who: typeof signer) => {
    const controllers = createCurveTradeControllers({
      chain,
      signers: { kinds: [who.kind], current: () => who, connect: async () => who },
      launchId: TRADE_LAUNCH_ID,
      commitOutcome: () => {
        kept = Object.keys(window.localStorage).length;
        onSigned();
      },
    });
    controllers.buy.edit({ ...controllers.buy.getState().input, amount: "5" });
    controllers.buy.submit({ confirmInWallet: true });
    const state = await waitFor(() => {
      const now = controllers.buy.getState();
      assert.match(now.phase, /^(failed|blocked)$/);
      return now;
    }, "the refusal", 5_000);
    return "message" in state ? state.message : JSON.stringify(state);
  };
  const privy = { ...fixturePrivySigner(), accessToken: async () => "fixture-access-token" };
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/execute")) return Response.json({ error: { code: "reservation_expired" } }, { status: 409 });
    return Response.json(await sponsoredBuy(fixture.client, privy.address, JSON.parse(String(init?.body))));
  });
  assert.match(await buy(privy), /Blast could not sponsor this trade/);
  assert.deepEqual([kept, Object.keys(window.localStorage)], [1, []]);
  kept = 0;
  onSigned = () => assert.equal(switchAccountSession("wallet", () => {}), true);
  assert.match(await buy(privy), /Your account changed/);
  assert.deepEqual([kept, Object.keys(window.localStorage).filter((key) => key.startsWith("blast:open-trade"))], [1, []]);
});

/** What Blast's sponsor answers: the buy as asked, with its own gas. */
async function sponsoredBuy(client: Awaited<ReturnType<typeof lostBuy>>["fixture"]["client"], sender: string, asked: Readonly<{ amount: string; min_out: string }>) {
  const tx = new LaunchpadTransactions(launchpadDeployment(defineBlastDeployment(NON_PRODUCTION_MANIFEST))).buy({
    launch: { objectId: TRADE_LAUNCH_ID, initialSharedVersion: "12" }, memeType: TRADE_MEME_TYPE, quoteType: CREATE_TEST_SUI_QUOTE_TYPE,
    recipient: sender, quoteAmount: BigInt(asked.amount), minMemeOut: BigInt(asked.min_out), useGasCoin: false,
  });
  tx.setSender(sender);
  const kind = await tx.build({ client, onlyTransactionKind: true });
  const gasData = { owner: normalizeSuiAddress("0x123"), price: 1_000, budget: 50_000_000, payment: [] };
  const bytes = bcs.TransactionData.serialize({ V1: { kind: bcs.TransactionKind.parse(kind), sender, gasData, expiration: { None: true } } }).toBytes();
  return { reservation_id: "00000000-0000-4000-8000-000000000001", transaction_bytes: toBase64(bytes), transaction_kind_bytes: toBase64(kind), expires_at_ms: Date.now() + 60_000 };
}

/** Trades that were signed before this page, each some minutes ago. */
function open(t: TestContext, ...trades: readonly Readonly<{ digest: string; side: "buy" | "sell"; minutes: number; tapped?: boolean }>[]) {
  window.localStorage.clear();
  t.after(() => window.localStorage.clear());
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  for (const { digest, side, minutes, tapped } of trades) {
    keepOpenTrade(place, { digest, side, tapped, sponsored: true }, Date.now() - minutes * 60_000);
    leaveOpenTrade(digest);
  }
  return waiter(t);
}

/** Asks a Sui that answers each look with `answer`, through the app's own read. */
const askSui = (answer: (digest: string) => object): Ask => (digest) =>
  readTradeSettlement({ core: { getTransaction: async () => answer(digest) } } as unknown as ClientWithCoreApi, digest);
/** How the Sui client says that no such transaction exists, with what the node says of itself. */
const notFound = (digest: string, meta: Record<string, string> = {}): never => { throw new TransactionError("notFound", digest, { cause: new RpcError("not found", "NOT_FOUND", meta) }); };

test("a trade past its time stays open while Sui does not answer or still settles it, and closes without a word once Sui does not know it", async (t) => {
  const wait = open(t, { digest: "past", side: "buy", minutes: 20 });
  let answer: (digest: string) => object = () => { throw new Error("no answer"); };
  const page = await form(t, askSui((digest) => answer(digest)));
  await wait(60_000);
  assert.equal(page.last()?.now, "unsure");
  answer = (digest) => ({ Transaction: { digest, checkpoint: null, effects: { transactionDigest: digest, status: { success: true } } } });
  await wait(120_000);
  assert.equal(page.last()?.now, "unsure", "executed, and not in a checkpoint yet");
  assert.equal(leftOpen(place).length, 1);
  answer = (digest) => notFound(digest);
  await wait(240_000);
  assert.equal(page.last()?.now, "unsure", "no time that goes by here ends it");
  // It was kept without its last epoch, so the node's own time has to be past any that Blast's gas could give it.
  answer = (digest) => notFound(digest, { "x-sui-chain-id": getBlastDeployment("mainnet").chainIdentifier, "x-sui-timestamp-ms": String(Date.now() + 4 * 24 * 60 * 60_000) });
  await wait(600_000);
  assert.equal(page.last()?.now, "unsure", "nor does a node days ahead of this device");
  await wait(4 * 24 * 60 * 60_000);
  assert.equal(page.last(), null);
  assert.deepEqual([leftOpen(place), page.ends], [[], []]);
});

test("a trade Sui does not know stays open for as long as it can still go through", async (t) => {
  const wait = open(t, { digest: "young", side: "buy", minutes: 5 });
  const page = await form(t, askSui(notFound));
  await wait(120_000);
  assert.equal(page.last()?.now, "unsure");
  assert.equal(leftOpen(place).length, 1);
});

test("a later trade of the coin does not hide an open one: each is told, and the one still looked for holds the button", async (t) => {
  const wait = open(t, { digest: "older", side: "buy", minutes: 5 }, { digest: "newer", side: "sell", minutes: 0 });
  const landed = new Set<string>();
  const page = await form(t, async (digest) => landed.has(digest) ? "confirmed" : "pending");
  await wait(1_000);
  assert.deepEqual(page.last(), { side: "sell", now: "checking" });
  await wait(35_000);
  assert.deepEqual(page.last(), { side: "buy", now: "unsure", digests: ["older", "newer"], both: true }, "the oldest one");
  keepOpenTrade(place, { digest: "newest", side: "sell", sponsored: true });
  assert.equal(dropOpenTrade(place, "newest"), true);
  assert.equal(leftOpen(place).length, 2);
  landed.add("older");
  await wait(60_000);
  assert.deepEqual([page.ends, page.last()], [["buy confirmed"], { side: "sell", now: "unsure", digests: ["newer"] }]);
  landed.add("newer");
  await wait(120_000);
  assert.deepEqual([page.ends, page.last()], [["buy confirmed", "sell confirmed"], null]);
});

test("a one-tap trade is told by its own coin only, and a clock that was set back holds the button no longer than half a minute", async (t) => {
  const wait = open(t, { digest: "tap", side: "buy", minutes: -10, tapped: true });
  let end: TradeSettlement = "pending";
  const page = await form(t, async () => end);
  await wait(32_000);
  assert.equal(page.last()?.now, "unsure");
  end = "confirmed";
  await wait(60_000);
  assert.deepEqual([page.ends, page.last(), leftOpen(place)], [[], null, []]);
});

/** The curve's buys, through the controllers a form holds: every way one can end, and whether its record stays (the table of `trade-ends.test.ts`). */
const CURVE_ENDS = [
  ["Sui confirms it", "goes", "succeeded", {}],
  ["Sui says that it failed", "goes", "failed", { execution: "abort" }],
  ["no checkpoint holds it", "stays", "editing", { confirmation: "pending" }],
  ["the connection is lost and Sui does not show it", "stays", "editing", { execution: "unknown", confirmation: "pending" }],
  ["the request to send it never answers", "stays", "editing", { never: "send" }],
  ["the wallet never answers", "never made", "failed", { never: "sign" }],
  ["its price is never read", "never made", "blocked", { never: "prepare" }],
] as const;

for (const [what, record, phase, how] of CURVE_ENDS) test(`a curve buy, ${what}: the record ${record}`, async (t) => {
  window.localStorage.clear();
  t.after(() => window.localStorage.clear());
  const { never, ...chain } = how as Readonly<{ never?: string; execution?: "abort"; confirmation?: "pending" }>;
  const fixture = createTradeFixtureChain(chain);
  const stuck = () => new Promise<never>(() => {});
  if (never === "send") t.mock.method(fixture.client.core, "executeTransaction", stuck);
  if (never === "prepare") t.mock.method(fixture.client.core, "simulateTransaction", stuck);
  const wallet = never === "sign" ? { ...signer, signTransaction: stuck } : signer;
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  let sentAt = 0;
  let freeAt = 0;
  const controllers = createCurveTradeControllers({
    chain: { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" },
    signers: { kinds: ["wallet"], current: () => wallet, connect: async () => wallet },
    launchId: TRADE_LAUNCH_ID,
    commitOutcome: () => { sentAt = Date.now(); },
    captureReceipt: (_side, _signer, controller) => ({ digest, status }) => {
      if (status === "pending") followPendingTrade(fixture.client, controller, { digest, place }, () => true, () => {});
    },
  });
  controllers.buy.subscribe(() => { if (["editing", "failed", "blocked", "succeeded"].includes(controllers.buy.getState().phase)) freeAt ||= Date.now(); });
  controllers.buy.edit({ ...controllers.buy.getState().input, amount: "10" });
  freeAt = 0;
  const pressedAt = Date.now();
  controllers.buy.submit({ confirmInWallet: true });
  for (let passed = 0; freeAt === 0 && passed < 130; passed += 1) await waiter(t)(1_000);
  assert.equal(controllers.buy.getState().phase, phase);
  assert.equal(leftOpen(place).length, record === "stays" ? 1 : 0);
  assert.equal(sentAt === 0, record === "never made");
  assert.ok(freeAt - (sentAt || pressedAt) <= (sentAt ? 34_000 : 121_000), `free after ${freeAt - (sentAt || pressedAt)} ms`);
});

test("a curve buy whose page is left while it is sent holds the coin's next form at once", async (t) => {
  window.localStorage.clear();
  t.after(() => window.localStorage.clear());
  const fixture = createTradeFixtureChain();
  t.mock.method(fixture.client.core, "executeTransaction", () => new Promise<never>(() => {}));
  const controllers = createCurveTradeControllers({
    chain: { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" },
    signers: { kinds: ["wallet"], current: () => signer, connect: async () => signer }, launchId: TRADE_LAUNCH_ID, commitOutcome: () => {},
  });
  controllers.buy.edit({ ...controllers.buy.getState().input, amount: "10" });
  controllers.buy.submit({ confirmInWallet: true });
  await waitFor(() => window.localStorage.length > 0, "the record");
  const page = await form(t, async () => "pending");
  assert.equal(page.last(), null, "its own form is on it");
  await act(async () => leaveTrades(controllers));
  assert.deepEqual(page.last(), { side: "buy", now: "checking" });
});

type Questions = Parameters<typeof useTradeQuestions>[0];
const UNSURE = { side: "buy", now: "unsure", digests: ["one"] } as const;

/** A form's questions, over a buy that can be changed one part at a time. */
async function questions(t: TestContext, first: Partial<Questions> = {}) {
  let trade: Questions = { last: null, side: "buy", terms: ["wallet-1", "market", "SUI", "TOAD", "10", "100"], fee: undefined, forgetFee: () => { forgotten += 1; }, ...first };
  let forgotten = 0;
  /** The open trades each press was asked about. */
  const besides: (readonly string[] | undefined)[] = [];
  let form!: ReturnType<typeof useTradeQuestions>;
  function Form() {
    form = useTradeQuestions(trade);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  t.after(() => act(async () => root.unmount()));
  const change = (next: Partial<Questions>) => act(async () => { trade = { ...trade, ...next }; root.render(<Form />); });
  await change({});
  const press = async (minimumOut = 100n) => {
    let agreed!: ReturnType<typeof form.press>;
    await act(async () => { agreed = form.press(minimumOut); });
    besides.push(agreed?.beside);
    return agreed && { minimumOut: agreed.minimumOut, maxFeeMist: agreed.maxFeeMist };
  };
  return { change, press, besides, question: () => form.question, forgotten: () => forgotten };
}

/** Everything that makes it another trade, one at a time. */
const CHANGES: readonly (readonly [string, Partial<Questions>])[] = [
  ["wallet", { terms: ["wallet-2", "market", "SUI", "TOAD", "10", "100"] }],
  ["order type", { terms: ["wallet-1", "limit", "SUI", "TOAD", "10", "100"] }],
  ["coin that pays", { terms: ["wallet-1", "market", "USDC", "TOAD", "10", "100"] }],
  ["coin that is bought", { terms: ["wallet-1", "market", "SUI", "FROG", "10", "100"] }],
  ["amount", { terms: ["wallet-1", "market", "SUI", "TOAD", "11", "100"] }],
  ["slippage", { terms: ["wallet-1", "market", "SUI", "TOAD", "10", "500"] }],
  ["side", { side: "sell", last: { ...UNSURE, both: true } }],
  ["list of open trades", { last: { ...UNSURE, digests: ["one", "two"] } }],
];

for (const [name, change] of CHANGES) {
  test(`another ${name} drops a yes, and coming back to the first does not bring it back`, async (t) => {
    const first = { side: "buy", last: UNSURE, terms: ["wallet-1", "market", "SUI", "TOAD", "10", "100"] } as const;
    const twice = await questions(t, first);
    assert.equal(await twice.press(), null, "the first press only asks");
    assert.equal(twice.question(), "You may buy twice. Confirm buy");
    await twice.change(change);
    assert.equal(twice.question(), null);
    await twice.change(first);
    assert.equal(twice.question(), null);
    assert.equal(await twice.press(), null, "it is asked about anew");

    const fee = await questions(t, { ...first, last: null });
    assert.deepEqual(await fee.press(), { minimumOut: 100n, maxFeeMist: undefined });
    await fee.change({ fee: 5n });
    assert.equal(fee.forgotten(), 0);
    await fee.change(change);
    assert.equal(fee.forgotten(), 1, "the form takes the fee question back");
    await fee.change({ ...first, last: null });
    assert.deepEqual(await fee.press(), { minimumOut: 100n, maxFeeMist: undefined }, "no yes is left for the fee");
  });
}

test("a yes covers the fee on screen and never brings less than what it was asked at, while a shown change starts from its own price", async (t) => {
  const form = await questions(t);
  await form.press(100n);
  await form.change({ fee: 5n });
  assert.deepEqual(await form.press(90n), { minimumOut: 100n, maxFeeMist: 5n }, "the price fell while it was asked");
  await form.change({ fee: 8n });
  assert.deepEqual(await form.press(120n), { minimumOut: 120n, maxFeeMist: 8n }, "a higher fee is a new question, and its own yes");
  await form.change({ fee: undefined, last: UNSURE });
  assert.equal(await form.press(120n), null);
  assert.deepEqual(await form.press(80n), { minimumOut: 120n, maxFeeMist: undefined });
  await form.change({ changed: true });
  assert.equal(form.question(), "You may buy twice. Confirm buy");
  assert.deepEqual(await form.press(80n), { minimumOut: 80n, maxFeeMist: undefined }, "nobody is locked out by a price that moved");
});

test("with the last buy unsure and a network fee to agree to, three presses buy: one answers both questions", async (t) => {
  const form = await questions(t, { last: UNSURE });
  assert.equal(await form.press(), null);
  assert.deepEqual(await form.press(), { minimumOut: 100n, maxFeeMist: undefined });
  assert.equal(form.question(), null);
  await form.change({ fee: 5n });
  assert.equal(form.question(), "You may buy twice. Confirm buy");
  assert.deepEqual(await form.press(), { minimumOut: 100n, maxFeeMist: 5n });
  assert.deepEqual(form.besides, [undefined, ["one"], ["one"]], "the yes names the trades it was asked about");
});
