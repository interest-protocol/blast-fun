import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { bcs } from "@mysten/sui/bcs";
import { TransactionError, type ClientWithCoreApi } from "@mysten/sui/client";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { RpcError } from "@mysten/sui/grpc";
import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { SOCIAL_TRADES_PATH, type SocialTrade, type SocialTradeQuote } from "@blast/core/modules/social/contracts/trades.ts";
import { dropOpenTrade, keepOpenTrade, leaveOpenTrade, leftOpen, refuseRepeat, sendOpenTrade, type SentAnswer } from "#web/components/launchpad/trade/open-trade.ts";

import { fixtureCoinType, fixtureTradeQuote, fixtureWallet, FIXTURE_USDC } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import { sentTradeCheck } from "./sent-trade-check.ts";
import { clearSentTrade, saveSentTrade, sentTrades, type SentTrade } from "./sent-trades.ts";
import { sendTrade, type TradeSendDependencies } from "./trade-send";

/**
 * Every way a trade can end, and whether its record stays. It is made right before the request that could send the
 * trade, outside any form. Only an answer about that same transaction takes it away: how it ended, or that it was never
 * sent. Whatever else happens leaves it. The same table is in the pull request (blast-fun #1900).
 */
const NOW = 1_791_000_000_000;
const ME = normalizeSuiAddress(fixtureWallet().address!);
const SPONSOR = normalizeSuiAddress("0x5000");
const KSTL = fixtureCoinType("KSTL");
const PLACE = { coin: KSTL, address: ME };
const OTHER_DIGEST = "7Q8jV9wYb3kUuKZ1gkqV7mB5dXo2f4tT6hRrE9sPpNcA";
const COINS = { in: { symbol: "KSTL", decimals: 9 }, out: { symbol: "USDC", decimals: 6 } };

const quote: SocialTradeQuote = fixtureTradeQuote({ in_coin: KSTL, out_coin: FIXTURE_USDC, side: "sell", amount_in: "47619047619047" }, { signedIn: true, nowMs: NOW, wallet: fixtureWallet() });

/** Blast's gas is good for the epoch it was asked in and the next one. */
const LAST_EPOCH = "1345";
const RUNS_UNTIL = { ValidDuring: { minEpoch: "1344", maxEpoch: LAST_EPOCH, minTimestamp: null, maxTimestamp: null, chain: OTHER_DIGEST, nonce: 7 } };

function trade(payer: "blast" | "wallet"): SocialTrade & Readonly<{ digest: string }> {
  const bytes = bcs.TransactionData.serialize({ V1: {
    kind: { ProgrammableTransaction: { inputs: [], commands: [] } }, sender: ME, expiration: payer === "blast" ? RUNS_UNTIL : { None: true },
    gasData: { payment: [], owner: payer === "blast" ? SPONSOR : ME, price: 750n, budget: 2_000_000n },
  } }).toBytes();
  return {
    trade_id: "00000000-0000-4000-8000-000000000055", status: "built", side: "sell", in_coin: KSTL, out_coin: FIXTURE_USDC,
    amount_in: quote.amount_in!, amount_out: quote.amount_out!, min_out: quote.min_out!, amount_out_filled: null, route_label: quote.route_label,
    network_fee: { payer, label: payer === "blast" ? "Paid by Blast" : "Paid from your SUI" }, reservation_id: payer === "blast" ? "00000000-0000-4000-8000-0000000000aa" : null,
    transaction_bytes: toBase64(bytes), digest: TransactionDataBuilder.getDigestFromBytes(bytes), expires_at_ms: NOW + 60_000, failure_code: null, created_at_ms: NOW, settled_at_ms: null,
  };
}

type Answer = Readonly<{ status: number; body: unknown }>;
const never = () => new Promise<never>(() => {});
const refusal = (status: number, code: string): Answer => ({ status, body: { error: { code, message: "x" } } });
const BUSY = refusal(503, "busy");
const UNAVAILABLE = refusal(503, "service_unavailable");
const lost = () => { throw new TypeError("Failed to fetch"); };

