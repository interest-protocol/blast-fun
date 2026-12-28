import { diagnosticMessage } from "#web/lib/errors.ts";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach, mock } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ToastOptions } from "#web/components/blast-ui/Toasts.tsx";
import { fastTimeouts } from "../../../../test/fixtures/social/fast-timeouts.ts";
beforeEach(() => fastTimeouts());
afterEach(() => mock.restoreAll());

import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import { SOCIAL_TRADES_PATH, socialTradeSettlePath, type SocialTrade, type SocialTradeQuote } from "@blast/core/modules/social/contracts/trades.ts";

import { fixtureCoinType, fixtureTradeQuote, fixtureWallet, FIXTURE_USDC } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import type { CommitSigner } from "../commit/commit-flow";
import { browserStorage } from "../../../../test/fixtures/social/trade/batch-fixtures.ts";
import { sentTrades } from "./sent-trades.ts";
import { sendTrade, WALLET_NOT_READY, type TradeSendDependencies } from "./trade-send";
import { followTrade, showTapEnd, tradeCheck } from "./trade-settlement";
import { inTurn } from "./trade-turns.ts";

/**
 * R3-55 over R3-31: the trade kit's `send`, through the real `runTrade` and
 * the routes' answers on a recording transport. AC-6: what is submitted is
 * the quote's own token amount and minimum, and the fill is held to it.
 * AC-11: an embedded Blast wallet is sponsored (`Paid by Blast`) and executes
 * through the sponsor; a wallet session pays its own and executes on the
 * fullnode. The Feel layer's buy, sell and error cues, the toast and the balances.
 */

const KSTL = fixtureCoinType("KSTL");
const ADDRESS = normalizeSuiAddress(fixtureWallet().address!);
const SPONSOR = normalizeSuiAddress("0x5b");
const NOW = Date.now();

function bytesFor(sender: string, owner: string): Uint8Array {
  return bcs.TransactionData.serialize({
    V1: {
      kind: { ProgrammableTransaction: { inputs: [], commands: [] } },
      sender,
      gasData: { payment: [], owner, price: 750n, budget: 2_000_000n },
      expiration: { None: true },
    },
  }).toBytes();
}

const sellQuote = (): SocialTradeQuote =>
  fixtureTradeQuote({ in_coin: KSTL, out_coin: FIXTURE_USDC, side: "sell", amount_in: "47619047619047" }, { signedIn: true, nowMs: NOW, wallet: fixtureWallet() });
const buyQuote = (fee: "blast" | "wallet"): SocialTradeQuote =>
  fixtureTradeQuote({ in_coin: FIXTURE_USDC, out_coin: KSTL, side: "buy", amount_in: "100000000" }, { signedIn: true, fee, nowMs: NOW, wallet: fixtureWallet() });

function built(quote: SocialTradeQuote, payer: "blast" | "wallet", bytes: Uint8Array): SocialTrade {
  return {
    trade_id: "00000000-0000-4000-8000-000000000055",
    status: "built",
    side: quote.side,
    in_coin: quote.in_coin,
    out_coin: quote.out_coin,
    amount_in: quote.amount_in!,
    amount_out: quote.amount_out!,
    min_out: quote.min_out!,
    amount_out_filled: null,
    route_label: quote.route_label,
    network_fee: { payer, label: payer === "blast" ? "Paid by Blast" : "Paid from your SUI" },
    reservation_id: payer === "blast" ? "00000000-0000-4000-8000-0000000000aa" : null,
    transaction_bytes: toBase64(bytes),
    digest: TransactionDataBuilder.getDigestFromBytes(bytes),
    expires_at_ms: NOW + 60_000,
    failure_code: null,
    created_at_ms: NOW,
    settled_at_ms: null,
  };
}

type Call = Readonly<{ url: string; body: unknown }>;

function setup(options: Readonly<{ fee: "sponsored" | "wallet"; session?: boolean; create: (body: Record<string, unknown>) => { status: number; body: unknown }; settled?: SocialTrade }>) {
  const calls: Call[] = [];
  const executed: Uint8Array[] = [];
  const played: string[] = [];
  const signed: Uint8Array[] = [];
  const toasts: { title: string; options: ToastOptions | undefined }[] = [];
  let moved = 0;
  let trade: SocialTrade | null = null;
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url: path, body });
    if (path === SOCIAL_TRADES_PATH) {
      const answer = options.create(body);
      if (answer.status < 300) trade = answer.body as SocialTrade;
      return Response.json(answer.body, { status: answer.status });
    }
    if (path.endsWith("/execute")) return Response.json({ digest: trade?.digest, effects: { status: "success" } });
    if (trade !== null && path === socialTradeSettlePath(trade.trade_id)) return Response.json(options.settled ?? { ...trade, status: "confirmed", amount_out_filled: trade.amount_out, transaction_bytes: null });
    throw new Error(`unexpected ${path}`);
  }) as typeof globalThis.fetch;
  const sponsored: CommitSigner = { fee: "sponsored", address: ADDRESS, signTransaction: async (bytes) => { signed.push(bytes); return "c2lnbmF0dXJl"; } };
  const deps: TradeSendDependencies = {
    stillActive: () => true,
    api: { getAccessToken: async () => "privy-token", fetch },
    client: () =>
      ({
        core: {
          async executeTransaction({ transaction }: { transaction: Uint8Array }) {
            executed.push(transaction);
            return { $kind: "Transaction" };
          },
        },
      }) as unknown as ClientWithCoreApi,
    wallet: async () => (options.session ? { ...fixtureWallet(options.fee), signer: "wallet" as const } : fixtureWallet(options.fee)),
    suiBalance: async () => BigInt(fixtureWallet().coins!.find((coin) => coin.symbol === "SUI")!.atoms),
    embedded: () => sponsored,
    walletSigner: (address) => ({ fee: "wallet", address, signTransaction: async (bytes) => { signed.push(bytes); return { bytes: toBase64(bytes), signature: "c2lnbmF0dXJl" }; } }),
    flow: () => import("../trades/trade-flow"),
    key: () => "4a0b7c5e-8f3d-4b2a-9c1e-6d5f4e3a2b1c",
    play: (cue) => void played.push(cue.kind),
    toast: (title, toastOptions) => void toasts.push({ title, options: toastOptions }),
    moved: () => void (moved += 1),
  };
  return { deps, calls, executed, signed, played, toasts, moved: () => moved };
}

