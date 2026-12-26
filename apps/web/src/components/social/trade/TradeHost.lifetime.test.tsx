import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";

import { bcs } from "@mysten/sui/bcs";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { normalizeStructTag, normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { fixtureTradeQuote, fixtureWallet, fixtureCoinType, FIXTURE_USDC } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import type { SocialTradeQuote } from "@blast/core/web/contracts/trades.ts";
import type { TradeKit } from "./trade-kit";

// The wallet itself is faked: it signs when the test says so.
const wallet = { sign: async (bytes: Uint8Array) => ({ bytes: toBase64(bytes), signature: "c2lnbmF0dXJl" }) };
Object.assign(globalThis, { tradeHostWallet: wallet });
registerHooks({ resolve(specifier, context, next) {
  const answer = next(specifier, context);
  if (!answer.url.endsWith("/commit/commit-signers.ts") || context.parentURL?.startsWith("data:")) return answer;
  return { ...answer, shortCircuit: true, format: "module", url: `data:text/javascript,${encodeURIComponent(`export * from ${JSON.stringify(answer.url)}; export const walletCommitSigner = (address) => ({ fee: "wallet", address, signTransaction: (bytes) => globalThis.tradeHostWallet.sign(bytes) });`)}` };
} });

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { SocialViewerProvider } = await import("../SignInGate");
const { setAccountSwitchVerifying } = await import("../account-selection.ts");
const { installTransactionDelay } = await import("../transaction-delay.ts");
const { useTradeHost } = await import("./TradeHost");
const { walletIdentityQuery, walletIdentityScope } = await import("../queries");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { GrpcCoreClient } = await import("@mysten/sui/grpc");
const router = { bfcacheId: "test", push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {}, hmrRefresh() {} };

test("the shell shares an already submitted quote across panel remounts and publishes its outcome once", async (t) => {
  const quote = fixtureTradeQuote({ side: "buy", in_coin: FIXTURE_USDC, out_coin: fixtureCoinType("KSTL"), amount_in: "100000000" }, { signedIn: true, nowMs: Date.now(), wallet: fixtureWallet("wallet") });
  const pending = Promise.withResolvers<Response>();
  let creates = 0;
  let refuse = false;
  let moved = 0;
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) === "/api/social/me/wallet?identity=1") return Response.json({ ...fixtureWallet("wallet"), coins: null });
    if (String(url) === "/api/social/trades" && init?.method === "POST") { creates++; return refuse ? Response.json({ error: { code: "price_moved" } }, { status: 400 }) : (await pending.promise).clone(); }
    return Response.json({});
  });
  const client = createTestQueryClient();
  let kit: TradeKit;
  function Host({ panel }: { panel: boolean }) {
    kit = useTradeHost({ balances: { version: 0, changed() { moved++; } } }).tradeKit;
    return panel ? <p>Mounted originating panel</p> : null;
  }
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  const render = (panel: boolean) => root.render(withQueryClient(client, <AppRouterContext value={router}><SocialViewerProvider signedIn callsign="kai"><Host panel={panel} /></SocialViewerProvider></AppRouterContext>));
  t.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  await act(async () => render(true));
  const input = { quote, coins: { in: { symbol: "USDC", decimals: 6 }, out: { symbol: "KSTL", decimals: 9 } } };
  setAccountSwitchVerifying(true);
  try {
    assert.equal((await kit!.send(input)).status, "refused");
    assert.equal(creates, 0, "the pending address cannot submit an order");
  } finally {
    setAccountSwitchVerifying(false);
  }
  let first: ReturnType<TradeKit["send"]>;
  let second: ReturnType<TradeKit["send"]>;
  await act(async () => { first = kit!.send(input); await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => render(false));
  await act(async () => render(true));
  await act(async () => { second = kit!.send(input); await new Promise((r) => setTimeout(r, 0)); });
  const observedCreates = creates;
  // A submitted order may settle while the next selection is still verifying.
  setAccountSwitchVerifying(true);
  t.after(() => setAccountSwitchVerifying(false));
  pending.resolve(Response.json({ trade_id: "00000000-0000-4000-8000-000000000015", status: "confirmed", side: quote.side, in_coin: quote.in_coin, out_coin: quote.out_coin, amount_in: quote.amount_in, amount_out: quote.amount_out, min_out: quote.min_out, amount_out_filled: quote.amount_out, route_label: quote.route_label, network_fee: quote.network_fee && { payer: quote.network_fee.payer, label: quote.network_fee.label }, reservation_id: null, transaction_bytes: null, digest: null, expires_at_ms: null, failure_code: null, created_at_ms: Date.now(), settled_at_ms: Date.now() }));
  await act(async () => { await Promise.allSettled([first!, second!]); });
  setAccountSwitchVerifying(false);
  assert.equal(observedCreates, 1, "reopening cannot start the quote again while its shell owner is running");
  assert.equal(moved, 1, "the shared outcome invalidates balances once");
  await kit!.send(input);
  assert.equal(creates, 1, "a completed quote cannot be re-armed by a fresh panel");
  await kit!.send({ ...input, quote: { ...quote, quote_id: "new-explicit-quote" } });
  assert.equal(creates, 2, "a new explicit transaction with a new quote is independent");
  refuse = true;
  const retry = { ...input, quote: { ...quote, quote_id: "refused-quote" } };
  assert.equal((await kit!.send(retry)).status, "refused");
  assert.equal((await kit!.send(retry)).status, "refused");
  assert.equal(creates, 4, "a true refusal permits a later explicit retry");
});

