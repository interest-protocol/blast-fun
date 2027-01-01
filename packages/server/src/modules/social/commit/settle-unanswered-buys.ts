import type { Pool } from "pg";

import { MISSING_PROVES_UNSENT_FOR_MS } from "@blast/core/lib/sui/sent-transaction.ts";
import { autocommitRead } from "@blast/core/modules/database/transaction.ts";
import { LAUNCHPAD_REPORTING_POLICY } from "@blast/core/modules/launchpad-telemetry/contracts.ts";
import { sponsorFailureReason } from "@blast/core/modules/sponsor/failures.ts";
import { recordPresaleMetric } from "@blast/core/modules/presale/redaction/redaction.ts";
import { databaseFor } from "@blast/core/modules/read-routing/databases.ts";
import { runAsOwnWork } from "@blast/server/lib/request-work.ts";
import type { PresaleOutcomeRecorder } from "@blast/server/modules/presale/outcomes/recorder.ts";
import { presaleOutcomeRecorder } from "@blast/server/modules/presale/outcomes/runtime.ts";
import { chainPayment } from "@blast/server/modules/social/promotions/chain-payment.ts";
import { privyAccountOf } from "@blast/server/modules/sponsor/caller.ts";
import { PostgresSponsorExecutions } from "@blast/server/modules/sponsor/executions.ts";
import { PostgresSponsorReservations } from "@blast/server/modules/sponsor/reservations.ts";

/** The rest waits for the next pass. */
const BUYS_PER_PASS = 10;
/** Buys that landed in a rush and found no room to be recorded at once. One after another, for most of the minute at most. */
const UNRECORDED_PER_PASS = 200;
const RECORDING_FOR_MS = 45_000;
/**
 * As long as a record is kept at all, so whatever an older release left behind is still recorded: the nightly cleanup
 * deletes one that much after the buy, and without an end every deleted one would be made again each minute. Three days
 * less, because this goes by when the buy's end was known, which can be a day or two after it landed.
 */
const UNRECORDED_SINCE_MS = (LAUNCHPAD_REPORTING_POLICY.retentionDays - 3) * 24 * 60 * 60_000;
/** One that takes longer to record raises an alert, however few they are (docs/presale/runbooks/manual-settle-migrate.md lists them). */
export const RECORDED_WITHIN_MS = 60 * 60_000;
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

type RecordableBuy = Parameters<PresaleOutcomeRecorder["recordSponsoredCommit"]>[0];

/** Buys that landed and that nobody has recorded yet. In random order, for the same reasons. */
async function readUnrecorded(pool: Pool, now: Date): Promise<readonly Readonly<{ buy: RecordableBuy; endedAt: Date }>[]> {
  const { rows } = await autocommitRead<{ presale_id: string; privy_did: string; digest: string; completed_at: Date }>(
    pool,
    "presale-sponsor",
    `SELECT presale_id, privy_did, digest, completed_at
       FROM presale_sponsor_reservations buy
      WHERE intent = 'commit' AND state = 'executed' AND completed_at BETWEEN $1 AND $2
        AND NOT EXISTS (SELECT 1 FROM presale_outcomes WHERE tx_digest = buy.digest)
      ORDER BY random()
      LIMIT ${UNRECORDED_PER_PASS}`,
    [new Date(now.getTime() - UNRECORDED_SINCE_MS), new Date(now.getTime() - SENT_BEFORE_MS)],
    { label: "social.commit_unrecorded" },
  );
  return rows.map((row) => ({
    buy: { presaleId: row.presale_id, txDigest: row.digest, privyDid: privyAccountOf(row.privy_did) },
    endedAt: row.completed_at,
  }));
}

/**
 * One pass, every minute on each API server: asks Sui about each presale buy that was sent and never got its answer
 * (the tab closed, the node was slow) and writes what it says. So the buy counts for its account without the buyer
 * coming back, also when it lands late; the buyer does not wait for that (`PAYMENT_SETTLES_WITHIN_MS`). Every write is
 * guarded by the row's state and the outcome is recorded once per event, so two servers settling one buy change it once.
 * Then it records the buys that landed while every place to record them was taken.
 */
export async function settleUnansweredBuys(
  { pool = databaseFor("write"), clock = () => new Date(), ask = chainPayment, record = (buy) => presaleOutcomeRecorder().recordSponsoredCommit(buy) }: Readonly<{
    pool?: Pool; clock?: () => Date; ask?: typeof chainPayment; record?: PresaleOutcomeRecorder["recordSponsoredCommit"];
  }> = {},
): Promise<void> {
  // No request started it, so what it asks the node and Privy is its own work.
  await runAsOwnWork(async () => {
    const store = new PostgresSponsorExecutions(pool);
    for (const buy of await readUnanswered(pool, clock())) {
      const outcome = await ask({ signal: AbortSignal.timeout(5_000), store, reservation: buy });
      if (outcome === "paid") await record({ presaleId: buy.presaleId, txDigest: buy.digest, privyDid: privyAccountOf(buy.accountKey) });
      recordPresaleMetric("presale.sponsor_execute", { outcome: `unanswered_${outcome}`, intent: "commit" });
    }
    const until = performance.now() + RECORDING_FOR_MS;
    const lateBefore = clock().getTime() - RECORDED_WITHIN_MS;
    let late = false;
    for (const { buy, endedAt } of await readUnrecorded(pool, clock())) {
      if (performance.now() >= until) break;
      const { status } = await record(buy);
      recordPresaleMetric("presale.sponsor_execute", { outcome: `unrecorded_${status}`, intent: "commit" });
      late ||= endedAt.getTime() < lateBefore && (status === "not_found" || status === "unavailable");
    }
    // The social worker's Discord alert reads this. One count per pass, however many they are.
    if (late) await new PostgresSponsorReservations(pool).countRefusal(sponsorFailureReason("unrecorded", "commit"), clock());
  });
}