const COINS_SELL = { in: { symbol: "KSTL", decimals: 9 }, out: { symbol: "USDC", decimals: 6 } };
const COINS_BUY = { in: { symbol: "USDC", decimals: 6 }, out: { symbol: "KSTL", decimals: 9 } };

test("R3-55-AC-6: a sell submits the quote's token amount and minimum, and fills at or above it", async () => {
  const quote = sellQuote();
  const bytes = bytesFor(ADDRESS, SPONSOR);
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: built(quote, "blast", bytes) }) });
  const result = await sendTrade(h.deps, { quote, coins: COINS_SELL });
  const create = h.calls.find((call) => call.url === SOCIAL_TRADES_PATH);
  assert.deepEqual(create?.body, {
    quote_id: quote.quote_id,
    amount_in: "47619047619047",
    min_out: quote.min_out,
    idempotency_key: "4a0b7c5e-8f3d-4b2a-9c1e-6d5f4e3a2b1c",
  }, "the tokens, not the $100 typed; the quote's own minimum");
  assert.equal(result.status, "traded");
  const settled = h.calls.filter((call) => call.url.endsWith("/settle")).length;
  assert.ok(settled >= 1, "the fill is read from the chain (settle)");
  assert.ok(BigInt(quote.amount_out!) >= BigInt(quote.min_out!), "the swap cannot fill below min_out (in the transaction)");
  assert.deepEqual(h.toasts.map((toast) => toast.title), ["Sold 47,619 KSTL for 99.89 USDC"]);
  const { titleContent, ...options } = h.toasts[0]!.options!;
  assert.match(renderToStaticMarkup(titleContent), /99\.89.*data-coin-mark=.*\/coins\/usdc\.svg/);
  assert.deepEqual(options, {
    id: `trade:${built(quote, "blast", bytes).digest}`,
    sub: "KSTL → USDC · Cetus",
    transaction: { digest: built(quote, "blast", bytes).digest, status: "confirmed", side: "sell", coin: { coinType: quote.in_coin, ...COINS_SELL.in } },
  });
  assert.deepEqual(h.played, [], "the toast sounds, not the trade");
  assert.equal(h.moved(), 1, "the balances read again");
});

test("R3-55-AC-11: an embedded wallet's trade is sponsored and executes through the sponsor", async () => {
  const quote = buyQuote("blast");
  assert.equal(quote.network_fee?.label, "Paid by Blast");
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: built(quote, "blast", bytesFor(ADDRESS, SPONSOR)) }) });
  await sendTrade(h.deps, { quote, coins: COINS_BUY });
  assert.ok(h.calls.some((call) => call.url.startsWith("/api/presale/sponsor/") && call.url.endsWith("/execute")));
  assert.deepEqual(h.executed, [], "the fullnode is not asked");
});

test("a trade cannot execute with a different wallet than the balance check", async () => {
  const h = setup({ fee: "sponsored", create: () => { throw new Error("trade must stay unsigned"); } });
  const result = await sendTrade(h.deps, { quote: buyQuote("blast"), coins: COINS_BUY, walletAddress: SPONSOR });
  assert.equal(result.status, "refused");
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.signed, []);
});

test("a wallet session's trade is sponsored like an embedded wallet's: its wallet signs the sponsor's bytes, the sponsor executes", async () => {
  const quote = buyQuote("blast");
  const bytes = bytesFor(ADDRESS, SPONSOR);
  const h = setup({ fee: "sponsored", session: true, create: () => ({ status: 201, body: built(quote, "blast", bytes) }) });
  const result = await sendTrade({ ...h.deps, embedded: () => null }, { quote, coins: COINS_BUY });
  assert.equal(result.status, "traded");
  assert.deepEqual(h.signed.map((signed) => [...signed]), [[...bytes]], "the wallet signed exactly the sponsor's bytes");
  assert.ok(h.calls.some((call) => call.url.startsWith("/api/presale/sponsor/") && call.url.endsWith("/execute")));
  assert.deepEqual(h.executed, [], "the fullnode is not asked");
});

