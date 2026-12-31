import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { bcs } from "@mysten/sui/bcs";
import { Transaction } from "@mysten/sui/transactions";
import type { Pool } from "pg";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import { createPresaleDeploymentGate } from "@blast/core/modules/presale/deployment/service.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialRequestContext } from "@blast/server/modules/social/route-kit/route.ts";
import { KeyedSponsorRefusal, PostgresSponsorReservations } from "@blast/server/modules/sponsor/reservations.ts";
import { createSponsorService } from "@blast/server/modules/sponsor/service.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { fixtureChainNode, SUI_MAINNET_CHAIN_IDENTIFIER } from "../../../../../core/test/fixtures/modules/presale/deployment/fixtures.ts";
import { kindOf } from "../../../../../core/test/fixtures/modules/sponsor/fixtures.ts";
import { CAP, CLOCK, DID, fixtureChain, identity, MemoryLimiter, SPONSOR } from "../../../../test/fixtures/modules/sponsor/route-fixtures.ts";

import { claimWithdrawal, releaseWithdrawal, WITHDRAWAL_CLAIM_MS } from "./claims.ts";

const url = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const NOW = CLOCK.getTime();
const WALLET = `0x${"5e".repeat(32)}`;
const HASH = "a".repeat(64);
const DETAILS = JSON.stringify({ chain: "base", amount: "1000000" });

const refused = (error: unknown) => error instanceof SocialRouteError && error.code === "bridge_unavailable";

/** A disposable database with one account, reached as `blast_web`. */
async function withAccount(run: (fixture: Readonly<{ context: SocialRequestContext; web: Pool }>) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 1 });
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "withdrawal-claims-test");
  const accountId = randomUUID();
  const context = {
    account: { account_id: accountId },
    transaction: (operation, options) =>
      withTransaction(web, (transaction) => operation(transaction.forModule("social"), transaction), options),
  } as SocialRequestContext;
  try {
    await admin.query("INSERT INTO social_accounts (account_id, sui_address, callsign) VALUES ($1, $2, 'claims_test')", [accountId, WALLET]);
    await run({ context, web });
  } finally {
    await web.end();
    await admin.end();
    await database.drop();
  }
}

/** The withdrawal id is also the sponsor's reservation id, so one key owning one id is what stops a retry from paying twice. */
test("one key owns one withdrawal", { skip: !url }, async (t) => {
  await withAccount(async ({ context }) => {
    await t.test("two requests at once: one owns the key, the other waits", async () => {
      const key = randomUUID();
      const outcomes = await Promise.allSettled([claimWithdrawal(context, key, HASH, NOW, DETAILS), claimWithdrawal(context, key, HASH, NOW, DETAILS)]);
      assert.deepEqual(outcomes.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
      const lost = outcomes.find((outcome) => outcome.status === "rejected");
      assert.ok(lost?.status === "rejected" && refused(lost.reason));
    });

    await t.test("a dead owner's lease passes on with the same withdrawal id", async () => {
      const key = randomUUID();
      const first = await claimWithdrawal(context, key, HASH, NOW, DETAILS);
      await assert.rejects(claimWithdrawal(context, key, HASH, NOW + WITHDRAWAL_CLAIM_MS - 1, DETAILS), refused);
      const next = await claimWithdrawal(context, key, HASH, NOW + WITHDRAWAL_CLAIM_MS, DETAILS);
      assert.equal(next.withdrawal_id, first.withdrawal_id);
      assert.notEqual(next.owner_token, first.owner_token);

      // The old owner waking up cannot release the new owner's lease.
      await releaseWithdrawal(context, first, NOW + WITHDRAWAL_CLAIM_MS);
      await assert.rejects(claimWithdrawal(context, key, HASH, NOW + WITHDRAWAL_CLAIM_MS + 1, DETAILS), refused);
    });

    await t.test("a released key is free at once, but never for different terms", async () => {
      const key = randomUUID();
      const first = await claimWithdrawal(context, key, HASH, NOW, DETAILS);
      await releaseWithdrawal(context, first, NOW + 1);
      await assert.rejects(claimWithdrawal(context, key, "b".repeat(64), NOW + 1, DETAILS), refused);
      assert.equal((await claimWithdrawal(context, key, HASH, NOW + 1, DETAILS)).withdrawal_id, first.withdrawal_id);
    });
  });
});

/** The sponsor's own rows, in Postgres: a lost reply is answered from them, without a second reservation or a second count. */
test("a claimed withdrawal is sponsored once, and refused once", { skip: !url }, async (t) => {
  await withAccount(async ({ context, web }) => {
    const limits = new MemoryLimiter();
    const sponsor = createSponsorService({
      deployment: createPresaleDeploymentGate({ environment: identity(), node: async () => fixtureChainNode(SUI_MAINNET_CHAIN_IDENTIFIER) }),
      wallets: { require: async () => WALLET },
      chain: fixtureChain().chain,
      reservations: new PostgresSponsorReservations(web),
      executions: { today: async () => ({ allowed: true }) },
      config: () => ({ sponsorAddress: SPONSOR, maxGasMist: CAP, swapTargets: [], tradeFee: () => null }),
      clock: () => new Date(CLOCK),
      limits,
    });
    const send = new Transaction();
    send.transferObjects([send.splitCoins(send.gas, [0n])[0]!], WALLET);
    const kindBytes = bcs.TransactionKind.serialize(await kindOf(send, { sender: WALLET })).toBytes();
    const request = async () => ({
      caller: { kind: "privy" as const, did: DID }, intent: "bridge_out" as const, presaleId: null, sender: WALLET, kindBytes,
      ip: "198.51.100.4", validBeforeMs: NOW + 60_000,
      reservationId: (await claimWithdrawal(context, randomUUID(), HASH, NOW, DETAILS)).withdrawal_id,
    });
    const stored = async (id: string) =>
      (await web.query("SELECT id::text, intent, state FROM presale_sponsor_reservations WHERE id = $1", [id])).rows;

    await t.test("a retry gets the first bytes back", async () => {
      const ask = await request();
      const first = await sponsor.sponsorBridgeOut(ask);
      const counted = [...limits.calls];
      assert.deepEqual(await sponsor.sponsorBridgeOut(ask), first);
      assert.deepEqual(await sponsor.recoverBridgeOut({ reservationId: ask.reservationId, accountKey: DID, sender: WALLET }), first);
      assert.deepEqual(await stored(ask.reservationId), [{ id: ask.reservationId, intent: "bridge_out", state: "reserved" }]);
      assert.deepEqual(limits.calls, counted);
    });

    await t.test("a daily refusal stored before the limits were removed stays refused", async () => {
      const ask = await request();
      const store = new PostgresSponsorReservations(web);
      await store.beginBudgetAttempt(ask.reservationId, CLOCK);
      await store.refuseBudgetAttempt(ask.reservationId, "mayan_bridge_out_global_daily", CLOCK);
      const full = (error: unknown) => error instanceof KeyedSponsorRefusal && error.reason === "mayan_bridge_out_global_daily";
      await assert.rejects(sponsor.sponsorBridgeOut(ask), full);
      assert.deepEqual(await stored(ask.reservationId), []);
    });

    await t.test("sends count in no daily budget, but a third unsigned one waits", async () => {
      await sponsor.sponsorBridgeOut(await request());
      const third = await request();
      await assert.rejects(sponsor.sponsorBridgeOut(third), { code: "budget_exceeded" });
      assert.deepEqual(await stored(third.reservationId), []);
      assert.deepEqual(limits.calls, []);
    });
  });
});
