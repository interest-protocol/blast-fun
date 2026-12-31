import assert from "node:assert/strict";
import test from "node:test";

import { createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { chainPayment } from "@blast/server/modules/social/promotions/chain-payment.ts";
import { PostgresPresaleOutcomeStore } from "@blast/server/modules/presale/outcomes/repository.ts";
import { PAYMENT_SETTLES_WITHIN_MS, readUnansweredBuys } from "@blast/server/modules/sponsor/unanswered-buys.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";

import { settleUnansweredBuys } from "./settle-unanswered-buys.ts";

const url = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const BUYER = `0x${"a1".repeat(32)}`;
const SALE = `0x${"c3".repeat(32)}`;
const OTHER_SALE = `0x${"d5".repeat(32)}`;

test("a presale buy whose answer got lost holds back the next one, and settles without its buyer", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const pool = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "settle-unanswered-buys-test");
  const sentAt = new Date("2026-12-23T12:00:00.000Z");
  const later = (ms: number) => new Date(sentAt.getTime() + ms);
  const recorded: unknown[] = [];
  /** One pass of the job at `now`, against a node whose own time is `now` too. */
  const pass = (now: Date, has: readonly string[], neverRuns = false) => settleUnansweredBuys({
    pool, clock: () => now,
    ask: (request) => chainPayment(request, async (digest) => (has.includes(digest) ? { digest, status: "success", gasUsed: 1n } : { missingAtMs: now.getTime() }), async () => neverRuns),
    // A record that fails stops neither the settling nor the other buys: the recorder counts it as lost.
    record: async (buy) => { recorded.push(buy); return { status: "unavailable", reason: "storage-unavailable" }; },
  });
  const sent = (digest: string, accountKey: string, presaleId: string, state: "submitted" | "unconfirmed") => pool.query(
    `INSERT INTO presale_sponsor_reservations
       (privy_did, sender, presale_id, intent, gas_budget, expires_at, pool_deadline, state, tx_bytes, digest, submitted_at)
     VALUES ($1, $2, $3, 'commit', 1000, $4, $4, $5, '\\x00'::bytea, $6, $7)`,
    [accountKey, BUYER, presaleId, later(60_000), state, digest, sentAt],
  );
  const open = async (presaleId: string, now: Date) => (await readUnansweredBuys(pool, BUYER, presaleId, now)).map((buy) => buy.digest);
  const state = async (digest: string) => (await pool.query("SELECT state FROM presale_sponsor_reservations WHERE digest = $1", [digest])).rows[0].state;
  const [landed, byWallet, lost, never] = ["8vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3", "3gmPJnd5q8cBeVnPCrjvbnTZWFmHg9ZkkPxnhzd6EjUu", "FsMBsvGs7J1dcVsTnWnwh3iPHaDPF8QnXKvz6E9pADKL", "5vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3"];
  try {
    await sent(landed, "did:privy:settle-unanswered", SALE, "unconfirmed");
    await sent(byWallet, `sui:${BUYER}`, OTHER_SALE, "submitted");
    await sent(lost, "did:privy:settle-unanswered", SALE, "unconfirmed");
    assert.deepEqual((await open(SALE, later(30_000))).sort(), [landed, lost].sort());
    assert.deepEqual(await open(OTHER_SALE, later(30_000)), [byWallet], "one sale never holds back another");

    await pass(later(30_000), [landed, byWallet]);
    assert.equal(await state(landed), "unconfirmed", "its own request may still be asking");

    await pass(later(120_000), [landed, byWallet]);
    assert.deepEqual([await state(landed), await state(byWallet), await state(lost)], ["executed", "executed", "unconfirmed"]);
    assert.deepEqual(new Set(recorded.map((buy) => JSON.stringify(buy))), new Set([
      JSON.stringify({ presaleId: SALE, txDigest: landed, privyDid: "did:privy:settle-unanswered" }),
      JSON.stringify({ presaleId: OTHER_SALE, txDigest: byWallet, privyDid: null }),
    ]), "both go to the recorder, the wallet's one for no account");
    assert.deepEqual(await open(SALE, later(120_000)), [lost], "this one may still land");

    const over = later(60_000 + PAYMENT_SETTLES_WITHIN_MS + 1);
    assert.deepEqual(await open(SALE, over), [], "the next buy is free to go");
    await pass(over, []);
    assert.equal(await state(lost), "unconfirmed", "its signed bytes can still run, so it is asked about again");
    await pass(later(86_400_000), [lost]);
    assert.equal(await state(lost), "executed");
    assert.equal(recorded.length, 3, "one that landed late counts for its account");

    await sent(never, "did:privy:settle-unanswered", SALE, "unconfirmed");
    await pass(later(3 * 86_400_000), [], true);
    assert.equal(await state(never), "expired");
    assert.equal(recorded.length, 3);
  } finally {
    await pool.end();
    await database.drop();
  }
});

