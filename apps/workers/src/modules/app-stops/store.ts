// What the stop worker reads and writes. The app's server writes a stop's values before the person signs; this process
// only says what became of it. Sui decides both.

import type { Pool } from "pg";

import { autocommitRead, autocommitWrite } from "@blast/core/modules/database/transaction.ts";
import { storedStop, type StopSide, type StopTicket } from "@blast/core/modules/perps/aftermath/stops.ts";

export type StopProblem = "no_liquidity" | "venue_paused" | "refused" | "unknown";
export type WrittenStop = Readonly<{
  hash: string; stop: StopTicket;
  /** The perps account, or null until the transaction that makes it is settled. */
  accountId: string | null;
  /** Null until it was seen on Sui. */
  ticketId: string | null;
  createdAtMs: number; reached: StopSide | null; reachedAtMs: number | null; problem: StopProblem | null;
  /** Every transaction that was signed for it. */
  transactionIds: readonly string[];
}>;

type Row = Readonly<{
  hash: Buffer; ticket: unknown; account: string | null; ticket_id: string | null; created_at: Date;
  reached: StopSide | null; reached_at: Date | null; problem: StopProblem | null; transaction_ids: string[] | null;
}>;
const bytes = (hash: string) => Buffer.from(hash, "hex");

export function createStopStore(pool: Pool, executor: string) {
  const runs = (text: string, values: readonly unknown[]) => autocommitWrite(pool, "social", "social_app_perp_stop_runs", text, values);
  return Object.freeze({
    /**
     * The stops that may still run. One that was never seen on Sui counts for a day when nobody signed it, and otherwise
     * as long as any: it may stand there although we couldn't look.
     * With `sinceMs`, only the ones written after it.
     */
    async open(sinceMs: number | null): Promise<readonly WrittenStop[]> {
      const { rows } = await autocommitRead<Row>(pool, "social", `
        SELECT s.hash, s.ticket, coalesce(s.venue_account, a.venue_account) AS account, r.ticket_id, s.created_at, r.reached, r.reached_at, r.problem, r.transaction_ids
        FROM social_app_perp_stops s
        LEFT JOIN social_app_perp_stop_runs r ON r.hash = s.hash
        LEFT JOIN social_app_perp_accounts a ON a.order_id = s.order_id AND a.venue = 'aftermath'
        LEFT JOIN social_app_order_steps t ON t.order_id = s.order_id AND t.step = 1 AND t.attempt = 1
        WHERE s.created_at > coalesce($2::timestamptz, now() - interval '31 days') AND s.ticket ->> 'executor' = $1
          AND r.ended IS NULL AND (r.hash IS NOT NULL OR s.created_at > now() - interval '1 day' OR (t.approved_at IS NOT NULL AND t.state <> 'failed'))`,
        [executor, sinceMs === null ? null : new Date(sinceMs)], { label: "app_stops.open" });
      return rows.map((row) => ({
        hash: row.hash.toString("hex"), stop: storedStop(row.ticket), accountId: row.account, ticketId: row.ticket_id, createdAtMs: row.created_at.getTime(),
        reached: row.reached, reachedAtMs: row.reached_at?.getTime() ?? null, problem: row.problem, transactionIds: row.transaction_ids ?? [],
      }));
    },
    async seen(hash: string, ticketId: string): Promise<void> {
      await runs("INSERT INTO social_app_perp_stop_runs (hash, ticket_id) VALUES ($1, $2) ON CONFLICT (hash) DO NOTHING", [bytes(hash), ticketId]);
    },
    async progress(hash: string, reached: StopSide | null, reachedAtMs: number | null, problem: StopProblem | null): Promise<void> {
      await runs("UPDATE social_app_perp_stop_runs SET reached = $2, reached_at = $3, problem = $4 WHERE hash = $1 AND ended IS NULL",
        [bytes(hash), reached, reachedAtMs === null ? null : new Date(reachedAtMs), problem]);
    },
    async signed(hash: string, transactionId: string): Promise<void> {
      await runs("UPDATE social_app_perp_stop_runs SET transaction_ids = array_append(transaction_ids, $2) WHERE hash = $1", [bytes(hash), transactionId]);
    },
    async ended(hash: string, how: "ran" | "gone"): Promise<void> {
      await runs("UPDATE social_app_perp_stop_runs SET ended = $2, ended_at = now(), problem = NULL WHERE hash = $1 AND ended IS NULL", [bytes(hash), how]);
    },
    /** Whether a stop that ran left a part of the position open. */
    async left(hash: string, leftPart: boolean): Promise<void> {
      await runs("UPDATE social_app_perp_stop_runs SET left_part = $2 WHERE hash = $1 AND ended = 'ran'", [bytes(hash), leftPart]);
    },
    /** The app says "watching" only while this is fresh. */
    async watched(atMs: number): Promise<void> {
      await autocommitWrite(pool, "social", "social_app_perp_stop_service",
        "INSERT INTO social_app_perp_stop_service (executor, watched_at) VALUES ($1, $2) ON CONFLICT (executor) DO UPDATE SET watched_at = excluded.watched_at", [executor, new Date(atMs)]);
    },
  });
}
export type StopStore = ReturnType<typeof createStopStore>;
