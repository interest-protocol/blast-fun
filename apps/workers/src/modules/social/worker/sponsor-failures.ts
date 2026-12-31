import { SPONSOR_FAILURE_PREFIX, type SponsorFailure } from "@blast/core/modules/sponsor/failures.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SocialAlerts } from "./alerts.ts";

/**
 * Discord alerts for sponsored transactions (swaps, buys, withdrawals) that
 * users signed and that did not go through. The API's execute route counts
 * each failed reservation once per UTC hour (`sponsorFailureReason`). Refused
 * signatures alert apart from the rest: they usually mean one wallet or key
 * type cannot trade at all.
 */

/** This many failed reservations in the current and the previous UTC hour raise an alert. */
export const SPONSOR_FAILURES_ALERT_AT = 3;

const FAILURES_SQL = `SELECT reason, sum(count)::int AS count,
    coalesce(sum(count) FILTER (WHERE hour = date_trunc('hour', to_timestamp($1::float8 / 1000), 'UTC')), 0)::int AS this_hour
  FROM presale_sponsor_refusal_counts
  WHERE hour >= date_trunc('hour', to_timestamp($1::float8 / 1000), 'UTC') - interval '1 hour'
    AND starts_with(reason, $2)
  GROUP BY reason
  ORDER BY count DESC, reason`;

type FailureRow = { reason: string; count: number; this_hour: number };

export async function checkSponsorFailures(db: ReadableDatabase, alerts: SocialAlerts, nowMs: number): Promise<void> {
  const { rows } = await db.read<FailureRow>(FAILURES_SQL, [nowMs, SPONSOR_FAILURE_PREFIX]);
  const refused: SponsorFailure = "invalid_signature";
  const isRefused = ({ reason }: FailureRow) => reason.startsWith(`${SPONSOR_FAILURE_PREFIX}${refused}:`);
  await raiseOrClear(alerts, "sponsor_signatures_refused", rows.filter(isRefused));
  await raiseOrClear(alerts, "sponsor_executions_failing", rows.filter((row) => !isRefused(row)));
}

async function raiseOrClear(alerts: SocialAlerts, key: string, rows: readonly FailureRow[]): Promise<void> {
  const count = rows.reduce((total, row) => total + row.count, 0);
  if (count < SPONSOR_FAILURES_ALERT_AT) return alerts.clear(key);
  // Last hour's failures alone never repeat an alert: the trouble may be over.
  const repeat = rows.some((row) => row.this_hour > 0);
  await alerts.raise(key, { count, topReason: rows[0]!.reason }, { repeat });
}