test("regression: a buy that landed and could not be recorded is recorded again until it holds, and once", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const pool = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "record-unrecorded-buys-test");
  const landedAt = new Date("2026-12-23T12:00:00.000Z");
  const later = (ms: number) => new Date(landedAt.getTime() + ms);
  const day = 86_400_000;
  const executed = (digest: string, { intent = "commit", status = "success", at = landedAt }: Readonly<{ intent?: string; status?: string; at?: Date }> = {}) => pool.query(
    `INSERT INTO presale_sponsor_reservations
       (privy_did, sender, presale_id, intent, gas_budget, expires_at, pool_deadline, state, tx_bytes, digest, submitted_at, completed_at, effects_status, gas_used)
     VALUES ('did:privy:unrecorded', $1, $2, $3, 1000, $4, $4, $6, '\\x00'::bytea, $5, $4, $4, $7, 1)`,
    [BUYER, SALE, intent, at, digest, status === "success" ? "executed" : "failed_execution", status],
  );
  const store = new PostgresPresaleOutcomeStore(pool);
  let holds = false;
  const asked: string[] = [];
  const pass = (now: Date) => settleUnansweredBuys({
    pool, clock: () => now, ask: async () => assert.fail("their end is known"),
    record: async ({ presaleId, txDigest, privyDid }) => {
      asked.push(txDigest);
      if (!holds) return { status: "unavailable", reason: "storage-unavailable" };
      const outcome = { presaleId, senderWallet: BUYER, privyDid, sessionVisitorId: null, completion: { txDigest, eventSeq: 0, checkpoint: "41", completedAt: landedAt.toISOString() } };
      return { status: (await store.recordOutcome(outcome as unknown as Parameters<typeof store.recordOutcome>[0])).result };
    },
  });
  const [lost, old, claim, failed] = ["8vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3", "3gmPJnd5q8cBeVnPCrjvbnTZWFmHg9ZkkPxnhzd6EjUu", "FsMBsvGs7J1dcVsTnWnwh3iPHaDPF8QnXKvz6E9pADKL", "5vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3"];
  const recorded = async () => (await pool.query("SELECT tx_digest, privy_did FROM presale_outcomes")).rows;
  try {
    await executed(lost);
    await executed(old, { at: later(-7 * day) });
    await executed(claim, { intent: "claim" });
    await executed(failed, { status: "failure" });
    await pass(later(30_000));
    assert.deepEqual(asked, [], "the request that sent it may still be recording it");
    await pass(later(120_000));
    await pass(later(6 * day));
    assert.deepEqual([asked, await recorded()], [[lost, lost], []], "only that one, for as long as it fails");
    holds = true;
    // Two servers can find it in the same minute.
    await Promise.all([pass(later(6 * day)), pass(later(6 * day))]);
    assert.deepEqual(await recorded(), [{ tx_digest: lost, privy_did: "did:privy:unrecorded" }]);
    asked.length = 0;
    await pass(later(6 * day));
    assert.deepEqual(asked, [], "and nobody asks again");
    const { rows } = await pool.query("SELECT indexdef FROM pg_indexes WHERE indexname = 'presale_sponsor_reservations_executed_buys'");
    assert.equal(rows.length, 1, "the pass reads by its own index");
  } finally {
    await pool.end();
    await database.drop();
  }
});

test("regression: a buy the wallet declined leaves the history within minutes, and one that was sent stays open", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const pool = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "unsent-buys-test");
  const pressedAt = new Date("2026-12-23T12:00:00.000Z");
  const later = (ms: number) => new Date(pressedAt.getTime() + ms);
  const account = "00000000-0000-4000-8000-0000000000a1";
  const [declined, sent, unreserved] = ["8vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3", "3gmPJnd5q8cBeVnPCrjvbnTZWFmHg9ZkkPxnhzd6EjUu", "FsMBsvGs7J1dcVsTnWnwh3iPHaDPF8QnXKvz6E9pADKL"];
  const pass = (now: Date) => settleUnansweredBuys({ pool, clock: () => now, ask: async () => "unknown", record: async () => assert.fail("nothing landed") });
  const history = async () => Object.fromEntries((await pool.query("SELECT digest, state, failure_code FROM social_transactions")).rows.map((row) => [row.digest, row.failure_code ?? row.state]));
  try {
    await pool.query("INSERT INTO social_accounts (account_id, privy_did, callsign) VALUES ($1, 'did:privy:unsent', 'unsent_buyer')", [account]);
    for (const [index, digest] of [declined, sent, unreserved].entries()) {
      await pool.query("INSERT INTO social_intents (tx_digest, account_id, action, presale_id, registered_at) VALUES ($1, $2, 'commit', $3, $4)", [digest, account, SALE, pressedAt]);
      await pool.query(
        `INSERT INTO social_transactions (tx_id, account_id, kind, state, digest, presale_id, idempotency_key, created_at_ms)
         VALUES (gen_random_uuid(), $1, 'commit', 'submitted', $2, $3, 'commit:' || $2, $4)`, [account, digest, SALE, pressedAt.getTime()]);
      if (index < 2) {
        await pool.query(
          `INSERT INTO presale_sponsor_reservations
             (privy_did, sender, presale_id, intent, gas_budget, expires_at, pool_deadline, state, tx_bytes, digest, submitted_at)
           VALUES ('did:privy:unsent', $1, $2, 'commit', 1000, $3, $3, $4, '\\x00'::bytea, $5, $6)`,
          [BUYER, SALE, later(120_000), digest === sent ? "unconfirmed" : "reserved", digest, digest === sent ? pressedAt : null],
        );
      }
    }
    await pass(later(170_000));
    assert.deepEqual(await history(), { [declined]: "submitted", [sent]: "submitted", [unreserved]: "submitted" }, "another server's clock may still let it go");
    await pass(later(180_000));
    assert.deepEqual(await history(), { [declined]: "expired", [sent]: "submitted", [unreserved]: "submitted" });
  } finally {
    await pool.end();
    await database.drop();
  }
});
