import { wasNeverSent } from "@blast/core/lib/sui/sent-transaction.ts";
import type { AirdropSendRequest, AirdropSendResponse } from "@blast/core/modules/social/contracts/airdrops.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialRequestContext } from "@blast/server/modules/social/route-kit/route.ts";
import type { findPresaleTransaction } from "@blast/server/modules/sponsor/runtime.ts";

/**
 * How long a batch without any answer holds the wallet's next airdrop back. Its bytes are good for the epoch they were
 * built in and the next, an epoch is about a day, and the third day is for one that runs long. After it the batch can't
 * land any more, but it may have paid, so the sender is asked first.
 */
export const AIRDROP_ANSWER_WAIT_MS = 3 * 86_400_000;
/** The longest one question to Sui may take, and how many go out at once. */
const ASK_TIMEOUT_MS = 2_500;
const ASK_AT_ONCE = 5;

type Context = Pick<SocialRequestContext, "transaction">;
type OpenSend = Readonly<{ digest: string; sent_at_ms: string }>;
type Run = Readonly<{ run_id: string; batches: number; closed: boolean; landed: number; unsure: number; waiting: boolean; paid: string | null }>;

/**
 * Asks Sui about the batches that stand in this send's way, and keeps every final answer. A batch is `never_sent` only
 * when a node well past the time it went out does not have it.
 */
export async function settleEarlierSends(context: Context, ask: AirdropSendRequest, find: typeof findPresaleTransaction): Promise<void> {
  const open = await context.transaction((social) => social.read<OpenSend>(
    `SELECT s.digest, s.sent_at_ms::text FROM social_airdrop_sends s JOIN social_airdrop_runs r ON r.run_id = s.run_id
      WHERE r.sender = $1 AND r.closed_at_ms IS NULL AND s.state = 'sent'
        AND (r.run_id <> $2::uuid OR (s.batch = $3 AND s.digest <> $4))`,
    [ask.sender, ask.run_id, ask.send?.batch ?? null, ask.send?.digest ?? null],
  ), { label: "social.airdrop_open_sends" });
  const settled: { digest: string; sent_at_ms: string; state: string }[] = [];
  const left = [...open.rows];
  const settle = async ({ digest, sent_at_ms }: OpenSend) => {
    const found = await find(digest, { signal: AbortSignal.timeout(ASK_TIMEOUT_MS) }).catch(() => null);
    if (found === null) return;
    if (!("missingAtMs" in found)) settled.push({ digest, sent_at_ms, state: found.status === "success" ? "executed" : "failed" });
    else if (wasNeverSent(found, Number(sent_at_ms))) settled.push({ digest, sent_at_ms, state: "never_sent" });
  };
  await Promise.all(Array.from({ length: ASK_AT_ONCE }, async () => {
    for (let next = left.shift(); next; next = left.shift()) await settle(next);
  }));
  if (settled.length === 0) return;
  await context.transaction((social) => social.write(
    "social_airdrop_sends",
    // Bytes that went out again since the question keep waiting: "never sent" was said of the time before.
    `UPDATE social_airdrop_sends s SET state = answer.state
       FROM jsonb_to_recordset($1::jsonb) AS answer(digest text, sent_at_ms bigint, state text)
      WHERE s.digest = answer.digest AND s.state = 'sent' AND (answer.state <> 'never_sent' OR s.sent_at_ms = answer.sent_at_ms)`,
    [JSON.stringify(settled)],
  ), { label: "social.airdrop_settle_sends" });
}

/**
 * Whether this airdrop may send now; with `send`, a `go` also writes that batch down. The airdrops of one wallet take
 * turns here, so of two pressed in the same moment the second sees what the first wrote.
 */