test("R3-55-AC-11: a wallet session the server answers wallet-pays pays its own fee and executes on the fullnode", async () => {
  const quote = buyQuote("wallet");
  assert.equal(quote.network_fee?.label, "Paid from your SUI");
  const bytes = bytesFor(ADDRESS, ADDRESS);
  const h = setup({ fee: "wallet", create: () => ({ status: 201, body: built(quote, "wallet", bytes) }) });
  const result = await sendTrade(h.deps, { quote, coins: COINS_BUY });
  assert.equal(result.status, "traded");
  assert.equal(h.calls.some((call) => call.url.includes("/api/presale/sponsor")), false, "the sponsor is never called");
  assert.equal(h.executed.length, 1);
  assert.deepEqual([...h.executed[0]!], [...bytes]);
});

test("Blast not paying today: no sound, no toast, nothing recorded; the next send pays from the wallet", async () => {
  const quote = buyQuote("blast");
  const bytes = bytesFor(ADDRESS, ADDRESS);
  const h = setup({
    fee: "sponsored",
    create: (body) =>
      body.accept_fee === true ? { status: 201, body: built(quote, "wallet", bytes) } : { status: 409, body: { error: { code: "sponsorship_unavailable", message: "x", fee_mist: "3120000" } } },
  });
  assert.deepEqual(await sendTrade(h.deps, { quote, coins: COINS_BUY }), { status: "fee_required", feeMist: "3120000" });
  assert.deepEqual([h.played, h.toasts, h.moved()], [[], [], 0]);
  const paid = await sendTrade(h.deps, { quote, coins: COINS_BUY, acceptFee: true });
  assert.equal(paid.status, "traded");
  assert.equal((h.calls.filter((call) => call.url === SOCIAL_TRADES_PATH).at(-1)?.body as Record<string, unknown>).accept_fee, true);
});

test("two buys paid with the same coin, pressed together: the second is built only once the first has landed", async () => {
  const landed = Promise.withResolvers<void>();
  const steps: string[] = [];
  const buyer = (name: string) => {
    const quote = buyQuote("blast");
    const h = setup({ fee: "sponsored", create: () => { steps.push(`${name} built`); return { status: 201, body: built(quote, "blast", bytesFor(ADDRESS, SPONSOR)) }; } });
    const { fetch } = h.deps.api;
    const holding = (async (url: string | URL | Request, init?: RequestInit) => {
      const answer = await fetch!(url, init);
      if (String(url).endsWith("/settle")) {
        if (name === "first") await landed.promise;
        steps.push(`${name} landed`);
      }
      return answer;
    }) as typeof globalThis.fetch;
    return sendTrade({ ...h.deps, api: { ...h.deps.api, fetch: holding } }, { quote, coins: COINS_BUY });
  };
  const both = [buyer("first"), buyer("second")];
  for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(steps, ["first built"]);
  landed.resolve();
  assert.deepEqual((await Promise.all(both)).map(({ status }) => status), ["traded", "traded"], "one press each, and both filled");
  assert.deepEqual(steps, ["first built", "first landed", "second built", "second landed"]);
});

test("a trade behind a wallet window left open is not sent after 45 seconds, and says why", async (t) => {
  const limits: AbortController[] = [];
  t.mock.method(AbortSignal, "timeout", () => {
    const limit = new AbortController();
    limits.push(limit);
    return limit.signal;
  });
  const open = Promise.withResolvers<void>();
  const before = inTurn(ADDRESS, [FIXTURE_USDC], () => open.promise);
  const h = setup({ fee: "sponsored", create: () => assert.fail("nothing is built") });
  const waiting = sendTrade(h.deps, { quote: buyQuote("blast"), coins: COINS_BUY });
  for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  for (const limit of limits) limit.abort(new DOMException("Too long", "TimeoutError"));
  assert.deepEqual(await waiting, { status: "refused", code: "not_sent", message: "Another trade is still open in your wallet. Nothing was sent. Code: not_sent." });
  assert.deepEqual([h.calls, h.signed], [[], []]);
  open.resolve();
  await before;
});

test("a trade stopped with Escape while it waits for the one before ends at once, unbuilt and without an error sound", async () => {
  const open = Promise.withResolvers<void>();
  const before = inTurn(ADDRESS, [FIXTURE_USDC], () => open.promise);
  const h = setup({ fee: "sponsored", create: () => assert.fail("nothing is built") });
  const press = new AbortController();
  const waiting = sendTrade({ ...h.deps, press }, { quote: buyQuote("blast"), coins: COINS_BUY });
  for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  press.abort();
  const end = await Promise.race([waiting, new Promise<null>((resolve) => { setTimeout(resolve, 1_000, null); })]);
  open.resolve();
  assert.equal(end?.status === "refused" && end.code, "rejected");
  await before;
  const stoppedEarly = await sendTrade({ ...h.deps, press }, { quote: buyQuote("blast"), coins: COINS_BUY });
  assert.equal(stoppedEarly.status === "refused" && stoppedEarly.code, "rejected", "stopped before it stood in line");
  assert.deepEqual([h.calls, h.signed, h.played], [[], [], []]);
});

