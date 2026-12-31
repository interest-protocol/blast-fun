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

/** The rest waits for the next pass; one pass never holds more than this many node calls. */
const BUYS_PER_PASS = 10;
/** Until then the request that sent the buy may still be asking about it itself. */
const SENT_BEFORE_MS = 60_000;
/** Of the buys that landed and count for nobody. */
const RECORDS_PER_PASS = 5;
/** Sui nodes keep a transaction for about two weeks. An older buy is recorded by hand (docs/presale/runbooks/manual-settle-migrate.md). */
const RECORDED_WITHIN_MS = 7 * 86_400_000;
/** A buy past its time for less than this is asked about in every pass; an older one ever less often. */
const ASKED_EVERY_PASS_MS = 60 * 60_000;
/** The rows one statement of a pass changes at most. */
const CLOSED_PER_PASS = 100;
/** A commit that Blast paid no gas for, and that the indexer has not shown for this long, isn't kept any longer. */
const NOT_OURS_KEPT_MS = 14 * 86_400_000;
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
 * ago in one of 700. A buy that was sent and is `expired` is asked about again while its account's history is open:
 * before #1913 time alone could expire it, and it may have landed since.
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
         (SELECT r.* FROM ${OPEN_COMMITS} JOIN presale_sponsor_reservations r ON r.digest = i.tx_digest
           WHERE ${IS_COMMIT} AND r.intent = 'commit' AND r.state = 'expired' AND r.submitted_at <= $1 AND r.expires_at > $2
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
 * `reserved`. One that went is closed only by a proof of this very pass (`dead`): its `expired` may be an old guess.
 * Without a reservation Blast had no part in it, and nobody here can prove anything: it goes when the indexer has not
 * shown it for two weeks.
 */
async function closeEnded(pool: Pool, now: Date, dead: readonly string[]): Promise<void> {
  await autocommitWrite(
    pool,
    "social",
    "social_transactions",
    `UPDATE social_transactions
        SET state = 'failed', failure_code = ended.code, settled_at_ms = GREATEST($1::bigint, created_at_ms)
       FROM (
         SELECT t.tx_id, CASE r.state WHEN 'failed_execution' THEN 'execution_failed' ELSE 'expired' END AS code
           FROM ${OPEN_COMMITS} LEFT JOIN presale_sponsor_reservations r ON r.digest = i.tx_digest AND r.intent = 'commit'
          WHERE ${IS_COMMIT} AND (
            r.state = 'failed_execution' OR (r.state = 'expired' AND (r.submitted_at IS NULL OR r.digest = ANY($2)))
            OR (r.id IS NULL AND i.registered_at < $3 AND NOT EXISTS (SELECT 1 FROM chain_read_v1.activity a WHERE a.digest = i.tx_digest)))
          LIMIT ${CLOSED_PER_PASS}
       ) ended
      WHERE social_transactions.tx_id = ended.tx_id AND state = 'submitted'`,
    [now.getTime(), dead, new Date(now.getTime() - NOT_OURS_KEPT_MS)],
  );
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
  { pool = databaseFor("write"), clock = () => new Date(), dice = Math.random, ask = chainPayment, record = recordLanded }: Readonly<{
    pool?: Pool; clock?: () => Date; dice?: () => number; ask?: typeof chainPayment; record?: typeof recordLanded;
  }> = {},
): Promise<void> {
  // No request started it, so what it asks the node and Privy is its own work.
  await runAsOwnWork(async () => {
    const store = new PostgresSponsorExecutions(pool);
    const unsent = await endUnsent(pool, clock());
    if (unsent > 0) recordPresaleMetric("presale.sponsor_execute", { outcome: "unsent", intent: "commit", count: unsent });
    const dead: string[] = [];
    for (const buy of await readUnanswered(pool, clock(), dice())) {
      const outcome = await ask({ signal: AbortSignal.timeout(5_000), store, reservation: buy });
      if (outcome === "unpaid") dead.push(buy.digest);
      if (outcome === "paid") await record({ presaleId: buy.presaleId, txDigest: buy.digest, privyDid: privyAccountOf(buy.accountKey) });
      recordPresaleMetric("presale.sponsor_execute", { outcome: `unanswered_${outcome}`, intent: "commit" });
    }
    await closeEnded(pool, clock(), dead);
    for (const buy of await readUnrecorded(pool, clock(), dice())) {
      const { status } = await record(buy);
      recordPresaleMetric("presale.sponsor_execute", { outcome: `unrecorded_${status}`, intent: "commit" });
    }
  });
}
