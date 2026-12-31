import type { Pool } from "pg";

import { autocommitRead, autocommitWrite } from "@blast/core/modules/database/transaction.ts";
import { recordPresaleMetric } from "@blast/core/modules/presale/redaction/redaction.ts";
import { databaseFor } from "@blast/core/modules/read-routing/databases.ts";
import { runAsOwnWork } from "@blast/server/lib/request-work.ts";
import type { PresaleOutcomeResult } from "@blast/server/modules/presale/outcomes/recorder.ts";
import { presaleOutcomeRecorder } from "@blast/server/modules/presale/outcomes/runtime.ts";
import { chainPayment } from "@blast/server/modules/social/promotions/chain-payment.ts";
import { privyAccountOf } from "@blast/server/modules/sponsor/caller.ts";
import { PostgresSponsorExecutions } from "@blast/server/modules/sponsor/executions.ts";
import { findPresaleTransaction } from "@blast/server/modules/sponsor/runtime.ts";

/** The rest waits for the next pass; one pass never holds more than this many node calls. */
const BUYS_PER_PASS = 10;
/** Until then the request that sent the buy may still be asking about it itself. */
const SENT_BEFORE_MS = 60_000;
/** Of the buys that landed and count for nobody. */
const RECORDS_PER_PASS = 5;
/** Of the buys Blast paid no gas for. */
const NOT_OURS_PER_PASS = 5;
/** Sui nodes keep a transaction for about two weeks. An older buy is recorded by hand (docs/presale/runbooks/manual-settle-migrate.md). */
const RECORDED_WITHIN_MS = 7 * 86_400_000;
/** A buy past its time for less than this is asked about in every pass; an older one ever less often. */
const ASKED_EVERY_PASS_MS = 60 * 60_000;
/** The rows one statement of a pass changes at most. */
const CLOSED_PER_PASS = 100;
/** The commits whose end their account's history doesn't know. The worker keeps their intent until it does. */
const OPEN_COMMITS = `social_intents i JOIN social_transactions t
          ON t.account_id = i.account_id AND t.idempotency_key = 'commit:' || i.tx_digest AND t.state = 'submitted'`;
const IS_COMMIT = "i.status = 'pending' AND i.action = 'commit'";

type LandedBuy = Readonly<{ presaleId: string; txDigest: string; privyDid: string | null }>;
type UnansweredBuy = Readonly<{ id: string; presaleId: string; accountKey: string; digest: string; txBytes: Uint8Array; expiresAt: Date }>;

/** How far back a pass looks (`readUnanswered`). */
const lookBackMs = (dice: number): number => ASKED_EVERY_PASS_MS / Math.max(dice, 1e-5);

/**
 * In random order, so buys no node can answer for never keep the rest waiting, and the servers rarely ask about the same
 * one. `dice` (0 to 1) says how far back this pass looks, so a buy of a day ago is in one pass of 24 and one of a month
 * ago in one of 700. A buy that was sent and is `expired` without a proof (`never_runs_at`) is asked about again,
 * whatever its account's history says: before #1913 time alone could expire it, and it may have landed.
 */
async function readUnanswered(pool: Pool, now: Date, dice: number): Promise<readonly UnansweredBuy[]> {
  const { rows } = await autocommitRead<{ id: string; presale_id: string; privy_did: string; digest: string; tx_bytes: Buffer; expires_at: Date }>(
    pool,
    "presale-sponsor",
    `SELECT id::text AS id, presale_id, privy_did, digest, tx_bytes, expires_at
       FROM (
         (SELECT * FROM presale_sponsor_reservations
           WHERE intent = 'commit' AND state IN ('submitted', 'unconfirmed') AND submitted_at <= $1 AND expires_at > $2
           ORDER BY random() LIMIT ${BUYS_PER_PASS})
         UNION ALL
         (SELECT * FROM presale_sponsor_reservations
           WHERE intent = 'commit' AND state = 'expired' AND never_runs_at IS NULL AND submitted_at <= $1 AND expires_at > $2
           ORDER BY random() LIMIT ${BUYS_PER_PASS})
       ) buys
      ORDER BY random()
      LIMIT ${BUYS_PER_PASS}`,
    [new Date(now.getTime() - SENT_BEFORE_MS), new Date(now.getTime() - lookBackMs(dice))],
    { label: "social.commit_unanswered" },
  );
  return rows.map((row) => ({ id: row.id, presaleId: row.presale_id, accountKey: row.privy_did, digest: row.digest, txBytes: Uint8Array.from(row.tx_bytes), expiresAt: row.expires_at }));
}