test("a trade stopped with Escape while its fee was worked out is not asked for the fee", async () => {
  const press = new AbortController();
  const h = setup({ fee: "sponsored", create: () => { press.abort(); return { status: 409, body: { error: { code: "sponsorship_unavailable", message: "x", fee_mist: "3120000" } } }; } });
  const stopped = await sendTrade({ ...h.deps, press }, { quote: buyQuote("blast"), coins: COINS_BUY });
  assert.equal(stopped.status === "refused" && stopped.code, "rejected");
  assert.deepEqual([h.signed, h.played], [[], []]);
});

test("Escape came too late for a trade that was sent: when its check breaks, nobody says that nothing was sent", async () => {
  const press = new AbortController();
  const h = setup({ fee: "sponsored", create: () => assert.fail("the trade is there already") });
  const lost = new Error("connection lost");
  const flow = async () => ({ runTrade: async () => { press.abort(); throw lost; } });
  await assert.rejects(sendTrade({ ...h.deps, press, flow }, { quote: buyQuote("blast"), coins: COINS_BUY }), lost);
});

test("a trade whose person signed out or changed wallet while it waited is not built", async () => {
  const landed = Promise.withResolvers<void>();
  const before = inTurn(ADDRESS, [FIXTURE_USDC], () => landed.promise);
  const h = setup({ fee: "sponsored", create: () => assert.fail("nothing is built") });
  let here = true;
  const waiting = sendTrade(h.deps, { quote: buyQuote("blast"), canSubmit: () => here, coins: COINS_BUY });
  for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  here = false;
  landed.resolve();
  await before;
  assert.notEqual((await waiting).status, "traded");
  assert.deepEqual([h.calls, h.signed], [[], []]);
});

test("a trade that pays its own fee waits for the wallet's SUI, not only for the coin it pays with", async () => {
  const quote = buyQuote("wallet");
  const h = setup({ fee: "wallet", session: true, create: () => ({ status: 201, body: built(quote, "wallet", bytesFor(ADDRESS, ADDRESS)) }) });
  const suiBuy = Promise.withResolvers<void>();
  const before = inTurn(ADDRESS, ["0x2::sui::SUI"], () => suiBuy.promise);
  const paying = sendTrade(h.deps, { quote, coins: COINS_BUY, acceptFee: true });
  for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.calls, []);
  suiBuy.resolve();
  await before;
  assert.equal((await paying).status, "traded");
});

test("the coins sheet's own key (one per quote, R3-33) is the trade's idempotency key; a fee prompt's second send keeps it", async () => {
  const quote = buyQuote("blast");
  const bytes = bytesFor(ADDRESS, ADDRESS);
  const h = setup({
    fee: "sponsored",
    create: (body) =>
      body.accept_fee === true ? { status: 201, body: built(quote, "wallet", bytes) } : { status: 409, body: { error: { code: "sponsorship_unavailable", message: "x", fee_mist: "3120000" } } },
  });
  const key = "9d6c1b2a-3e4f-4a5b-8c7d-0e1f2a3b4c5d";
  await sendTrade(h.deps, { quote, coins: COINS_BUY, idempotencyKey: key });
  await sendTrade(h.deps, { quote, coins: COINS_BUY, acceptFee: true, idempotencyKey: key });
  const keys = h.calls.filter((call) => call.url === SOCIAL_TRADES_PATH).map((call) => (call.body as Record<string, unknown>).idempotency_key);
  assert.deepEqual(keys, [key, key]);
});

test("a fresh sale expiring in the wallet can retry without dispatching its signature", async () => {
  const quote = sellQuote();
  const trade = { ...built(quote, "blast", bytesFor(ADDRESS, SPONSOR)), expires_at_ms: Date.now() - 1 };
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: trade }) });
  const result = await sendTrade(h.deps, { quote, coins: COINS_SELL, trackPending: true });
  assert.equal(result.status, "refused");
  assert.deepEqual(h.calls.map(call => call.url), [SOCIAL_TRADES_PATH]);
});

test("switching accounts while the wallet signs stops a sale before dispatch", async () => {
  const quote = sellQuote();
  const trade = { ...built(quote, "blast", bytesFor(ADDRESS, SPONSOR)), expires_at_ms: Date.now() + 60_000 };
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: trade }) });
  let current = true;
  const result = await sendTrade({
    ...h.deps,
    embedded: () => ({
      fee: "sponsored",
      address: ADDRESS,
      signTransaction: async () => {
        current = false;
        return "c2lnbmF0dXJl";
      },
    }),
  }, { quote, coins: COINS_SELL, canSubmit: () => current, trackPending: true });
  assert.equal(result.status === "refused" && result.code, "wallet_changed");
  assert.deepEqual(h.calls.map((call) => call.url), [SOCIAL_TRADES_PATH]);
  assert.deepEqual(h.played, []);
});

test("a retired wallet returns its confirmed result without updating the new session", async () => {
  const quote = sellQuote();
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: built(quote, "blast", bytesFor(ADDRESS, SPONSOR)) }) });
  const retired = new AbortController();
  const result = await sendTrade({
    ...h.deps,
    api: { ...h.deps.api, signal: retired.signal },
    flow: async () => ({
      async runTrade(deps, request) {
        const flow = await h.deps.flow();
        const receipt = await flow.runTrade(deps, request);
        retired.abort();
        return receipt;
      },
    }),
  }, { quote, coins: COINS_SELL });
  assert.equal(result.status, "traded");
  assert.deepEqual([h.played, h.toasts, h.moved()], [[], [], 0]);
});

