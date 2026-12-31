import type { Pool } from "pg";

import { MISSING_PROVES_UNSENT_FOR_MS } from "@blast/core/lib/sui/sent-transaction.ts";
import { autocommitRead, autocommitWrite } from "@blast/core/modules/database/transaction.ts";
import { recordPresaleMetric } from "@blast/core/modules/presale/redaction/redaction.ts";
import { databaseFor } from "@blast/core/modules/read-routing/databases.ts";
import type { PresaleOutcomeRecorder } from "@blast/server/modules/presale/outcomes/recorder.ts";
import { presaleOutcomeRecorder } from "@blast/server/modules/presale/outcomes/runtime.ts";
import { chainPayment } from "@blast/server/modules/social/promotions/chain-payment.ts";
import { privyAccountOf } from "@blast/server/modules/sponsor/caller.ts";
import { PostgresSponsorExecutions } from "@blast/server/modules/sponsor/executions.ts";

/** The rest waits for the next pass; one pass never holds more than this many node calls. */
const BUYS_PER_PASS = 10;
/** Until then the request that sent the buy may still be asking about it itself. */
const SENT_BEFORE_MS = 60_000;

type UnansweredBuy = Readonly<{ id: string; presaleId: string; accountKey: string; digest: string; txBytes: Uint8Array; expiresAt: Date }>;

/** In random order, so buys no node can answer for never keep the rest waiting, and the servers rarely ask about the same one. */
async function readUnanswered(pool: Pool, now: Date): Promise<readonly UnansweredBuy[]> {
  const { rows } = await autocommitRead<{ id: string; presale_id: string; privy_did: string; digest: string; tx_bytes: Buffer; expires_at: Date }>(
    pool,
    "presale-sponsor",
    `SELECT id::text AS id, presale_id, privy_did, digest, tx_bytes, expires_at
       FROM presale_sponsor_reservations
      WHERE intent = 'commit' AND state IN ('submitted', 'unconfirmed') AND submitted_at <= $1 AND expires_at > $2
      ORDER BY random()
      LIMIT ${BUYS_PER_PASS}`,
    [new Date(now.getTime() - SENT_BEFORE_MS), new Date(now.getTime() - MISSING_PROVES_UNSENT_FOR_MS)],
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
    `UPDATE presale_sponsor_reservations r SET state = 'expired', updated_at = now()
       FROM social_intents i
      WHERE i.status = 'pending' AND i.action = 'commit'
        AND r.digest = i.tx_digest AND r.intent = 'commit' AND r.state = 'reserved' AND r.expires_at <= $1`,
    [new Date(now.getTime() - SENT_BEFORE_MS)],
  );
  return rowCount ?? 0;
}

/**
 * The buys that can't count any more leave their account's history as failed: Sui stopped them, or they never ran and
 * can't. Their reservation says so, and never how long ago they were pressed: only `submit` lets one go, from
 * `reserved`, and one that went is `expired` once a node has proved it dead (`chainPayment`).
 */
async function closeEnded(pool: Pool, now: Date): Promise<void> {
  await autocommitWrite(
    pool,
    "social",
    "social_transactions",
    `UPDATE social_transactions t
        SET state = 'failed', failure_code = CASE r.state WHEN 'expired' THEN 'expired' ELSE 'execution_failed' END,
            settled_at_ms = GREATEST($1::bigint, t.created_at_ms)
       FROM social_intents i JOIN presale_sponsor_reservations r ON r.digest = i.tx_digest
      WHERE i.status = 'pending' AND i.action = 'commit' AND r.intent = 'commit' AND r.state IN ('expired', 'failed_execution')
        AND t.account_id = i.account_id AND t.idempotency_key = 'commit:' || i.tx_digest AND t.state = 'submitted'`,
    [now.getTime()],
  );
}

/**
 * One pass, every minute on each API server: asks Sui about each presale buy that was sent and never got its answer
 * (the tab closed, the node was slow) and writes what it says. So the buy counts for its account without the buyer
 * coming back, also when it lands late; the buyer does not wait for that (`PAYMENT_SETTLES_WITHIN_MS`). Every write is
 * guarded by the row's state and the outcome is recorded once per event, so two servers settling one buy change it once.
 * Before that, buys that were never sent or can't count any more leave their account's history as failed.
 */
export async function settleUnansweredBuys(
  { pool = databaseFor("write"), clock = () => new Date(), ask = chainPayment, record = (buy) => presaleOutcomeRecorder().recordSponsoredCommit(buy) }: Readonly<{
    pool?: Pool; clock?: () => Date; ask?: typeof chainPayment; record?: PresaleOutcomeRecorder["recordSponsoredCommit"];
  }> = {},
): Promise<void> {
  const store = new PostgresSponsorExecutions(pool);
  const unsent = await endUnsent(pool, clock());
  if (unsent > 0) recordPresaleMetric("presale.sponsor_execute", { outcome: "unsent", intent: "commit", count: unsent });
  await closeEnded(pool, clock());
  for (const buy of await readUnanswered(pool, clock())) {
    const outcome = await ask({ signal: AbortSignal.timeout(5_000), store, reservation: buy });
    if (outcome === "paid") await record({ presaleId: buy.presaleId, txDigest: buy.digest, privyDid: privyAccountOf(buy.accountKey) });
    recordPresaleMetric("presale.sponsor_execute", { outcome: `unanswered_${outcome}`, intent: "commit" });
  }
}