/**
 * A buy is in its account's history before the wallet signs it. One the trader declined was never handed to the gas
 * pool, so it has no sponsor signature. Its reservation ends here a minute after its time has run out, before anything
 * is said of it: a server that stood still in the middle of sending it then finds it closed (`submit`).
 */
async function endUnsent(pool: Pool, now: Date): Promise<number> {
  const { rowCount } = await autocommitWrite(
    pool,
    "presale-sponsor",
    "presale_sponsor_reservations",
    `UPDATE presale_sponsor_reservations SET state = 'expired', updated_at = now()
      WHERE state = 'reserved' AND id IN (
        SELECT r.id FROM ${OPEN_COMMITS} JOIN presale_sponsor_reservations r ON r.digest = i.tx_digest
         WHERE ${IS_COMMIT} AND r.intent = 'commit' AND r.state = 'reserved' AND r.expires_at <= $1
         LIMIT ${CLOSED_PER_PASS})`,
    [new Date(now.getTime() - SENT_BEFORE_MS)],
  );
  return rowCount ?? 0;
}

/**
 * The buys that can't count any more leave their account's history as failed: Sui stopped them, or they never ran and
 * can't. Their reservation says so, and never how long ago they were pressed: only `submit` lets one go, from
 * `reserved`. One that went is closed by the proof kept with it (`never_runs_at`), in this pass or a later one: its
 * `expired` alone may be an old guess.
 */
async function closeEnded(pool: Pool, now: Date): Promise<void> {
  await autocommitWrite(
    pool,
    "social",
    "social_transactions",
    `UPDATE social_transactions
        SET state = 'failed', failure_code = ended.code, settled_at_ms = GREATEST($1::bigint, created_at_ms)
       FROM (
         SELECT t.tx_id, CASE r.state WHEN 'failed_execution' THEN 'execution_failed' ELSE 'expired' END AS code
           FROM ${OPEN_COMMITS} JOIN presale_sponsor_reservations r ON r.digest = i.tx_digest AND r.intent = 'commit'
          WHERE ${IS_COMMIT} AND (
            r.state = 'failed_execution' OR (r.state = 'expired' AND (r.submitted_at IS NULL OR r.never_runs_at IS NOT NULL)))
          LIMIT ${CLOSED_PER_PASS}
       ) ended
      WHERE social_transactions.tx_id = ended.tx_id AND state = 'submitted'`,
    [now.getTime()],
  );
}

/**
 * The buys Blast paid no gas for. Blast has no signed bytes of them, so nothing here can prove that one never runs, and
 * how long ago it was pressed proves nothing. Only Sui's word that it failed closes one; the worker counts one that landed.
 */
async function closeStopped(pool: Pool, now: Date, dice: number, find: typeof findPresaleTransaction): Promise<void> {
  const { rows } = await autocommitRead<{ tx_id: string; digest: string }>(
    pool,
    "social",
    `SELECT t.tx_id::text AS tx_id, i.tx_digest AS digest FROM ${OPEN_COMMITS}
      WHERE ${IS_COMMIT} AND i.registered_at <= $1 AND i.registered_at > $2
        AND NOT EXISTS (SELECT 1 FROM presale_sponsor_reservations r WHERE r.digest = i.tx_digest)
        AND NOT EXISTS (SELECT 1 FROM chain_read_v1.activity a WHERE a.digest = i.tx_digest)
      ORDER BY random()
      LIMIT ${NOT_OURS_PER_PASS}`,
    [new Date(now.getTime() - SENT_BEFORE_MS), new Date(now.getTime() - lookBackMs(dice))],
    { label: "social.commit_not_ours" },
  );
  for (const { tx_id: id, digest } of rows) {
    const found = await find(digest, { signal: AbortSignal.timeout(4_000) }).catch(() => null);
    if (found === null || "missingAtMs" in found || found.status === "success") continue;
    await autocommitWrite(
      pool,
      "social",
      "social_transactions",
      `UPDATE social_transactions SET state = 'failed', failure_code = 'execution_failed', settled_at_ms = GREATEST($2::bigint, created_at_ms)
        WHERE tx_id = $1 AND state = 'submitted'`,
      [id, now.getTime()],
    );
  }
}