test("replaying an expired sale with a built digest preserves the reservation", async () => {
  const quote = sellQuote();
  const trade = { ...built(quote, "blast", bytesFor(ADDRESS, SPONSOR)), status: "failed", failure_code: "expired", transaction_bytes: null };
  const h = setup({ fee: "sponsored", create: () => ({ status: 200, body: trade }) });
  const result = await sendTrade(h.deps, { quote, coins: COINS_SELL, trackPending: true });
  assert.ok(result.status === "pending" && result.recheck);
});

test("a refused trade plays the error cue and says the route's code (R3-27 logs it server-side)", async () => {
  const quote = sellQuote();
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: { ...built(quote, "blast", bytesFor(ADDRESS, SPONSOR)), status: "failed", failure_code: "price_moved", transaction_bytes: null } }) });
  const result = await sendTrade({ ...h.deps, follow: () => assert.fail("nothing was sent") }, { quote, coins: COINS_SELL, trackPending: true });
  assert.deepEqual(result, { status: "refused", code: "price_moved", message: "That didn’t go through Code: price_moved." });
  assert.deepEqual(h.played, ["error"]);
  assert.deepEqual(h.toasts, []);
});

test("cancelling the wallet prompt gives text feedback without an error sound", async () => {
  const quote = buyQuote("blast");
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: built(quote, "blast", bytesFor(ADDRESS, SPONSOR)) }) });
  const result = await sendTrade({
    ...h.deps,
    embedded: () => ({
      fee: "sponsored",
      address: ADDRESS,
      signTransaction: async () => { throw new Error("User rejected the request"); },
    }),
  }, { quote, coins: COINS_BUY });
  assert.equal(result.status, "refused");
  if (result.status === "refused") assert.equal(result.code, "rejected");
  assert.deepEqual(h.played, []);
});

test("no signer for the wallet (no embedded key, an address that is not the wallet's): nothing is sent", async () => {
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: {} }) });
  const result = await sendTrade({ ...h.deps, embedded: () => null }, { quote: buyQuote("blast"), coins: COINS_BUY });
  assert.deepEqual(result, { status: "refused", code: "signer-unavailable", message: diagnosticMessage(WALLET_NOT_READY, { code: "signer-unavailable" }) });
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.played, ["error"]);
  const expired = await sendTrade(h.deps, { quote: { ...buyQuote("blast"), quote_id: null }, coins: COINS_BUY });
  assert.equal(expired.status, "refused", "a quote that was never offered is not sent");
});

test("sent, and the chain does not show it yet: `Trade sent`, no fill claimed and no success cue, the balances read again", async () => {
  const quote = buyQuote("blast");
  const bytes = bytesFor(ADDRESS, SPONSOR);
  const pending = built(quote, "blast", bytes);
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: pending }), settled: { ...pending, transaction_bytes: null } });
  const result = await sendTrade(h.deps, { quote, coins: COINS_BUY });
  assert.deepEqual(result, { status: "pending", title: "Trade sent", digest: pending.digest });
  assert.equal(h.toasts[0]!.title, "Buying KSTL");
  assert.equal((h.toasts[0]!.options as { sub?: string }).sub, "Your coins update when it lands");
  assert.deepEqual(h.played, [], "no success cue for a fill nobody has seen");
  assert.equal(h.moved(), 1);
});

test("a trade still on its way is looked for until it settles, with nothing on screen to ask, and then the balances are read again", async (t) => {
  const quote = buyQuote("blast");
  const pending = built(quote, "blast", bytesFor(ADDRESS, SPONSOR));
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: pending }), settled: { ...pending, transaction_bytes: null } });
  const client = h.deps.client();
  let looks = 0;
  let cutOff = false;
  t.mock.method(AbortSignal, "timeout", () => {
    const cut = new AbortController();
    setTimeout(() => cut.abort(), 1);
    return cut.signal;
  });
  client.core.getTransaction = (async ({ digest, signal }: { digest: string; signal: AbortSignal }) => {
    looks += 1;
    if (looks === 1) await new Promise((_, reject) => signal.addEventListener("abort", () => { cutOff = true; reject(signal.reason); }));
    return { $kind: "Transaction", Transaction: { checkpoint: looks === 2 ? null : "100", effects: { status: { success: true }, transactionDigest: digest } } };
  }) as unknown as typeof client.core.getTransaction;
  const followed: Parameters<NonNullable<TradeSendDependencies["follow"]>>[0][] = [];
  await sendTrade({ ...h.deps, client: () => client, follow: (check) => void followed.push(check) }, { quote, coins: COINS_BUY });
  assert.equal(h.moved(), 1);
  await followTrade(followed[0]!, () => true);
  assert.ok(cutOff);
  assert.deepEqual([looks, h.moved()], [3, 2], "a look that hangs and a trade no checkpoint holds yet are not the end");
  assert.deepEqual(h.toasts.map(({ title, options }) => [title, options?.id, options?.transaction?.status]), [
    ["Buying KSTL", `trade:${pending.digest}`, "pending"],
    ["Bought KSTL", `trade:${pending.digest}`, "confirmed"],
  ], "the same toast says how the trade ended");
  // The form and the shell can ask at the same moment: one look answers both.
  let told = 0;
  const shared = tradeCheck(client, pending.digest!, () => { told += 1; });
  assert.deepEqual(await Promise.all([shared(), shared()]), ["confirmed", "confirmed"]);
  assert.deepEqual([looks, told], [4, 1]);
  // It goes on for as long as the same account is there, less and less often.
  const waits: unknown[] = [];
  t.mock.method(globalThis, "setTimeout", (run: () => void, wait: number) => { waits.push(wait); setImmediate(run); });
  let asked = 0;
  await followTrade(async () => { asked += 1; throw new TypeError("Failed to fetch"); }, () => waits.length <= 2_000);
  assert.equal(asked, 2_000);
  assert.deepEqual([...waits.slice(0, 9), waits.at(-1)], [2_000, 4_000, 8_000, 16_000, 32_000, 64_000, 128_000, 256_000, 300_000, 300_000]);
});