test("the shell looks for a trade that is still on its way after its panel is done, and leaves the next account's balances alone", async (t) => {
  const quote = fixtureTradeQuote({ side: "buy", in_coin: FIXTURE_USDC, out_coin: fixtureCoinType("KSTL"), amount_in: "100000000" }, { signedIn: true, nowMs: Date.now(), wallet: fixtureWallet("wallet") });
  const digest = "7Q8jV9wYb3kUuKZ1gkqV7mB5dXo2f4tT6hRrE9sPpNcA";
  let looks = 0;
  let moved = 0;
  let settled = false;
  t.mock.method(GrpcCoreClient.prototype, "getTransaction", async () => {
    looks += 1;
    if (!settled) throw new TypeError("Failed to fetch");
    return { $kind: "Transaction", Transaction: { checkpoint: "100", effects: { status: { success: true }, transactionDigest: digest } } } as never;
  });
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    const asked = String(url instanceof Request ? url.url : url);
    if (asked === "/api/social/me/wallet?identity=1") return Response.json({ ...fixtureWallet("wallet"), coins: null });
    if (asked === "/api/social/trades" && init?.method === "POST") return Response.json({ trade_id: "00000000-0000-4000-8000-000000000016", status: "failed", side: quote.side, in_coin: quote.in_coin, out_coin: quote.out_coin, amount_in: quote.amount_in, amount_out: quote.amount_out, min_out: quote.min_out, amount_out_filled: null, route_label: quote.route_label, network_fee: quote.network_fee && { payer: quote.network_fee.payer, label: quote.network_fee.label }, reservation_id: null, transaction_bytes: null, digest, expires_at_ms: null, failure_code: "expired", created_at_ms: Date.now(), settled_at_ms: Date.now() });
    return Response.json({});
  });
  const client = createTestQueryClient();
  let kit: TradeKit;
  function Host() { kit = useTradeHost({ balances: { version: 0, changed() { moved += 1; } } }).tradeKit; return null; }
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  const render = (callsign: string) => act(async () => root.render(withQueryClient(client, <AppRouterContext value={router}><SocialViewerProvider signedIn callsign={callsign}><Host /></SocialViewerProvider></AppRouterContext>)));
  await render("kai");
  const sent = await kit!.send({ quote, trackPending: true, coins: { in: { symbol: "USDC", decimals: 6 }, out: { symbol: "KSTL", decimals: 9 } } });
  assert.equal(sent.status, "pending");
  await waitFor(() => looks > 0, "the shell asks the chain by itself", 6_000);
  assert.equal(moved, 1);
  await render("mia");
  settled = true;
  assert.equal(sent.status === "pending" && await sent.recheck!(), "confirmed");
  assert.equal(moved, 1);
});

/** The server's answer to a Buy: a real transaction of the wallet's, paid by Blast, for it to sign. */
function builtTrade(quote: SocialTradeQuote) {
  const bytes = bcs.TransactionData.serialize({ V1: {
    kind: { ProgrammableTransaction: { inputs: [], commands: [] } }, sender: normalizeSuiAddress(fixtureWallet("wallet").address!),
    gasData: { payment: [], owner: normalizeSuiAddress("0x5b"), price: 750n, budget: 2_000_000n }, expiration: { None: true },
  } }).toBytes();
  return {
    trade_id: "00000000-0000-4000-8000-000000000017", status: "built", side: quote.side, in_coin: quote.in_coin, out_coin: quote.out_coin, amount_in: quote.amount_in, amount_out: quote.amount_out, min_out: quote.min_out,
    amount_out_filled: null, route_label: quote.route_label, network_fee: { payer: "blast", label: "Paid by Blast" }, reservation_id: "00000000-0000-4000-8000-0000000000aa", transaction_bytes: toBase64(bytes),
    digest: TransactionDataBuilder.getDigestFromBytes(bytes), expires_at_ms: Date.now() + 60_000, failure_code: null, created_at_ms: Date.now(), settled_at_ms: null,
  };
}