/**
 * Buys that landed and count for nobody, once the request that sent them is done: no outcome was recorded, or one
 * without the account it was reserved for. An account whose embedded wallet is known to be another one stays out: the
 * recorder links nobody to a buy of a wallet that isn't theirs.
 */
async function readUnrecorded(pool: Pool, now: Date, dice: number): Promise<readonly LandedBuy[]> {
  const { rows } = await autocommitRead<{ presale_id: string; privy_did: string; digest: string }>(
    pool,
    "presale-sponsor",
    `SELECT r.presale_id, r.privy_did, r.digest
       FROM presale_sponsor_reservations r
      WHERE r.intent = 'commit' AND r.state = 'executed' AND r.effects_status = 'success' AND r.completed_at <= $1 AND r.completed_at > $2
        AND NOT EXISTS (SELECT 1 FROM presale_outcomes o WHERE o.tx_digest = r.digest
          AND (o.privy_did IS NOT NULL OR NOT starts_with(r.privy_did, 'did:privy:')
            OR EXISTS (SELECT 1 FROM presale_embedded_wallets w WHERE w.privy_did = r.privy_did AND w.address <> r.sender)))
      ORDER BY random()
      LIMIT ${RECORDS_PER_PASS}`,
    [new Date(now.getTime() - SENT_BEFORE_MS), new Date(now.getTime() - Math.min(lookBackMs(dice), RECORDED_WITHIN_MS))],
    { label: "social.commit_unrecorded" },
  );
  return rows.map((row) => ({ presaleId: row.presale_id, txDigest: row.digest, privyDid: privyAccountOf(row.privy_did) }));
}

/** One attempt: a buy that could not be recorded is found again by a later pass. */
async function recordLanded(buy: LandedBuy): Promise<PresaleOutcomeResult> {
  return presaleOutcomeRecorder().record({ ...buy, visitorId: null }).catch(() => ({ status: "unavailable", reason: "storage-unavailable" }));
}

/**
 * One pass, every minute on each API server: asks Sui about each presale buy that was sent and never got its answer
 * (the tab closed, the node was slow) and writes what it says. So the buy counts for its account without the buyer
 * coming back, also when it lands late; the buyer does not wait for that (`PAYMENT_SETTLES_WITHIN_MS`). Every write is
 * guarded by the row's state and the outcome is recorded once per event, so two servers settling one buy change it once.
 * After that, buys that were never sent or can't count any more leave their account's history as failed, and those that
 * landed and count for nobody are recorded.
 */
export async function settleUnansweredBuys(
  { pool = databaseFor("write"), clock = () => new Date(), dice = Math.random, ask = chainPayment, find = findPresaleTransaction, record = recordLanded }: Readonly<{
    pool?: Pool; clock?: () => Date; dice?: () => number; ask?: typeof chainPayment; find?: typeof findPresaleTransaction; record?: typeof recordLanded;
  }> = {},
): Promise<void> {
  // No request started it, so what it asks the node and Privy is its own work.
  await runAsOwnWork(async () => {
    const store = new PostgresSponsorExecutions(pool);
    const unsent = await endUnsent(pool, clock());
    if (unsent > 0) recordPresaleMetric("presale.sponsor_execute", { outcome: "unsent", intent: "commit", count: unsent });
    for (const buy of await readUnanswered(pool, clock(), dice())) {
      const outcome = await ask({ signal: AbortSignal.timeout(5_000), store, reservation: buy });
      if (outcome === "paid") await record({ presaleId: buy.presaleId, txDigest: buy.digest, privyDid: privyAccountOf(buy.accountKey) });
      recordPresaleMetric("presale.sponsor_execute", { outcome: `unanswered_${outcome}`, intent: "commit" });
    }
    await closeEnded(pool, clock());
    await closeStopped(pool, clock(), dice(), find);
    for (const buy of await readUnrecorded(pool, clock(), dice())) {
      const { status } = await record(buy);
      recordPresaleMetric("presale.sponsor_execute", { outcome: `unrecorded_${status}`, intent: "commit" });
    }
  });
}