export async function claimAirdropSend(context: Context, ask: AirdropSendRequest, nowMs: number): Promise<AirdropSendResponse> {
  const { sender, run_id: runId, batches, send, replaces } = ask;
  return context.transaction(async (social) => {
    await social.read("SELECT pg_advisory_xact_lock(hashtextextended('airdrop:' || $1::text, 0))", [sender]);
    const { rows: runs } = await social.read<Run>(
      `SELECT r.run_id::text, r.batches, r.closed_at_ms IS NOT NULL AS closed,
          (count(DISTINCT s.batch) FILTER (WHERE s.state = 'executed'))::int AS landed,
          (count(DISTINCT s.batch) FILTER (WHERE s.state = 'sent' AND s.sent_at_ms <= $3::bigint))::int AS unsure,
          -- Its own batch never goes out as a second transaction while nobody knows of the first.
          COALESCE(bool_or(s.state = 'sent' AND CASE WHEN r.run_id = $2::uuid THEN s.batch = $4 AND s.digest <> $5 ELSE s.sent_at_ms > $3::bigint END), false) AS waiting,
          max(s.digest) FILTER (WHERE s.state = 'executed' AND r.run_id = $2::uuid AND s.batch = $4) AS paid
         FROM social_airdrop_runs r LEFT JOIN social_airdrop_sends s ON s.run_id = r.run_id
        WHERE r.sender = $1 AND (r.closed_at_ms IS NULL OR r.run_id = $2::uuid)
        GROUP BY r.run_id ORDER BY r.started_at_ms DESC`,
      [sender, runId, nowMs - AIRDROP_ANSWER_WAIT_MS, send?.batch ?? null, send?.digest ?? null],
    );
    const own = runs.find((run) => run.run_id === runId);
    const told = (status: "waiting" | "paid_before" | "replaced", run: Run) => ({ status, run_id: run.run_id, sent: run.landed, unsure: run.unsure, batches: run.batches });
    if (own?.closed) return told("replaced", own);
    if (own && own.batches !== batches) throw new SocialRouteError("invalid_request");
    // The browser lost sight of it and signed another: that one would pay the same wallets again.
    if (send && own?.paid && own.paid !== send.digest) return { status: "paid", digest: own.paid };
    const waiting = runs.find((run) => run.waiting);
    if (waiting) return told("waiting", waiting);
    const others = runs.filter((run) => run !== own);
    // One that paid everybody is asked about too: its sender may only have seen it hang.
    const paidBefore = others.find((run) => run.landed + run.unsure > 0 && (run.run_id !== replaces?.run_id || run.landed > replaces.sent));
    if (paidBefore) return told("paid_before", paidBefore);
    if (!send) return { status: "go" };

    if (others.length) {
      await social.write("social_airdrop_runs", "UPDATE social_airdrop_runs SET closed_at_ms = $2 WHERE run_id = ANY($1::uuid[])", [others.map((run) => run.run_id), nowMs]);
    }
    if (!own) {
      const started = await social.write(
        "social_airdrop_runs",
        "INSERT INTO social_airdrop_runs (run_id, sender, batches, started_at_ms) VALUES ($1::uuid, $2, $3, $4) ON CONFLICT DO NOTHING",
        [runId, sender, batches, nowMs],
      );
      // Another wallet's airdrop has this name.
      if (started.rowCount !== 1) throw new SocialRouteError("invalid_request");
    }
    // The same signed bytes may go out again: Sui runs them once.
    const written = await social.write(
      "social_airdrop_sends",
      `INSERT INTO social_airdrop_sends AS s (digest, run_id, batch, sent_at_ms, state) VALUES ($1, $2::uuid, $3, $4, 'sent')
       ON CONFLICT (digest) DO UPDATE SET sent_at_ms = EXCLUDED.sent_at_ms, state = CASE WHEN s.state = 'never_sent' THEN 'sent' ELSE s.state END
         WHERE s.run_id = EXCLUDED.run_id AND s.batch = EXCLUDED.batch`,
      [send.digest, runId, send.batch, nowMs],
    );
    if (written.rowCount !== 1) throw new SocialRouteError("invalid_request");
    return { status: "go" };
    // After the wait for its turn it has to see what the one before it wrote.
  }, { label: "social.airdrop_claim_send", isolationLevel: "READ COMMITTED" });
}