/** What the servers, the wallet and Sui do, each in turn; the last answer is given again. */
type World = Readonly<{
  payer?: "blast" | "wallet";
  create?: () => Answer | Promise<Answer>;
  /** The press repeats a trade that an earlier press may have sent. */
  replay?: true;
  /** How many requests that could send it this press makes, where that is not told by its record. */
  sends?: 0;
  sign?: () => Promise<string>;
  execute?: readonly (Answer | (() => Answer | Promise<Answer>))[];
  /** What the server says of the trade once it was sent. */
  settle?: Partial<SocialTrade> | (() => Answer | Promise<Answer>);
  deps?: Partial<TradeSendDependencies>;
  before?: () => void;
}>;

const after = (ms: number, answer: Answer) => new Promise<Answer>((resolve) => setTimeout(resolve, ms, answer));
const executed = (digest: string): Answer => ({ status: 200, body: { digest, effects: { status: "success" } } });
const CONFIRMED = { status: "confirmed", amount_out_filled: quote.amount_out, transaction_bytes: null } as const;
const FAILED = { status: "failed", failure_code: "execution_failed", transaction_bytes: null } as const;

/** Lets the time pass until `ended`: no longer than anything here may take. */
async function pass(t: TestContext, ended: Promise<unknown>, most = 130_000) {
  let over = false;
  void ended.then(() => { over = true; }, () => { over = true; });
  for (let turn = 0; turn < 20 && !over; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  const from = Date.now();
  while (!over && Date.now() - from < most) {
    t.mock.timers.tick(500);
    for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(over, "nothing holds the form for ever");
  return Date.now() - from;
}

async function press(t: TestContext, { payer = "blast", create, replay, sign = async () => "c2lnbmF0dXJl", execute, settle = CONFIRMED, deps, before }: World) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW });
  const built = trade(payer);
  const answers = execute ?? [executed(built.digest)];
  let sends = 0;
  const next = () => {
    const answer = answers[Math.min(sends, answers.length - 1)]!;
    sends += 1;
    return typeof answer === "function" ? answer() : answer;
  };
  const respond = async (answer: Answer | Promise<Answer>) => { const { status, body } = await answer; return Response.json(body, { status }); };
  const fetch = (async (url: string | URL | Request) => {
    const path = String(url);
    if (path === SOCIAL_TRADES_PATH) return respond(create ? create() : { status: replay ? 200 : 201, body: built });
    if (path.endsWith("/execute")) return respond(next());
    return respond(typeof settle === "function" ? settle() : { status: 200, body: { ...built, ...settle } });
  }) as typeof globalThis.fetch;
  before?.();
  const result = sendTrade({
    stillActive: () => true,
    api: { getAccessToken: async () => "token", fetch },
    client: () => ({ core: { executeTransaction: async () => { await next(); return { $kind: "Transaction" }; } } }) as unknown as ClientWithCoreApi,
    wallet: async () => fixtureWallet(payer === "blast" ? "sponsored" : "wallet"),
    suiBalance: async () => 10n ** 12n,
    embedded: () => ({ fee: "sponsored", address: ME, signTransaction: sign }),
    walletSigner: (address) => ({ fee: "wallet", address, signTransaction: async (bytes) => ({ bytes: toBase64(bytes), signature: await sign() }) }),
    flow: () => import("../trades/trade-flow"),
    key: () => "4a0b7c5e-8f3d-4b2a-9c1e-6d5f4e3a2b1c",
    play() {}, toast() {}, moved() {},
    ...deps,
  }, { quote, coins: COINS, ...(payer === "wallet" ? { maxFeeMist: "3120000" } : {}) });
  const took = await pass(t, result);
  return { result: await result, sends, took, built };
}

function afterwards(t: TestContext) {
  t.after(() => sentTrades(ME).forEach((sent) => clearSentTrade(ME, sent)));
}

type Row = readonly [what: string, record: "never made" | "goes" | "stays", form: "traded" | "pending" | "refused" | "fee_required", world: World];

