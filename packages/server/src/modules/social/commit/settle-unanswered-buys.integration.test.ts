import assert from "node:assert/strict";
import test from "node:test";

import { createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { trackRequestWork } from "@blast/server/lib/request-work.ts";
import { createPresaleOutcomeRecorder } from "@blast/server/modules/presale/outcomes/recorder.ts";
import { PostgresPresaleOutcomeStore } from "@blast/server/modules/presale/outcomes/repository.ts";
import { chainPayment } from "@blast/server/modules/social/promotions/chain-payment.ts";
import { PostgresSponsorExecutions } from "@blast/server/modules/sponsor/executions.ts";
import { PAYMENT_SETTLES_WITHIN_MS, readUnansweredBuys } from "@blast/server/modules/sponsor/unanswered-buys.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";

import { settleUnansweredBuys } from "./settle-unanswered-buys.ts";

const url = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const BUYER = `0x${"a1".repeat(32)}`;
const SALE = `0x${"c3".repeat(32)}`;
/** What Sui said of a reservation in these states. */
const EFFECTS: Partial<Record<string, "success" | "failure">> = { executed: "success", failed_execution: "failure" };
const OTHER_SALE = `0x${"d5".repeat(32)}`;

type Node = "answers" | "down" | "no checkpoint yet";
/** One attempt of the real recorder, against a node that has every buy, and Privy's word on whose wallet it is. */
function recorderOf(pool: ReturnType<typeof createRuntimePool>, given: Readonly<{ node?: () => Node; wallet?: (did: string) => Promise<string | null> }> = {}) {
  const recorder = createPresaleOutcomeRecorder({
    store: new PostgresPresaleOutcomeStore(pool), embeddedWallet: given.wallet ?? (async () => BUYER),
    verify: async ({ txDigest }) => {
      const node = given.node?.() ?? "answers";
      if (node === "down") return { status: "unavailable", reason: "node-unavailable" };
      if (node === "no checkpoint yet") return { status: "refused", reason: "not-checkpointed" };
      return { status: "verified", senderWallet: BUYER, completion: { status: "completed", txDigest, eventSeq: 0, checkpoint: 41, completedAt: "2026-12-23T12:00:00.000Z" } };
    },
  });
  return (buy: Readonly<{ presaleId: string; txDigest: string; privyDid: string | null }>) => recorder.record({ ...buy, visitorId: null });
}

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
    pool, clock: () => now, dice: () => 0,
    ask: (request) => chainPayment(request, async (digest) => (has.includes(digest) ? { digest, status: "success", gasUsed: 1n } : { missingAtMs: now.getTime() }), async () => neverRuns),
    record: async (buy) => { recorded.push(await trackRequestWork(Promise.resolve(buy))); return recorderOf(pool)(buy); },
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

test("regression: a buy leaves the history as failed only when it can't run any more, and never by the time that went by", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const pool = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "ended-buys-test");
  const pressedAt = new Date("2026-12-23T12:00:00.000Z");
  const later = (ms: number) => new Date(pressedAt.getTime() + ms);
  const day = 86_400_000;
  const [account, buyer] = ["00000000-0000-4000-8000-0000000000a1", "did:privy:ended"];
  const buys = {
    declined: ["8vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3", "reserved"], paused: ["7vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3", "reserved"],
    sent: ["3gmPJnd5q8cBeVnPCrjvbnTZWFmHg9ZkkPxnhzd6EjUu", "unconfirmed"], dead: ["4gmPJnd5q8cBeVnPCrjvbnTZWFmHg9ZkkPxnhzd6EjUu", "unconfirmed"],
    stopped: ["5vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3", "failed_execution"], landed: ["6vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3", "executed"],
    unreserved: ["FsMBsvGs7J1dcVsTnWnwh3iPHaDPF8QnXKvz6E9pADKL", null],
    // Sent, and called expired by the time that went by, as the server did before #1913.
    guessed: ["2gmPJnd5q8cBeVnPCrjvbnTZWFmHg9ZkkPxnhzd6EjUu", "expired"], guessedLanded: ["9gmPJnd5q8cBeVnPCrjvbnTZWFmHg9ZkkPxnhzd6EjUu", "expired"],
    guessedStopped: ["8gmPJnd5q8cBeVnPCrjvbnTZWFmHg9ZkkPxnhzd6EjUu", "expired"],
    // The same, and the worker has counted it since.
    guessedCounted: ["7gmPJnd5q8cBeVnPCrjvbnTZWFmHg9ZkkPxnhzd6EjUu", "expired"],
    // Proved dead by a server that stopped before it said so in the history.
    provedBefore: ["6gmPJnd5q8cBeVnPCrjvbnTZWFmHg9ZkkPxnhzd6EjUu", "expired"],
  } as const;
  const names = new Map(Object.entries(buys).map(([name, [digest]]) => [digest as string, name]));
  const provedDead = new Set<string>();
  const ran = new Map<string, "success" | "failure">();
  const recorded: string[] = [];
  let asked: string[] = [];
  let askedForOthers = 0;
  const find = (now: Date) => async (digest: string) => (ran.has(digest) ? { digest, status: ran.get(digest)!, gasUsed: 1n } : { missingAtMs: now.getTime() });
  const pass = (now: Date, dice = 0) => {
    asked = [];
    askedForOthers = 0;
    return settleUnansweredBuys({
      pool, clock: () => now, dice: () => dice,
      record: async (buy) => { recorded.push(names.get(buy.txDigest)!); return recorderOf(pool)(buy); },
      ask: (request) => {
        asked.push(names.get(request.reservation.digest)!);
        return chainPayment(request, find(now), async ({ digest }) => provedDead.has(digest));
      },
      find: (digest) => { askedForOthers++; assert.equal(names.get(digest), "unreserved"); return find(now)(digest); },
    });
  };
  const history = async () => Object.fromEntries((await pool.query("SELECT digest, state, failure_code FROM social_transactions")).rows.map((row) => [names.get(row.digest), row.failure_code ?? row.state]));
  const open = { declined: "submitted", paused: "submitted", sent: "submitted", dead: "submitted", landed: "submitted", unreserved: "submitted", guessed: "submitted", guessedLanded: "submitted", guessedStopped: "submitted", guessedCounted: "confirmed" };
  try {
    await pool.query("INSERT INTO social_accounts (account_id, privy_did, callsign) VALUES ($1, $2, 'ended_buyer')", [account, buyer]);
    for (const [digest, state] of Object.values(buys)) {
      await pool.query("INSERT INTO social_intents (tx_digest, account_id, action, presale_id, registered_at) VALUES ($1, $2, 'commit', $3, $4)", [digest, account, SALE, pressedAt]);
      await pool.query(
        `INSERT INTO social_transactions (tx_id, account_id, kind, state, digest, presale_id, idempotency_key, created_at_ms)
         VALUES (gen_random_uuid(), $1, 'commit', 'submitted', $2, $3, 'commit:' || $2, $4)`, [account, digest, SALE, pressedAt.getTime()]);
      const effects = state === null ? undefined : EFFECTS[state];
      if (state) {
        await pool.query(
          `INSERT INTO presale_sponsor_reservations
             (privy_did, sender, presale_id, intent, gas_budget, expires_at, pool_deadline, state, tx_bytes, digest, submitted_at, completed_at, effects_status, gas_used)
           VALUES ($1, $2, $3, 'commit', 1000, $4, $4, $5, '\\x00'::bytea, $6, $7, $8, $9, $10)`,
          [buyer, BUYER, SALE, later(120_000), state, digest, state === "reserved" ? null : pressedAt, effects && pressedAt, effects, effects && 1],
        );
      }
    }
    await pool.query("UPDATE social_transactions SET state = 'confirmed', settled_at_ms = created_at_ms WHERE digest = $1", [buys.guessedCounted[0]]);
    await pool.query("UPDATE social_intents SET status = 'applied', resolved_at = now() WHERE tx_digest = $1", [buys.guessedCounted[0]]);
    await pool.query("UPDATE presale_sponsor_reservations SET never_runs_at = $2 WHERE digest = $1", [buys.provedBefore[0], later(170_000)]);
    await pass(later(170_000));
    const stopped = { stopped: "execution_failed", provedBefore: "expired" };
    assert.deepEqual(await history(), { ...open, ...stopped }, "another server's clock may still let the unsent ones go");

    await pass(later(180_000));
    const ended = { ...open, ...stopped, declined: "expired", paused: "expired" };
    assert.deepEqual(await history(), ended);
    // A server read its clock in time, stood still, and goes on now.
    const { rows: [paused] } = await pool.query("SELECT id::text FROM presale_sponsor_reservations WHERE digest = $1", [buys.paused[0]]);
    assert.equal(await new PostgresSponsorExecutions(pool).submit(paused.id, buyer, later(119_000)), false, "what the history calls failed can't be sent any more");

    await pass(later(6 * day));
    assert.deepEqual(await history(), ended, "days that went by prove nothing");
    assert.deepEqual(asked.sort(), ["dead", "guessed", "guessedCounted", "guessedLanded", "guessedStopped", "sent"]);
    // One dice in 24 looks a day back.
    for (const [dice, age, count] of [[0.05, 1, 0], [0.04, 1, 6], [1, 1 / 24, 6]] as const) {
      await pass(later(120_000 + age * day - 1 + (count === 0 ? 1 : 0)), dice);
      assert.equal(asked.length, count, `a buy ${age} days past its time, dice ${dice}`);
    }

    for (const buy of [buys.dead, buys.guessed]) provedDead.add(buy[0]);
    ran.set(buys.guessedLanded[0], "success").set(buys.guessedCounted[0], "success").set(buys.guessedStopped[0], "failure");
    await pass(later(10 * day));
    const proved = { ...ended, dead: "expired", guessed: "expired", guessedStopped: "execution_failed" };
    assert.deepEqual(await history(), proved, "the worker confirms the one that landed");
    assert.deepEqual(recorded.sort(), ["guessedCounted", "guessedLanded", "landed"], "each counts for its account, once");
    await pass(later(10 * day + 60_000));
    assert.deepEqual(asked, ["sent"], "what a node has said of one is not asked again");

    // Blast has no signed bytes of this one, so only Sui's word that it failed closes it.
    await pass(later(60 * day));
    assert.deepEqual([await history(), askedForOthers], [proved, 1], "two months unseen prove nothing");
    ran.set(buys.unreserved[0], "success");
    await pass(later(60 * day));
    assert.deepEqual(await history(), proved, "the worker counts it");
    ran.set(buys.unreserved[0], "failure");
    await pass(later(60 * day));
    assert.deepEqual(await history(), { ...proved, unreserved: "execution_failed" });
    await pass(later(60 * day));
    assert.equal(askedForOthers, 0);
  } finally {
    await pool.end();
    await database.drop();
  }
});