test("a swap reported as expired after it was sent is refused, and still followed: it may have gone through", async () => {
  const quote = sellQuote();
  const trade = built(quote, "blast", bytesFor(ADDRESS, SPONSOR));
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: trade }), settled: { ...trade, status: "failed", failure_code: "expired", transaction_bytes: null } });
  const client = h.deps.client();
  let success = false;
  client.core.getTransaction = (async ({ digest }: { digest: string }) => (
    { $kind: "Transaction", Transaction: { checkpoint: "100", effects: { status: { success }, transactionDigest: digest } } }
  )) as unknown as typeof client.core.getTransaction;
  const followed: Parameters<NonNullable<TradeSendDependencies["follow"]>>[0][] = [];
  const warned: unknown[] = [];
  const send = () => sendTrade({ ...h.deps, client: () => client, follow: (check, wallet, sponsored) => { followed.push(check); warned.push([wallet, sponsored]); } }, { quote, coins: COINS_SELL });
  const result = await send();
  assert.ok(result.status === "refused");
  assert.match(result.message, /not confirmed this trade yet/, "a second try could buy twice");
  assert.deepEqual([followed.length, h.played], [1, []], "nothing sounds before Sui says how it ended");
  assert.deepEqual(warned, [[ADDRESS, true]], "whichever form sent it, the forms of this wallet warn of it");
  assert.equal(await followed[0]!(), "failed");
  assert.deepEqual([h.played, h.toasts], [["error"], []]);
  success = true;
  await send();
  assert.equal(await followed[1]!(), "confirmed");
  assert.deepEqual([h.played.length, h.toasts[0]!.options!.transaction!.side], [1, "sell"], "it went through after all, and its toast sounds");
});

test("a sent trade is kept for a reload before it leaves, until its end is known", async (t) => {
  browserStorage(t);
  const quote = sellQuote();
  const pending = built(quote, "blast", bytesFor(ADDRESS, SPONSOR));
  const kept = () => sentTrades(ADDRESS).map(({ digest, sponsored, swap, coins }) => ({ digest, sponsored, swap, coins: coins.map(({ side, coin }) => [side, coin]) }));
  const record = { digest: pending.digest, sponsored: true, swap: true, coins: [["sell", KSTL], ["buy", FIXTURE_USDC]] };
  const seen: unknown[] = [];
  const run = async (options: Partial<Parameters<typeof setup>[0]>, execute?: Response) => {
    const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: pending }), ...options });
    const fetch: typeof globalThis.fetch = async (url, init) => {
      if (!String(url).endsWith("/execute")) return h.deps.api.fetch!(url, init);
      seen.push(kept());
      return execute ?? h.deps.api.fetch!(url, init);
    };
    const client = h.deps.client();
    client.core.getTransaction = (async ({ digest }: { digest: string }) => ({ $kind: "Transaction", Transaction: { checkpoint: "100", effects: { status: { success: true }, transactionDigest: digest } } })) as unknown as typeof client.core.getTransaction;
    return sendTrade({ ...h.deps, api: { ...h.deps.api, fetch }, client: () => client }, { quote, coins: COINS_SELL, trackPending: true });
  };
  assert.equal((await run({})).status, "traded");
  assert.deepEqual([seen, kept()], [[[record]], []]);
  assert.equal((await run({}, Response.json({ error: { code: "price_moved" } }, { status: 409 }))).status, "refused");
  assert.deepEqual([seen.length, kept()], [2, []], "a refused send went nowhere");
  const open = await run({ settled: { ...pending, transaction_bytes: null } });
  assert.ok(open.status === "pending" && open.recheck);
  assert.deepEqual(kept(), [record], "nobody knows yet");
  assert.equal((await run({}, Response.json({ error: { code: "price_moved" } }, { status: 409 }))).status, "refused");
  assert.deepEqual(kept(), [record], "a second try that was refused says nothing of the first");
  assert.equal(await open.recheck(), "confirmed");
  assert.deepEqual(kept(), []);
});