const answeredFor = (changes: Partial<SocialTrade>) => ({ ...CONFIRMED, ...changes });

const ROWS: readonly Row[] = [
  // Before the request that could send it.
  ["the server refuses to build it", "never made", "refused", { create: () => refusal(409, "price_moved") }],
  ["the server answers with a trade that failed", "never made", "refused", { create: () => ({ status: 201, body: { ...trade("blast"), status: "failed", failure_code: "price_moved", digest: null, transaction_bytes: null } }) }],
  ["the build never answers", "never made", "refused", { create: never }],
  ["Blast can't pay the fee, so the form asks", "never made", "fee_required", { create: () => ({ status: 409, body: { error: { code: "sponsorship_unavailable", message: "x", fee_mist: "3120000" } } }) }],
  ["the trader says no in the wallet", "never made", "refused", { sign: async () => { throw Object.assign(new Error("User rejected the request"), { code: 4001 }); } }],
  ["the wallet can't sign", "never made", "refused", { sign: async () => { throw new Error("locked"); } }],
  ["the wallet never answers", "never made", "refused", { sign: never }],
  ["the wallet can't be read", "never made", "refused", { deps: { wallet: never } }],
  ["the account changes before it is sent", "never made", "refused", { deps: { stillActive: () => false } }],
  // Sent through Blast, which pays the fee.
  ["Sui confirms it", "goes", "traded", {}],
  ["Sui says that it failed", "goes", "refused", { settle: FAILED }],
  ["Blast refuses the first request", "goes", "refused", { execute: [refusal(400, "invalid_signature")] }],
  ["its hold on the gas ended unused", "goes", "refused", { execute: [refusal(410, "reservation_expired")] }],
  ["busy, then sent", "goes", "traded", { execute: [BUSY, executed(trade("blast").digest)] }],
  // "busy" says that the request did nothing, so a refusal after it is as good as the first one.
  ["busy, then its hold on the gas ended", "goes", "refused", { execute: [BUSY, refusal(410, "reservation_expired")] }],
  ["busy, then too many requests", "goes", "refused", { execute: [BUSY, refusal(429, "rate_limited")] }],
  ["busy, then any other refusal", "goes", "refused", { execute: [BUSY, refusal(400, "invalid_signature")] }],
  ["busy each time", "goes", "refused", { execute: [BUSY] }],
  ["busy each time, after 3 seconds in line", "goes", "refused", { execute: [() => after(3_000, BUSY)] }],
  // Astra, 2027-01-01: the repeats stopped after 9.7 seconds, where the third one gets through.
  ["busy twice, after 4.1 seconds each, then sent", "goes", "traded", { execute: [() => after(4_100, BUSY), () => after(4_100, BUSY), executed(trade("blast").digest)] }],
  // The third request is out when the form's time is over, so nobody knows whether it arrived.
  ["busy twice, and the third request is cut off at the form's limit", "stays", "pending", { execute: [() => after(4_300, BUSY)], settle: {} }],
  // "service_unavailable" does not: the first request may still be on its way.
  ["unavailable, then sent", "goes", "traded", { execute: [UNAVAILABLE, executed(trade("blast").digest)] }],
  ["unavailable, then its hold on the gas ended", "stays", "pending", { execute: [UNAVAILABLE, refusal(410, "reservation_expired")], settle: {} }],
  ["unavailable, then too many requests", "stays", "pending", { execute: [UNAVAILABLE, refusal(429, "rate_limited")], settle: {} }],
  ["unavailable, then any other refusal", "stays", "pending", { execute: [UNAVAILABLE, refusal(400, "invalid_signature")], settle: {} }],
  ["unavailable, then busy each time", "stays", "pending", { execute: [UNAVAILABLE, BUSY], settle: {} }],
  ["busy, then unavailable, then a refusal", "stays", "pending", { execute: [BUSY, UNAVAILABLE, refusal(410, "reservation_expired")], settle: {} }],
  ["unavailable each time", "stays", "pending", { execute: [UNAVAILABLE], settle: {} }],
  ["Blast can't say whether it was sent", "stays", "pending", { execute: [refusal(409, "execution_unconfirmed")], settle: {} }],
  ["the server breaks", "stays", "pending", { execute: [refusal(500, "internal")], settle: {} }],
  ["the connection is lost", "stays", "pending", { execute: [lost], settle: {} }],
  ["the request to send it never answers", "stays", "pending", { execute: [never] }],
  // Asking how it ended.
  ["Sui does not show it yet", "stays", "pending", { settle: {} }],
  ["the server gave up waiting for it", "stays", "pending", { settle: { status: "failed", failure_code: "expired", transaction_bytes: null } }],
  ["the server says that the price moved", "stays", "pending", { settle: { status: "failed", failure_code: "price_moved", transaction_bytes: null } }],
  ["an answer about another transaction", "stays", "pending", { settle: answeredFor({ digest: OTHER_DIGEST }) }],
  ["an answer about another trade", "stays", "pending", { settle: answeredFor({ trade_id: "00000000-0000-4000-8000-000000000066" }) }],
  ["that question is refused", "stays", "pending", { settle: () => refusal(429, "rate_limited") }],
  ["that question never answers", "stays", "pending", { settle: never }],
  // Paid from the wallet, and sent to Sui by the page.
  ["paid by the wallet: Sui confirms it", "goes", "traded", { payer: "wallet" }],
  ["paid by the wallet: the connection is lost", "stays", "pending", { payer: "wallet", execute: [lost], settle: {} }],
  ["paid by the wallet: Sui never answers", "stays", "pending", { payer: "wallet", execute: [never] }],
  // The same press again, which an earlier try may have sent.
  ["a repeat of it is refused", "stays", "pending", { replay: true, execute: [refusal(400, "invalid_signature")], settle: {} }],
  ["a repeat of it finds its hold on the gas ended", "stays", "pending", { replay: true, execute: [refusal(410, "reservation_expired")], settle: {} }],
  ["a repeat of it asks the wallet again, which says no", "stays", "pending", { replay: true, sends: 0, sign: async () => { throw Object.assign(new Error("User rejected the request"), { code: 4001 }); }, settle: {} }],
  ["a repeat of it asks the wallet again, which never answers", "stays", "pending", { replay: true, sends: 0, sign: never, settle: {} }],
  ["a repeat of it asks the wallet again, and the first one landed", "goes", "traded", { replay: true, sends: 0, sign: async () => { throw new Error("locked"); } }],
  // The page itself breaks once it was sent.
  ["the page breaks while it shows it", "stays", "pending", { settle: {}, deps: { toast: lost, moved: lost, follow: lost, own: lost } }],
];

