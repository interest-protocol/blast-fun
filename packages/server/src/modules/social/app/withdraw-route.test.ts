import assert from "node:assert/strict";
import test from "node:test";
import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { tradeEnd } from "@blast/core/modules/sponsor/app-contracts.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { evaluateWithdrawPolicy } from "@blast/core/modules/sponsor/policy.ts";
import type { SponsorKindRequest } from "@blast/server/modules/sponsor/service.ts";

import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { APP_ACCOUNT_ID, appKit, appRequest } from "../../../../test/fixtures/modules/social/app-kit.ts";
import { createSocialAppWithdrawRoutes } from "./withdraw-route.ts";

const SENDER = `0x${"1a".repeat(32)}`;
const RECIPIENT = `0x${"a3".repeat(32)}`;
/** 0x2 written out: an address of Sui itself, and nobody's wallet. */
const SYSTEM = `0x${"2".padStart(64, "0")}`;
const REQUEST = "0d2c4ab1-6c6f-4c1e-9d2a-7a1b2c3d4e5f";
const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const NOW = 1_790_000_000_000;
const sui = { request_id: REQUEST, coin_type: SUI_COIN_TYPE, amount: "100000000", recipient: RECIPIENT };

function fullData(kind: Uint8Array, sender = SENDER): Uint8Array {
  return bcs.TransactionData.serialize({ V1: {
    kind: bcs.TransactionKind.parse(kind), sender,
    gasData: { payment: [], owner: `0x${"5b".repeat(32)}`, price: "1000", budget: "2000000" }, expiration: { None: true },
  } }).toBytes();
}

function harness(options: { balance?: string; row?: Record<string, unknown>; wallet?: string | null; sponsorError?: Error; execute?: () => Promise<unknown> } = {}) {
  const reserved: SponsorKindRequest[] = [];
  const executed: Uint8Array[] = [];
  const balance = options.balance ?? "1000000000";
  const client = { core: {
    resolveTransactionPlugin: () => undefined,
    getCurrentSystemState: async () => ({ systemState: { epoch: "100" } }),
    getChainIdentifier: async () => ({ chainIdentifier: DIGEST }),
    getBalance: async ({ coinType }: { coinType: string }) => ({ balance: { coinType, balance, coinBalance: balance, addressBalance: "0" } }),
    listCoins: async ({ coinType }: { coinType: string }) => ({
      objects: [{ objectId: `0x${"d0".repeat(32)}`, version: "11", digest: DIGEST, balance, type: `0x2::coin::Coin<${coinType}>` }],
      hasNextPage: false, cursor: null,
    }),
    executeTransaction: async ({ transaction }: { transaction: Uint8Array }) => {
      executed.push(transaction);
      return options.execute ? options.execute() : { $kind: "Transaction" };
    },
  } } as unknown as ClientWithCoreApi;
  const routes = createSocialAppWithdrawRoutes({
    kit: appKit({ walletAddress: SENDER }), client: () => client,
    now: () => NOW,
    findWallet: async () => (options.wallet === undefined ? SENDER : options.wallet),
    database: () => ({ read: async () => ({ rows: options.row ? [options.row] : [] }) }) as unknown as ReadableDatabase,
    sponsor: () => ({ sponsor: async (request) => {
      reserved.push(request);
      if (options.sponsorError) throw options.sponsorError;
      return { reservation_id: "6f1a5c2e-1111-4222-8333-944445555666", transaction_bytes: toBase64(fullData(request.kindBytes)), sponsor_signature: "", expires_at_ms: NOW + 110_000, gas_budget: "2000000" };
    } }),
  });
  const withdraw = async (body: unknown) => {
    const answer = await routes.withdraw(appRequest("POST", "app-wallet/withdraw", body), testClient());
    return { status: answer.status, body: await answer.json() };
  };
  const send = async (body: unknown) => {
    const answer = await routes.send(appRequest("POST", "app-wallet/send", body), testClient());
    return { status: answer.status, body: await answer.json() };
  };
  return { withdraw, send, reserved, executed };
}

test("a coin withdrawal is built on Blast's gas and passes the sponsor's own withdrawal rules", async () => {
  const { withdraw, reserved } = harness();
  const answer = await withdraw(sui);
  assert.equal(answer.status, 200);
  assert.equal(reserved.length, 1);
  assert.equal(reserved[0].intent, "withdraw");
  assert.equal(reserved[0].sender, SENDER);
  const kind = bcs.TransactionKind.parse(reserved[0].kindBytes);
  assert.deepEqual(evaluateWithdrawPolicy({ kind, sender: SENDER }), { allowed: true });
  const bytes = Buffer.from(answer.body.transaction_bytes, "base64");
  const { commands } = bcs.TransactionData.parse(bytes).V1!.kind.ProgrammableTransaction!;
  const named = commands.find(({ MoveCall: call }) => call?.function === "value")?.MoveCall;
  assert.deepEqual(named?.typeArguments, [sui.coin_type], "the phone reads which coin leaves");
  assert.deepEqual(named?.arguments, commands.at(-4)!.TransferObjects!.objects);
  assert.equal(tradeEnd(kind, 1)?.endMs, NOW + 150_000, "it runs within 2.5 minutes or never");
  assert.equal(answer.body.digest, TransactionDataBuilder.getDigestFromBytes(bytes));
  assert.equal(answer.body.expires_at_ms, NOW + 110_000);
});