test("regression: a buy that landed and counts for nobody is recorded again until it does, and once", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const pool = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "unrecorded-buys-test");
  const landedAt = new Date("2026-12-23T12:00:00.000Z");
  const later = (ms: number) => new Date(landedAt.getTime() + ms);
  const day = 86_400_000;
  const digest = (first: string) => `${first}vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3`;
  const [lost, byWallet, unlinked, others, old, claim, failed] = ["8", "7", "6", "5", "4", "3", "2"].map(digest) as [string, string, string, string, string, string, string];
  const executed = (tx: string, account: string, { intent = "commit", status = "success", at = landedAt }: Readonly<{ intent?: string; status?: string; at?: Date }> = {}) => pool.query(
    `INSERT INTO presale_sponsor_reservations
       (privy_did, sender, presale_id, intent, gas_budget, expires_at, pool_deadline, state, tx_bytes, digest, submitted_at, completed_at, effects_status, gas_used)
     VALUES ($8, $1, $2, $3, 1000, $4, $4, $6, '\\x00'::bytea, $5, $4, $4, $7, 1)`,
    [BUYER, SALE, intent, at, tx, status === "success" ? "executed" : "failed_execution", status, account]);
  let node: Node = "down";
  let privy = false;
  const record = recorderOf(pool, { node: () => node, wallet: async (did) => { if (!privy) throw new Error("Privy is down"); return did === "did:privy:other" ? OTHER_SALE : BUYER; } });
  /** The buys one pass records. */
  const pass = async (now: Date, dice = 0) => {
    const asked: string[] = [];
    await settleUnansweredBuys({ pool, clock: () => now, dice: () => dice, ask: async () => assert.fail("their end is known"), record: (buy) => { asked.push(buy.txDigest); return record(buy); } });
    return asked.sort();
  };
  const counted = async () => Object.fromEntries((await pool.query("SELECT tx_digest, privy_did FROM presale_outcomes")).rows.map((row) => [row.tx_digest, row.privy_did]));
  try {
    await executed(lost, "did:privy:buyer");
    await executed(byWallet, `sui:${BUYER}`);
    await executed(old, "did:privy:buyer", { at: later(-7 * day) });
    await executed(claim, "did:privy:buyer", { intent: "claim" });
    await executed(failed, "did:privy:buyer", { status: "failure" });
    assert.deepEqual(await pass(later(30_000), 1), [], "the request that sent it may still be recording it");
    assert.deepEqual(await pass(later(120_000)), [byWallet, lost]);
    node = "no checkpoint yet";
    assert.deepEqual(await pass(later(180_000)), [byWallet, lost]);
    assert.deepEqual(await counted(), {});
    assert.deepEqual([await pass(later(day), 0.05), await pass(later(day - 1), 0.04)], [[], [byWallet, lost]], "a day on, one pass in 24 asks");

    // Two servers can find them in the same minute, while Privy can't say whose wallet it is.
    node = "answers";
    await Promise.all([pass(later(day)), pass(later(day))]);
    assert.deepEqual(await counted(), { [lost]: null, [byWallet]: null });
    privy = true;
    assert.deepEqual(await pass(later(day)), [lost], "it still counts for no account");
    assert.deepEqual(await counted(), { [lost]: "did:privy:buyer", [byWallet]: null });

    await executed(unlinked, "did:privy:known");
    await executed(others, "did:privy:other");
    await pool.query("INSERT INTO presale_embedded_wallets (privy_did, address) VALUES ('did:privy:known', $1), ('did:privy:other', $2)", [BUYER, OTHER_SALE]);
    assert.deepEqual(await pass(later(day)), [others, unlinked]);
    assert.deepEqual(await counted(), { [lost]: "did:privy:buyer", [byWallet]: null, [unlinked]: "did:privy:known", [others]: null });
    assert.deepEqual(await pass(later(day)), [], "nobody asks again, also not about a wallet known to be someone else's");
  } finally {
    await pool.end();
    await database.drop();
  }
});