for (const [what, record, form, world] of ROWS) test(`${what}: the record ${record}`, async (t) => {
  afterwards(t);
  const { result, sends, took, built } = await press(t, world);
  assert.equal(result.status, form, JSON.stringify(result));
  assert.deepEqual(sentTrades(ME).map(({ digest }) => digest), record === "stays" ? [built.digest] : []);
  assert.deepEqual(leftOpen(PLACE).map(({ digest }) => digest), record === "stays" ? [built.digest] : [], "the coin's forms know what the wallet's record knows");
  const [lastEpoch, inForms] = built.network_fee!.payer === "blast" ? [LAST_EPOCH, undefined] : [null, null];
  if (record === "stays") assert.deepEqual([sentTrades(ME)[0]!.lastEpoch, leftOpen(PLACE)[0]!.lastEpoch], [lastEpoch, inForms], "how long it can still run is kept with it, and once when Blast pays");
  assert.equal(sends > 0, record !== "never made" && world.sends !== 0, "whether it was sent at all");
  if (sends > 0) assert.ok(took <= 20_000, `the form heard of it after ${took} ms`);
});

test("a repeat answered with another transaction's bytes takes nothing from them, and keeps what the first press wrote", async (t) => {
  afterwards(t);
  // Astra, 2026-12-31: another one's last epoch and coins were kept as this one's, and could close it while it could still run.
  const world: World = { replay: true, sends: 0, sign: never, settle: () => refusal(429, "rate_limited"), create: () => ({ status: 200, body: { ...trade("blast"), transaction_bytes: trade("wallet").transaction_bytes } }) };
  const first = await press(t, world);
  assert.equal(first.result.status, "pending");
  assert.deepEqual([sentTrades(ME)[0]!.digest, sentTrades(ME)[0]!.objects, sentTrades(ME)[0]!.lastEpoch], [first.built.digest, [], undefined]);
  t.mock.timers.reset();
  const known: SentTrade = { digest: first.built.digest, sentAt: NOW, sponsored: true, lastEpoch: LAST_EPOCH, objects: SENT.objects, coins: SENT.coins };
  await press(t, { ...world, before: () => { sentTrades(ME).forEach((sent) => clearSentTrade(ME, sent)); saveSentTrade(ME, known); leaveOpenTrade(known.digest); }});
  assert.deepEqual(sentTrades(ME).map(({ digest, objects, lastEpoch }) => ({ digest, objects, lastEpoch })), [{ digest: known.digest, objects: known.objects, lastEpoch: LAST_EPOCH }]);
});