test("the pending-sale check only accepts checkpointed effects for the original signed digest", async () => {
  const quote = sellQuote();
  const pending = built(quote, "blast", bytesFor(ADDRESS, SPONSOR));
  const settled: SocialTrade = { ...pending, status: "failed", failure_code: "expired", transaction_bytes: null };
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: pending }), settled });
  const client = h.deps.client();
  let effectDigest = "other-digest";
  let checkpoint: string | null = "100";
  client.core.getTransaction = (async ({ digest }: { digest: string }) => {
    assert.equal(digest, pending.digest);
    return { $kind: "FailedTransaction", FailedTransaction: { checkpoint, effects: { status: { success: false }, transactionDigest: effectDigest } } };
  }) as typeof client.core.getTransaction;
  const result = await sendTrade({ ...h.deps, client: () => client }, { quote, coins: COINS_SELL, trackPending: true });
  assert.ok(result.status === "pending" && result.recheck);
  const calls = h.calls.length;
  assert.equal(await result.recheck(), "pending", "an expired server record or another digest cannot release the sale");
  effectDigest = pending.digest!;
  checkpoint = null;
  assert.equal(await result.recheck(), "pending", "effects must have a checkpoint");
  checkpoint = "100";
  assert.equal(h.moved(), 1);
  assert.equal(await result.recheck(), "failed");
  assert.equal(await result.recheck(), "failed");
  assert.equal(h.moved(), 2, "the balances are read once more when the trade settles, and only then");
  assert.deepEqual(h.toasts.map(({ title, options }) => [title, options?.tone]), [["Selling KSTL", undefined], ["Trade failed on Sui", "error"]]);
  assert.equal(h.calls.length, calls, "status checks never resubmit or change the server record");
  assert.equal(h.signed.length, 1);
});

test("sponsorship refusal with zero native SUI cannot offer a payable fallback", async () => {
  const quote = buyQuote("blast");
  const h = setup({ fee: "sponsored", create: () => ({ status: 409, body: { error: { code: "sponsorship_unavailable", fee_mist: "2350349" } } }) });
  const wallet = fixtureWallet();
  const result = await sendTrade({ ...h.deps, wallet: async () => ({ address: wallet.address, signer: wallet.signer }), suiBalance: async () => 0n }, { quote, coins: { ...COINS_BUY, in: { symbol: "TSUI", decimals: 9 } } });
  assert.equal(result.status, "fee_required");
  assert.equal((result as { payable?: boolean }).payable, false);
  assert.match((result as { message?: string }).message ?? "", /native SUI/);
  assert.doesNotMatch((result as { message?: string }).message ?? "", /Not enough TSUI/);
  assert.deepEqual(h.executed, []);
  assert.deepEqual(h.toasts, []);
});

const TSUI_TYPE = "0x963331df9a26c8674c33eb97655fe44807d5ff1aa4092bcbe2bdbe044b17b03d::test_sui::TEST_SUI";
const LICK_TYPE = "0x402e70021c3982e02e9c2d2eeeee646812ae6a70ca5087f4e662ed8d0333cf68::lick::LICK";
const CAPTURED_COINS = { in: { symbol: "TSUI", decimals: 9 }, out: { symbol: "LICK", decimals: 6 } };
const capturedQuote = () => ({ ...buyQuote("blast"), in_coin: TSUI_TYPE, out_coin: LICK_TYPE, amount_in: "100000000000000", amount_out: "546438621442918", min_out: "543706428335703", route_label: "TSUI → LICK · Bluefin", network_fee: { payer: "blast" as const, label: "Paid by Blast" as const, estimate_mist: "2350349" } });

for (const detailed of [false, true]) {
  test(`captured 409 → 201 failed → 200 failed replay, structured details ${detailed}`, async () => {
    const quote = capturedQuote();
    const failed = { ...built(quote, "wallet", bytesFor(ADDRESS, ADDRESS)), trade_id: "fef3c51c-9b6c-461b-a709-44b474080651", status: "failed", failure_code: "insufficient_balance", network_fee: null, reservation_id: null, transaction_bytes: null, digest: null, expires_at_ms: null,
      ...(detailed ? { balance_failure: { reason: "gas", coin_type: fixtureWallet().coins![1]!.coin_type, required_atoms: "2820419", available_atoms: "0" } } : {}),
    };
    let accepted = 0;
    const h = setup({ fee: "sponsored", create: (body) => body.accept_fee ? { status: ++accepted === 1 ? 201 : 200, body: failed } : { status: 409, body: { error: { code: "sponsorship_unavailable", fee_mist: "2350349" } } } });
    const deps = { ...h.deps, suiBalance: async () => 0n };
    const input = { quote, coins: CAPTURED_COINS, idempotencyKey: "4a0b7c5e-8f3d-4b2a-9c1e-6d5f4e3a2b1c" };
    const prompt = await sendTrade(deps, input);
    assert.equal(prompt.status, "fee_required");
    if (prompt.status === "fee_required") assert.equal(prompt.payable, false);
    for (let i = 0; i < 2; i += 1) {
      const result = await sendTrade(deps, { ...input, acceptFee: true });
      assert.equal(result.status, "refused");
      if (result.status === "refused") {
        assert.match(result.message, /native SUI/);
        assert.doesNotMatch(result.message, /Not enough TSUI/);
        if (detailed) assert.match(result.message, /0.002820419 SUI/);
      }
    }
    assert.deepEqual([h.signed, h.executed, h.toasts], [[], [], []]);
    assert.ok(h.played.every((cue) => cue === "error"));
    assert.equal(new Set(h.calls.map((call) => (call.body as Record<string, unknown>).idempotency_key)).size, 1);
    assert.equal(h.calls.every((call) => call.url === SOCIAL_TRADES_PATH), true);
  });
}