test("a USDC withdrawal needs no gas and takes no reservation", async (t) => {
  const { withdraw, reserved } = harness();
  t.mock.method(Transaction.prototype, "build", async function (this: Transaction) {
    const data = this.getData();
    assert.equal(data.sender, SENDER);
    assert.equal(data.gasData.budget, "0");
    assert.equal(data.expiration?.ValidDuring?.maxEpoch, "101");
    return fullData(bcs.TransactionKind.serialize({ ProgrammableTransaction: { inputs: [], commands: [] } }).toBytes());
  });
  const usdc = { ...sui, coin_type: USDC_COIN_TYPE, amount: "10000" };
  const answer = await withdraw(usdc);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.reservation_id, null);
  assert.equal(answer.body.expires_at_ms, null, "it can land for two days, so no time makes a second one safe");
  assert.equal(reserved.length, 0);
  assert.equal((await withdraw({ ...usdc, amount: "9999" })).body.error.code, "invalid_amount");
});

test("a withdrawal that may already be sent is never built again", async () => {
  const row = {
    request_id: REQUEST, account_id: APP_ACCOUNT_ID, sender: SENDER, recipient: RECIPIENT, coin_type: SUI_COIN_TYPE, amount: "100000000",
    fee: "sponsored", status: "submitted", digest: DIGEST, failure: null, created_ms: "1", settled_ms: null,
  };
  const sent = harness({ row });
  const conflict = await sent.withdraw(sui);
  assert.deepEqual([conflict.status, conflict.body.error.code, conflict.body.error.transfer.digest], [409, "transfer_conflict", DIGEST]);
  const system = await harness({ row: { ...row, recipient: SYSTEM } }).withdraw({ ...sui, recipient: SYSTEM });
  assert.deepEqual([system.status, system.body.error.transfer?.digest], [409, DIGEST], "its digest is told before its recipient is judged");
  const other = await harness({ row: { ...row, account_id: "00000000-0000-4000-8000-000000000002" } }).withdraw(sui);
  assert.deepEqual([other.status, other.body.error.code, other.body.error.transfer], [404, "not_found", undefined]);
  assert.equal(sent.reserved.length, 0);
  assert.equal((await harness({ row: { ...row, status: "pending", digest: null } }).withdraw(sui)).status, 200, "recorded but never signed");
  const changed = await harness({ row: { ...row, status: "pending", digest: null, amount: "5" } }).withdraw(sui);
  assert.equal(changed.body.error.code, "transfer_conflict", "the same id cannot name another amount");
});

test("each refusal says why, before anything is signed", async () => {
  for (const [options, body, expected] of [
    [{ balance: "1" }, sui, [409, "insufficient_balance"]],
    [{ wallet: null }, sui, [409, "blast_wallet_missing"]],
    [{}, { ...sui, recipient: SENDER }, [422, "invalid_recipient"]],
    [{}, { ...sui, recipient: `0x${"0".repeat(64)}` }, [422, "invalid_recipient"]],
    [{}, { ...sui, recipient: SYSTEM }, [422, "invalid_recipient"]],
    [{}, { ...sui, coin_type: USDC_COIN_TYPE, recipient: SYSTEM }, [422, "invalid_recipient"]],
    [{}, { ...sui, amount: "0" }, [400, "invalid_request"]],
    [{}, { ...sui, recipient: "0x1" }, [400, "invalid_request"]],
    [{ sponsorError: new PresaleRouteError("budget_exceeded", { extra: { reason: "open_reservations" }, retryAfterSeconds: 60 }) }, sui, [429, "rate_limited"]],
    [{ sponsorError: new PresaleRouteError("dry_run_failed", { extra: { move_abort: null, reason: "external_abort" } }) }, sui, [422, "dry_run_failed"]],
    [{ sponsorError: new Error("private detail") }, sui, [503, "service_unavailable"]],
  ] as const) {
    const { withdraw, reserved } = harness(options);
    const answer = await withdraw(body);
    assert.deepEqual([answer.status, answer.body.error.code], expected);
    if (expected[1] === "invalid_recipient") assert.equal(reserved.length, 0);
    assert.doesNotMatch(JSON.stringify(answer.body), /private detail/);
  }
});

test("sending relays only the caller's own transaction, and an unanswered send stays unknown", async () => {
  const kind = bcs.TransactionKind.serialize({ ProgrammableTransaction: { inputs: [], commands: [] } }).toBytes();
  const mine = { transaction_bytes: toBase64(fullData(kind)), signature: "AAAA" };
  const digest = TransactionDataBuilder.getDigestFromBytes(fullData(kind));
  const good = harness();
  assert.deepEqual(await good.send(mine), { status: 200, body: { digest, outcome: "success" } });
  assert.deepEqual((await harness({ execute: async () => ({ $kind: "FailedTransaction" }) }).send(mine)).body, { digest, outcome: "failure" });
  assert.deepEqual((await harness({ execute: async () => { throw new Error("timeout"); } }).send(mine)).body, { digest, outcome: "unknown" });

  const foreign = await good.send({ ...mine, transaction_bytes: toBase64(fullData(kind, RECIPIENT)) });
  assert.deepEqual([foreign.status, foreign.body.error.code], [400, "invalid_request"]);
  assert.equal(good.executed.length, 1);
});