test("another sell of the coin is open: it is not sent, and only the first one's record is there", async (t) => {
  afterwards(t);
  const other: SentTrade = { digest: OTHER_DIGEST, sentAt: NOW, sponsored: true, objects: [], coins: [{ side: "sell", coin: KSTL, symbol: "KSTL", amount: "" }] };
  const { result, sends } = await press(t, { before: () => saveSentTrade(ME, other) });
  assert.deepEqual([result.status, sends, sentTrades(ME)], ["refused", 0, [other]]);
});

test("another tab sends a sell of the coin while the wallet is open: this one is not sent, and only that one's record is there", async (t) => {
  afterwards(t);
  const other: SentTrade = { digest: OTHER_DIGEST, sentAt: NOW, sponsored: true, objects: [], coins: [{ side: "sell", coin: KSTL, symbol: "KSTL", amount: "" }] };
  const { result, sends } = await press(t, { sign: async () => { saveSentTrade(ME, other); return "c2lnbmF0dXJl"; } });
  assert.deepEqual([result.status, sends, sentTrades(ME)], ["refused", 0, [other]]);
});

test("a signature that comes after the form was told that nothing was sent goes nowhere", async (t) => {
  afterwards(t);
  const late = Promise.withResolvers<string>();
  const { result, sends } = await press(t, { sign: () => late.promise });
  assert.equal(result.status, "refused");
  late.resolve("c2lnbmF0dXJl");
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([sends, sentTrades(ME)], [0, []]);
});

/** One look on Sui for a trade whose record stayed, `after` its press. */
const SENT: SentTrade = { digest: trade("blast").digest, sentAt: NOW, sponsored: true, lastEpoch: LAST_EPOCH, objects: [{ id: normalizeSuiAddress("0xc0"), version: "7" }], coins: [{ side: "sell", coin: KSTL, symbol: "KSTL", amount: "" }] };
const shown = (digest: string, success: boolean, checkpoint: string | null = "100") => async () => ({ [success ? "Transaction" : "FailedTransaction"]: { digest, checkpoint, effects: { status: { success }, transactionDigest: digest, changedObjects: [] } } });
const unknownIn = (meta: Record<string, string>, digest = SENT.digest) => async () => { throw new TransactionError("notFound", digest, { cause: new RpcError("not found", "NOT_FOUND", meta) }); };
/** What a node of Blast's chain says beside its answer. */
const MAINNET = { "x-sui-chain-id": getBlastDeployment("mainnet").chainIdentifier };
const unknown = unknownIn({ ...MAINNET, "x-sui-epoch": LAST_EPOCH });
const epochOver = unknownIn({ ...MAINNET, "x-sui-epoch": "1346", "x-sui-timestamp-ms": String(NOW + 2 * 24 * 60 * 60_000) });
const daysOn = (days: number) => unknownIn({ ...MAINNET, "x-sui-epoch": "1350", "x-sui-timestamp-ms": String(NOW + days * 24 * 60 * 60_000 + 1) });
const DAY = 24 * 60 * 60_000;