const OTHER_WALLET = normalizeSuiAddress("0xb0b");

test("a round hears when the account trades with another wallet, and a wallet that drops out for a moment stays the same one", async (t) => {
  const address = fixtureWallet("wallet").address!;
  let active: string | null = address;
  t.mock.method(globalThis, "fetch", async () => Response.json({ ...fixtureWallet("wallet"), address: active, signer: "wallet", coins: null }));
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  let kit: TradeKit;
  function Host() { kit = useTradeHost({ balances: { version: 0, changed() {} } }).tradeKit; return null; }
  const root = createRoot(dom.document.createElement("div"));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  await act(async () => root.render(withQueryClient(client, <AppRouterContext value={router}><SocialViewerProvider signedIn callsign="kai"><Host /></SocialViewerProvider></AppRouterContext>)));
  const round = await kit!.batch();
  assert.ok("stillActive" in round);
  const now = async (wallet: string | null) => {
    active = wallet;
    await act(async () => { await client.fetchQuery({ ...walletIdentityQuery(walletIdentityScope({ callsign: "kai" }), async () => null), staleTime: 0 }); });
    return round.stillActive(address);
  };
  assert.deepEqual([await now(address), await now(null), await now(OTHER_WALLET)], [true, true, false]);
});

for (const [what, during, callsign, address, end, balancesRead] of [
  ["signed after another account came in is not sent", "signing", "mia", fixtureWallet("wallet").address, "wallet_changed", 0],
  ["signed after another wallet of the account came in is not sent", "signing", "kai", OTHER_WALLET, "wallet_changed", 1],
  ["signed while its wallet drops out for a moment is sent", "signing", "kai", null, "traded", 1],
  ["sent before another wallet of the account came in still says it went through", "sending", "kai", OTHER_WALLET, "traded", 1],
] as const) test(`a trade ${what}`, async (t) => {
  let active: string | null = fixtureWallet("wallet").address;
  const quote = fixtureTradeQuote({ side: "buy", in_coin: FIXTURE_USDC, out_coin: fixtureCoinType("KSTL"), amount_in: "100000000" }, { signedIn: true, nowMs: Date.now(), wallet: fixtureWallet("wallet") });
  const built = builtTrade(quote);
  const steps = { signing: Promise.withResolvers<void>(), sending: Promise.withResolvers<void>() };
  const answers = { signing: Promise.withResolvers<void>(), sending: Promise.withResolvers<void>() };
  const reach = async (step: keyof typeof steps) => { steps[step].resolve(); await answers[step].promise; };
  let sent = false;
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => {
    const asked = String(url instanceof Request ? url.url : url);
    if (asked === "/api/social/me/wallet?identity=1") return Response.json({ ...fixtureWallet("wallet"), address: active, signer: "wallet", coins: null });
    if (asked === "/api/social/trades") return Response.json(built, { status: 201 });
    if (asked.endsWith("/execute")) {
      sent = true;
      await reach("sending");
      return Response.json({ digest: built.digest, effects: { status: "success" } });
    }
    if (asked.endsWith("/settle")) return Response.json({ ...built, status: "confirmed", transaction_bytes: null, amount_out_filled: quote.amount_out, settled_at_ms: Date.now() });
    return Response.json({});
  });
  t.mock.method(wallet, "sign", async (tx: Uint8Array) => { await reach("signing"); return { bytes: toBase64(tx), signature: "c2lnbmF0dXJl" }; });
  // The page keeps the wallet it read, as it does on the site.
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  let kit: TradeKit;
  let moved = 0;
  function Host() { kit = useTradeHost({ balances: { version: 0, changed() { moved++; } } }).tradeKit; return null; }
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  const render = (callsign: string) => act(async () => root.render(withQueryClient(client, <AppRouterContext value={router}><SocialViewerProvider signedIn callsign={callsign}><Host /></SocialViewerProvider></AppRouterContext>)));
  await render("kai");
  const sending = kit!.send({ quote, walletAddress: fixtureWallet("wallet").address!, coins: { in: { symbol: "USDC", decimals: 6 }, out: { symbol: "KSTL", decimals: 9 } } });
  if (during === "sending") answers.signing.resolve();
  await steps[during].promise;
  active = address;
  await render(callsign);
  await act(async () => { await client.fetchQuery({ ...walletIdentityQuery(walletIdentityScope({ callsign }), async () => null), staleTime: 0 }); });
  answers.signing.resolve();
  answers.sending.resolve();
  const result = await sending;
  assert.equal(result.status === "refused" ? result.code : result.status, end);
  assert.equal(sent, end === "traded");
  assert.equal(moved, balancesRead);
});

