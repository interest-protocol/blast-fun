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

/** Of the buys that landed and count for nobody. Recording one can wait seven seconds for the node. */
const RECORDS_PER_PASS = 5;
/** Sui nodes keep a transaction for about two weeks. An older buy is recorded by hand (docs/presale/runbooks/manual-settle-migrate.md). */
const RECORDED_WITHIN_MS = 7 * 86_400_000;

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

/** Buys that landed and whose outcome was never recorded, once the request that settled them is done with it. In random order, as above. */
async function readUnrecorded(pool: Pool, now: Date): Promise<readonly Pick<UnansweredBuy, "presaleId" | "accountKey" | "digest">[]> {
  const { rows } = await autocommitRead<{ presale_id: string; privy_did: string; digest: string }>(
    pool,
    "presale-sponsor",
    `SELECT r.presale_id, r.privy_did, r.digest
       FROM presale_sponsor_reservations r
      WHERE r.intent = 'commit' AND r.state = 'executed' AND r.effects_status = 'success' AND r.completed_at <= $1 AND r.completed_at > $2
        AND NOT EXISTS (SELECT 1 FROM presale_outcomes o WHERE o.tx_digest = r.digest)
      ORDER BY random()
      LIMIT ${RECORDS_PER_PASS}`,
    [new Date(now.getTime() - SENT_BEFORE_MS), new Date(now.getTime() - RECORDED_WITHIN_MS)],
    { label: "social.commit_unrecorded" },
  );
  return rows.map((row) => ({ presaleId: row.presale_id, accountKey: row.privy_did, digest: row.digest }));
}

/**
 * A buy is in its account's history before the wallet signs it. One the trader declined was never handed to the gas
 * pool, so it has no sponsor signature and can never run: its row closes a minute after its reservation has run out,
 * and doesn't wait for the chain as an answer that got lost does.
 */
async function closeUnsent(pool: Pool, now: Date): Promise<number> {
  const { rowCount } = await autocommitWrite(
    pool,
    "social",
    "social_transactions",
    `UPDATE social_transactions t
        SET state = 'failed', failure_code = 'expired', settled_at_ms = GREATEST($2::bigint, t.created_at_ms)
       FROM social_intents i JOIN presale_sponsor_reservations r ON r.digest = i.tx_digest
      WHERE i.status = 'pending' AND i.action = 'commit'
        AND r.intent = 'commit' AND r.state IN ('reserved', 'expired') AND r.submitted_at IS NULL AND r.expires_at <= $1
        AND t.account_id = i.account_id AND t.idempotency_key = 'commit:' || i.tx_digest AND t.state = 'submitted'`,
    [new Date(now.getTime() - SENT_BEFORE_MS), now.getTime()],
  );
  return rowCount ?? 0;
}

/**
 * One pass, every minute on each API server: asks Sui about each presale buy that was sent and never got its answer
 * (the tab closed, the node was slow) and writes what it says. So the buy counts for its account without the buyer
 * coming back, also when it lands late; the buyer does not wait for that (`PAYMENT_SETTLES_WITHIN_MS`). Every write is
 * guarded by the row's state and the outcome is recorded once per event, so two servers settling one buy change it once.
 * A buy that landed and whose recording failed, here or in the request that sent it, is recorded again until it holds.
 * One that was never sent leaves the account's history as failed.
 */
export async function settleUnansweredBuys(
  { pool = databaseFor("write"), clock = () => new Date(), ask = chainPayment, record = (buy) => presaleOutcomeRecorder().recordSponsoredCommit(buy) }: Readonly<{
    pool?: Pool; clock?: () => Date; ask?: typeof chainPayment; record?: PresaleOutcomeRecorder["recordSponsoredCommit"];
  }> = {},
): Promise<void> {
  const store = new PostgresSponsorExecutions(pool);
  const landed = (buy: Pick<UnansweredBuy, "presaleId" | "accountKey" | "digest">) =>
    record({ presaleId: buy.presaleId, txDigest: buy.digest, privyDid: privyAccountOf(buy.accountKey) });
  const unsent = await closeUnsent(pool, clock());
  if (unsent > 0) recordPresaleMetric("presale.sponsor_execute", { outcome: "unsent", intent: "commit", count: unsent });
  for (const buy of await readUnanswered(pool, clock())) {
    const outcome = await ask({ signal: AbortSignal.timeout(5_000), store, reservation: buy });
    if (outcome === "paid") await landed(buy);
    recordPresaleMetric("presale.sponsor_execute", { outcome: `unanswered_${outcome}`, intent: "commit" });
  }
  for (const buy of await readUnrecorded(pool, clock())) {
    const { status } = await landed(buy);
    recordPresaleMetric("presale.sponsor_execute", { outcome: `unrecorded_${status}`, intent: "commit" });
  }
}