/** The coins of the trade as another transaction used them up, and what Sui answers when asked about that one. */
type UsedUp = Readonly<{ digest?: string; outer?: string; checkpoint?: string | null | undefined; version?: string; success?: boolean }>;

const LOOKS: readonly (readonly [what: string, record: "goes" | "stays", now: string, after: number, read: () => Promise<unknown>, usedUp?: UsedUp | null, kept?: Partial<SentTrade>])[] = [
  ["Sui confirms it", "goes", "confirmed", 5_000, shown(SENT.digest, true)],
  ["Sui says that it failed", "goes", "failed", 5_000, shown(SENT.digest, false)],
  ["no checkpoint holds it yet", "stays", "pending", 5_000, shown(SENT.digest, true, null)],
  ["an answer about another transaction", "stays", "pending", 5_000, shown(OTHER_DIGEST, true)],
  ["the look gets no answer, however late", "stays", "pending", 9 * DAY, lost],
  // Astra, 2026-12-31: fifteen minutes were enough to forget a trade that could still go through.
  ["a day later Sui does not know it, in its last epoch", "stays", "pending", DAY, unknown],
  ["a node past its last epoch does not know it", "goes", "gone", 15 * 60_000 + 1, epochOver],
  // Astra, 2026-12-31: a node said a later epoch and a time before the trade was sent, and a second buy went out.
  ["seconds later a node past its last epoch does not know it", "stays", "pending", 5_000, epochOver],
  ["seconds later a node contradicts itself: a later epoch, at a time before it was sent", "stays", "pending", 5_000, unknownIn({ ...MAINNET, "x-sui-epoch": "1346", "x-sui-timestamp-ms": String(NOW - 60_000) })],
  ["a day later a node past its last epoch does not know one the wallet pays for", "stays", "pending", DAY, epochOver, null, { sponsored: false }],
  ["two days later a node past its last epoch does not know one the wallet pays for", "goes", "gone", 2 * DAY + 1, epochOver, null, { sponsored: false }],
  ["a node past its last epoch does not know another transaction", "stays", "pending", 9 * DAY, unknownIn({ ...MAINNET, "x-sui-epoch": "1346" }, OTHER_DIGEST)],
  ["a node that does not say its epoch does not know it", "stays", "pending", 9 * DAY, unknownIn(MAINNET)],
  // Astra, 2026-12-31: a node of another chain, in a later epoch, was believed.
  ["a node of another chain, in a later epoch, does not know it", "stays", "pending", 9 * DAY, unknownIn({ "x-sui-chain-id": "69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD", "x-sui-epoch": "1346" })],
  ["a node that does not say its chain, in a later epoch, does not know it", "stays", "pending", 9 * DAY, unknownIn({ "x-sui-epoch": "1346" })],
  ["a node that names an epoch years ahead does not know it", "stays", "pending", 9 * DAY, unknownIn({ ...MAINNET, "x-sui-epoch": "99999999999" })],
  ["it has no last epoch, and Sui does not know it", "stays", "pending", 9 * DAY, epochOver, null, { lastEpoch: null }],
  ["it has no last epoch, and another transaction used up its coins", "goes", "failed", 5_000, epochOver, {}, { lastEpoch: null }],
  ["an older page kept it without its last epoch, and the node is two days on", "stays", "pending", 9 * DAY, daysOn(2), null, { lastEpoch: undefined }],
  ["an older page kept it without its last epoch, and the node does not say its time", "stays", "pending", 9 * DAY, unknown, null, { lastEpoch: undefined }],
  ["an older page kept it without its last epoch, and the node is three days on", "goes", "gone", 3 * DAY + 1, daysOn(3), null, { lastEpoch: undefined }],
  ["an older page kept it without its last epoch, the node is three days on, and this device is not", "stays", "pending", DAY, daysOn(3), null, { lastEpoch: undefined }],
  // Astra, 2026-12-31: with a device clock days slow, a fresh trade was days old at once.
  ["an older page kept it without its last epoch, on a device four days slow", "stays", "pending", 5_000, daysOn(4), null, { lastEpoch: undefined }],
  // Astra, 2026-12-31: one that was written down and never sent, because the page went away in between, stayed open for good.
  ...[null, undefined].flatMap((lastEpoch) => ([
    ["the node is two days on", "goes", "gone", 2 * DAY + 1, daysOn(2)],
    ["the node is not", "stays", "pending", 2 * DAY + 1, daysOn(1)],
    ["this device is not", "stays", "pending", 2 * DAY, daysOn(2)],
    ["a node of another chain is", "stays", "pending", 2 * DAY + 1, unknownIn({ "x-sui-chain-id": "69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD", "x-sui-timestamp-ms": String(NOW + 9 * DAY) })],
    ["the look gets no answer", "stays", "pending", 2 * DAY + 1, lost],
  ] as const).map(([what, record, now, after, read]) => [`the wallet pays, its last epoch is ${lastEpoch === null ? "none" : "not known"}, and ${what}`, record, now, after, read, null, { lastEpoch, sponsored: false }] as const)),
  ["Sui does not know it, and another transaction used up its coins", "goes", "failed", 5_000, unknown, {}],
  // Astra, 2026-12-31: the answer about the later transaction was this very trade's, which had landed.
  ["its coins moved on, and the answer about that is this trade's own", "stays", "pending", 5_000, unknown, { digest: SENT.digest }],
  ["its coins moved on, and the answer about that is a third transaction's", "stays", "pending", 5_000, unknown, { digest: "third" }],
  ["its coins moved on in a transaction no checkpoint holds yet", "stays", "pending", 5_000, unknown, { checkpoint: null }],
  ["its coins moved on in a transaction that does not say its checkpoint", "stays", "pending", 5_000, unknown, { checkpoint: undefined }],
  ["its coins moved on, and the answer about that names this trade", "stays", "pending", 5_000, unknown, { outer: SENT.digest }],
  ["its coins moved on, and the answer about that contradicts itself", "stays", "pending", 5_000, unknown, { success: false }],
  ["Sui answers with another transaction around its effects", "stays", "pending", 5_000, async () => ({ Transaction: { ...(await shown(SENT.digest, true)()).Transaction, digest: OTHER_DIGEST } })],
  ["its coins moved on after it, at a later version", "stays", "pending", 5_000, unknown, { version: "8" }],
  ["the clock was set back since", "stays", "pending", -3_600_000, unknown],
];