/** A Buy with the countdown on, whose server answers with `answer`. `hold` keeps an answer back until `go`, and `held` says it has begun. */
function countedBuy(t: TestContext, answer: (url: string, quote: SocialTradeQuote, hold: () => Promise<void>) => Promise<Response> | Response) {
  const quote = fixtureTradeQuote({ side: "buy", in_coin: FIXTURE_USDC, out_coin: fixtureCoinType("KSTL"), amount_in: "100000000" }, { signedIn: true, nowMs: Date.now(), wallet: fixtureWallet("wallet") });
  const held = Promise.withResolvers<void>();
  const go = Promise.withResolvers<void>();
  const hold = () => { held.resolve(); return go.promise; };
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => String(url) === "/api/social/me/wallet?identity=1"
    ? Response.json({ ...fixtureWallet("wallet"), signer: "wallet", coins: null })
    : answer(String(url), quote, hold));
  const sign = t.mock.method(wallet, "sign");
  const counted: string[] = [];
  t.after(installTransactionDelay(true, (request) => {
    if (!request) return;
    counted.push(request.action);
    request.proceed();
  }, () => undefined, new AbortController().signal));
  const client = createTestQueryClient();
  let kit: TradeKit;
  function Host() { kit = useTradeHost({ balances: { version: 0, changed() {} } }).tradeKit; return null; }
  const root = createRoot(dom.document.createElement("div"));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  return {
    counted,
    held: held.promise,
    go: go.resolve,
    signed: () => sign.mock.callCount(),
    async send() {
      await act(async () => root.render(withQueryClient(client, <AppRouterContext value={router}><SocialViewerProvider signedIn callsign="kai"><Host /></SocialViewerProvider></AppRouterContext>)));
      return { result: kit.send({ quote, coins: { in: { symbol: "USDC", decimals: 6 }, out: { symbol: "KSTL", decimals: 9 } } }) };
    },
    /** Whether the Buy window behind hears the key. */
    escape: () => dom.document.body.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })),
  };
}

test("Escape between the Buy press and its countdown stops the trade: no countdown, and the wallet is never asked", async (t) => {
  const buy = countedBuy(t, async (url, quote, hold) => {
    if (url !== "/api/social/trades") return Response.json({});
    await hold();
    return Response.json(builtTrade(quote), { status: 201 });
  });
  const { result } = await buy.send();
  await buy.held;
  assert.equal(buy.escape(), false, "the Buy window does not close on it");
  buy.go();
  const end = await result;
  assert.equal(end.status === "refused" && end.code, "rejected");
  assert.deepEqual([buy.counted, buy.signed()], [[], 0]);
});

test("Escape is the Buy window's while the wallet's SUI is read for the fee, and the offer still comes", async (t) => {
  const buy = countedBuy(t, async (url, _quote, hold) => {
    if (url === "/api/social/trades") return Response.json({ error: { code: "sponsorship_unavailable", message: "x", fee_mist: "3120000" } }, { status: 409 });
    if (!url.startsWith("/api/social/me/wallet?balance_coin=")) return Response.json({});
    await hold();
    return Response.json({ address: fixtureWallet("wallet").address, coin_type: normalizeStructTag("0x2::sui::SUI"), atoms: "9000000000", as_of_ms: Date.now() });
  });
  const { result } = await buy.send();
  await buy.held;
  assert.equal(buy.escape(), true);
  buy.go();
  assert.equal((await result).status, "fee_required");
});

test("Escape is the Buy window's while a trade that was already sent is looked up, and its end is told", async (t) => {
  const buy = countedBuy(t, async (url, quote, hold) => {
    if (url === "/api/social/trades") return Response.json({ ...builtTrade(quote), transaction_bytes: null }, { status: 200 });
    if (!url.endsWith("/settle")) return Response.json({});
    await hold();
    return Response.json({ ...builtTrade(quote), status: "confirmed", amount_out_filled: quote.amount_out, transaction_bytes: null });
  });
  const { result } = await buy.send();
  await buy.held;
  assert.equal(buy.escape(), true);
  buy.go();
  assert.equal((await result).status, "traded");
  assert.deepEqual([buy.counted, buy.signed()], [[], 0]);
});
