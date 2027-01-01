import assert from "node:assert/strict";
import test from "node:test";

import { createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { trackRequestWork } from "@blast/server/lib/request-work.ts";
import { chainPayment } from "@blast/server/modules/social/promotions/chain-payment.ts";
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
  const recorded: { txDigest: string }[] = [];
  const recordedBuys = () => new Set(recorded.map((buy) => buy.txDigest)).size;
  /** One pass of the job at `now`, against a node whose own time is `now` too. */
  const pass = (now: Date, has: readonly string[], neverRuns = false) => settleUnansweredBuys({
    pool, clock: () => now,
    ask: (request) => chainPayment(request, async (digest) => (has.includes(digest) ? { digest, status: "success", gasUsed: 1n } : { missingAtMs: now.getTime() }), async () => neverRuns),
    // A record that fails stops neither the settling nor the other buys: the recorder counts it as lost.
    record: async (buy) => { recorded.push(await trackRequestWork(Promise.resolve(buy))); return { status: "unavailable", reason: "storage-unavailable" }; },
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
    assert.equal(recordedBuys(), 3, "one that landed late counts for its account");

    await sent(never, "did:privy:settle-unanswered", SALE, "unconfirmed");
    await pass(later(3 * 86_400_000), [], true);
    assert.equal(await state(never), "expired");
    assert.equal(recordedBuys(), 3);
  } finally {
    await pool.end();
    await database.drop();
  }
});

test("a presale buy that landed and found no room to be recorded is recorded once, however late, and one still missing after an hour is reported", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const pool = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "record-landed-buys-test");
  const now = new Date("2026-12-23T12:00:00.000Z");
  const DIGESTS = "123456789ABCDEFGHJ".split("").map((letter) => letter.repeat(44));
  let next = 0;
  const landed = async (age: number, over: Readonly<{ account?: string; intent?: string; state?: string; sentBefore?: number }> = {}) => {
    const digest = DIGESTS[next++]!;
    const endedAt = new Date(now.getTime() - age);
    const sentAt = new Date(endedAt.getTime() - (over.sentBefore ?? 2_000));
    await pool.query(
      `INSERT INTO presale_sponsor_reservations
         (privy_did, sender, presale_id, intent, gas_budget, expires_at, pool_deadline, state, tx_bytes, digest, submitted_at, completed_at)
       VALUES ($1, $2, $3, $4, 1000, $5, $5, $6, '\\x00'::bytea, $7, $8, $9)`,
      [over.account ?? "did:privy:rush", BUYER, SALE, over.intent ?? "commit", new Date(sentAt.getTime() + 60_000), over.state ?? "executed", digest, sentAt, endedAt],
    );
    return digest;
  };
  const recorded: { txDigest: string; privyDid: string | null }[] = [];
  let storage = false;
  const pass = async () => {
    recorded.length = 0;
    await settleUnansweredBuys({
      pool, clock: () => now, ask: async () => assert.fail("none of these is unanswered"),
      record: async (buy) => {
        recorded.push(buy);
        if (!storage) return { status: "unavailable", reason: "storage-unavailable" };
        await pool.query(
          `INSERT INTO presale_outcomes (tx_digest, event_seq, presale_id, sender_wallet, checkpoint, completed_at) VALUES ($1, 0, $2, $3, 1, $4)`,
          [buy.txDigest, buy.presaleId, BUYER, now],
        );
        return { status: "recorded" };
      },
    });
    return recorded.map((buy) => buy.txDigest).sort();
  };
  try {
    const reports = async () => (await pool.query("SELECT reason, count::int AS count FROM presale_sponsor_refusal_counts")).rows;
    const fresh = await landed(61_000);
    assert.deepEqual(await pass(), [fresh]);
    assert.deepEqual(await reports(), [], "a minute old is no news");
    const due = [
      fresh,
      await landed(8 * 86_400_000, { account: `sui:${BUYER}` }), // an older release left these behind
      await landed(86 * 86_400_000),
      await landed(2 * 3_600_000, { sentBefore: 8 * 86_400_000 }), // it landed late
    ].sort();
    await landed(30_000); // its own request may still be recording it
    await landed(88 * 86_400_000); // the cleanup would delete its record again
    await landed(120_000, { intent: "claim" });
    await landed(120_000, { state: "failed_execution" });
    assert.deepEqual(await pass(), due);
    assert.deepEqual(recorded.map((buy) => buy.privyDid).sort(), ["did:privy:rush", "did:privy:rush", "did:privy:rush", null].sort(), "the wallet's one for no account");
    assert.deepEqual(await reports(), [{ reason: "execute:unrecorded:commit", count: 1 }], "once a pass, however many they are");
    storage = true;
    assert.deepEqual(await pass(), due, "one that could not be recorded is tried again");
    assert.deepEqual(await pass(), [], "and a recorded one never");
    assert.deepEqual((await reports())[0].count, 1);
  } finally {
    await pool.end();
    await database.drop();
  }
});