test("genuine TSUI shortage names TSUI and its required amount", async () => {
  const quote = capturedQuote();
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: { ...built(quote, "blast", bytesFor(ADDRESS, SPONSOR)), status: "failed", failure_code: "insufficient_balance", transaction_bytes: null, balance_failure: { reason: "input", coin_type: TSUI_TYPE, required_atoms: quote.amount_in, available_atoms: "0" } } }) });
  const result = await sendTrade(h.deps, { quote, coins: CAPTURED_COINS });
  assert.equal(result.status, "refused");
  if (result.status === "refused") assert.match(result.message, /Not enough TSUI.*100,000 TSUI/);
  assert.deepEqual(h.signed, []);
});

test("sponsorship succeeds with zero native SUI", async () => {
  const quote = capturedQuote();
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: built(quote, "blast", bytesFor(ADDRESS, SPONSOR)) }) });
  const result = await sendTrade({ ...h.deps, suiBalance: async () => assert.fail("a sponsored trade should not need a gas balance read") }, { quote, coins: CAPTURED_COINS });
  assert.equal(result.status, "traded");
  assert.equal(h.signed.length, 1);
  assert.equal(h.toasts[0]!.options!.transaction!.side, "buy");
});


test("an unreadable native SUI balance cannot claim zero funds or offer fee acceptance", async () => {
  const quote = capturedQuote();
  const h = setup({ fee: "sponsored", create: () => ({ status: 409, body: { error: { code: "sponsorship_unavailable", fee_mist: "2350349" } } }) });
  const result = await sendTrade({ ...h.deps, suiBalance: async () => null }, { quote, coins: CAPTURED_COINS });
  assert.equal(result.status, "refused");
  if (result.status === "refused") {
    assert.match(result.message, /balance could not be checked.* Code: balance_unavailable\.$/);
    assert.doesNotMatch(result.message, /Not enough/);
  }
  assert.deepEqual([h.signed, h.executed, h.toasts], [[], [], []]);
});
test("a native SUI input must leave the full gas budget available", async () => {
  const quote = { ...capturedQuote(), in_coin: fixtureWallet().coins![1]!.coin_type };
  const h = setup({ fee: "sponsored", create: () => ({ status: 409, body: { error: { code: "sponsorship_unavailable", fee_mist: "2350349", required_mist: "2820419" } } }) });
  const held = BigInt(quote.amount_in!) + 2820419n - 1n;
  const result = await sendTrade({ ...h.deps, suiBalance: async () => held }, { quote, coins: { ...CAPTURED_COINS, in: { symbol: "SUI", decimals: 9 } } });
  assert.equal(result.status, "fee_required");
  if (result.status === "fee_required") {
    assert.equal(result.payable, false);
    assert.match(result.message!, /100,000\.002820419 SUI/);
  }
  assert.deepEqual(h.signed, []);
});

test("a confirmed trade remains successful when display or balance refresh feedback fails", async () => {
  const quote = buyQuote("blast");
  const h = setup({ fee: "sponsored", create: () => ({ status: 201, body: built(quote, "blast", bytesFor(ADDRESS, SPONSOR)) }) });
  const result = await sendTrade({ ...h.deps, moved() { throw new Error("workspace read unavailable"); }, play() { throw new Error("display detached"); }, toast() { throw new Error("notice unavailable"); } }, { quote, coins: COINS_BUY });
  assert.equal(result.status, "traded");
});

test("the words on the coin claim nothing the trade path did not say", () => {
  const FALLBACK = "Open the coin to buy it.";
  const ends = (outcome: Parameters<typeof showTapEnd>[1], currentViewer = true) => {
    const said: unknown[] = [];
    showTapEnd((...end) => said.push(end.filter(Boolean)), outcome, currentViewer, FALLBACK);
    return said;
  };
  const landed = { kind: "ok", sent: false, digest: "D" } as const;
  assert.deepEqual(ends(landed), [["confirmed"]]);
  assert.deepEqual(ends({ ...landed, paid: "12.4 USDC → 5 SUI" }), [["confirmed", "12.4 USDC"]], "what left the wallet");
  assert.deepEqual(ends({ kind: "ok", sent: true, digest: "D", recheck: async () => "pending" }), [], "followed until Sui answers");
  assert.deepEqual(ends({ kind: "failed", message: "Price moved" }), [["failed", "Price moved"]]);
  assert.deepEqual(ends({ kind: "failed", message: "Couldn’t check", unsure: true }), [["unknown", "Couldn’t check"]]);
  assert.deepEqual(ends({ kind: "fallback" }), [["failed", FALLBACK]]);
  assert.deepEqual(ends(landed, false), [["unknown"]], "another account is here now");
});