for (const [what, record, now, after, read, usedUp, kept] of LOOKS) test(`looked for later, ${what}: the record ${record}`, async (t) => {
  afterwards(t);
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const sent = { ...SENT, ...kept };
  saveSentTrade(ME, sent);
  t.mock.timers.setTime(NOW + after);
  const client = { core: {
    getTransaction: async ({ digest }: { digest: string }) => digest === SENT.digest ? read()
      : { $kind: "Transaction", Transaction: { digest: usedUp?.outer ?? digest, checkpoint: usedUp && "checkpoint" in usedUp ? usedUp.checkpoint : "101", effects: { status: { success: usedUp?.success ?? true }, transactionDigest: usedUp?.digest ?? digest, changedObjects: [{ objectId: SENT.objects[0]!.id, inputVersion: usedUp?.version ?? "7" }] } } },
    getObject: async () => ({ object: { version: usedUp ? "8" : "7", previousTransaction: OTHER_DIGEST } }),
  } } as unknown as ClientWithCoreApi;
  assert.equal(await sentTradeCheck(client, ME, sent, () => {})(), now);
  assert.equal(sentTrades(ME).length, record === "stays" ? 1 : 0);
});

// Astra, 2026-12-31: asked a moment before the fifteen minutes were over and answered a moment after, one answer that contradicts itself freed Quick Buy.
test("a node asked before a trade's last moment does not end it, however late it answers", async (t) => {
  afterwards(t);
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  saveSentTrade(ME, SENT);
  const client = { core: {
    getTransaction: async () => { t.mock.timers.setTime(Date.now() + 2); return epochOver(); },
    getObject: async () => ({ object: { version: "7", previousTransaction: OTHER_DIGEST } }),
  } } as unknown as ClientWithCoreApi;
  const look = () => sentTradeCheck(client, ME, SENT, () => {})();
  t.mock.timers.setTime(NOW + 15 * 60_000 - 1);
  assert.deepEqual([await look(), sentTrades(ME).length], ["pending", 1]);
  assert.deepEqual([await look(), sentTrades(ME).length], ["gone", 0]);
});

/** Limit and DCA, and the swap before one, are sent to Sui by the page (`sendOpenTrade`). */
const ORDERS: readonly (readonly [what: string, record: "goes" | "stays", send: () => Promise<SentAnswer>])[] = [
  ["Sui takes it", "goes", async () => ({ Transaction: { digest: "order" } })],
  ["Sui says that it failed", "goes", async () => ({ FailedTransaction: { digest: "order" } })],
  ["the connection is lost", "stays", async () => lost()],
  ["Sui never answers", "stays", never],
  ["an answer about another transaction", "stays", async () => ({ Transaction: { digest: "another" } })],
  ["an answer about nothing", "stays", async () => ({})],
];

for (const [what, record, send] of ORDERS) test(`an order, ${what}: the record ${record}`, async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW });
  const place = { coin: `0x2::order_${ORDERS.findIndex((row) => row[0] === what)}::ORDER`, address: ME };
  const during: number[] = [];
  const sent = sendOpenTrade([place], { digest: "order", side: "buy" }, () => { during.push(leftOpen(place).length); return send(); });
  const took = await pass(t, sent);
  await sent.then(() => assert.equal(record, "goes"), () => assert.equal(record, "stays"));
  assert.deepEqual([during, leftOpen(place).length], [[1], record === "stays" ? 1 : 0], "it is there before the request leaves");
  assert.ok(took <= 16_000);
});

test("the record of a trade is there before the request that sends it, and its 30 seconds start then", async (t) => {
  afterwards(t);
  let then: readonly SentTrade[] = [];
  await press(t, { execute: [() => { then = sentTrades(ME); return executed(trade("blast").digest); }], sign: async () => { t.mock.timers.tick(9_000); return "c2lnbmF0dXJl"; } });
  assert.deepEqual(then.map(({ digest, sentAt }) => [digest, sentAt]), [[trade("blast").digest, NOW + 9_000]]);
});

test("X sold for Y is a sell of X and a buy of Y, whichever form asked", async (t) => {
  afterwards(t);
  const both: SentTrade = { ...SENT, coins: [{ side: "buy", coin: fixtureCoinType("BEE"), symbol: "BEE", amount: "" }], also: [{ side: "sell", coin: KSTL }] };
  saveSentTrade(ME, both);
  keepOpenTrade({ coin: "0x2::x::X", address: ME }, { digest: "unrelated", side: "buy", sponsored: true });
  const { result, sends } = await press(t, {});
  assert.deepEqual([result.status, sends], ["refused", 0]);
});

test("a trade kept for a coin and its curve is over in both at once, whichever form hears of its end", async () => {
  // Astra, 2026-12-31: the curve's copy stayed, no form told of it, and every next Buy was refused until a reload.
  const places = ["0x2::twice::TWICE", normalizeSuiAddress("0x1a")].map((coin) => ({ coin, address: ME }));
  for (const [heard, other] of [places, [...places].reverse()]) {
    await assert.rejects(sendOpenTrade(places, { digest: "twice", side: "buy" }, async () => lost()));
    assert.deepEqual(places.map((place) => leftOpen(place).length), [1, 1]);
    assert.equal(dropOpenTrade(heard!, "twice", "confirmed"), true);
    assert.equal(leftOpen(other!).length, 0);
    await refuseRepeat(other!, "buy");
  }
});
