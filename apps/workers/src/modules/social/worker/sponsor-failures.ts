import { SPONSOR_FAILURE_PREFIX, type SponsorFailure } from "@blast/core/modules/sponsor/failures.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SocialAlerts } from "./alerts.ts";

/**
 * Discord alerts for sponsored transactions (swaps, buys, withdrawals) that
 * users signed and that did not go through. The API's execute route counts
 * each failed reservation once per UTC hour (`sponsorFailureReason`). Refused
 * signatures alert apart from the rest: they usually mean one wallet or key
 * type cannot trade at all. So do presale buys that landed and count for
 * nobody (`settle-unanswered-buys.ts`): one is enough, and it is said once an
 * hour until every one is recorded.
 */

/** This many failed reservations in the current and the previous UTC hour raise an alert. */
export const SPONSOR_FAILURES_ALERT_AT = 3;

const FAILURES_SQL = `SELECT hour::text AS hour, reason, count::int AS count
  FROM presale_sponsor_refusal_counts
  WHERE hour >= date_trunc('hour', to_timestamp($1::float8 / 1000), 'UTC') - interval '1 hour'
    AND starts_with(reason, $2)`;

type FailureRow = { hour: string; reason: string; count: number };

const REFUSED: SponsorFailure = "invalid_signature";
const UNRECORDED: SponsorFailure = "unrecorded";

export type SponsorFailureCheck = (db: ReadableDatabase, nowMs: number) => Promise<void>;

export function createSponsorFailureCheck(alerts: SocialAlerts): SponsorFailureCheck {
  /** The counts each key's last sent alert covered, so only newer failures repeat it. */
  const covered = new Map<string, ReadonlyMap<string, number>>();
  const counterOf = ({ hour, reason }: FailureRow) => `${hour} ${reason}`;

  async function raiseOrClear(key: string, rows: readonly FailureRow[]): Promise<void> {
    const count = rows.reduce((total, row) => total + row.count, 0);
    if (count < SPONSOR_FAILURES_ALERT_AT) {
      covered.delete(key);
      return alerts.clear(key);
    }
    const byReason = new Map<string, number>();
    for (const row of rows) byReason.set(row.reason, (byReason.get(row.reason) ?? 0) + row.count);
    const [topReason] = [...byReason].reduce((top, entry) => (entry[1] > top[1] ? entry : top));
    const seen = covered.get(key);
    const repeat = rows.some((row) => row.count > (seen?.get(counterOf(row)) ?? 0));
    const outcome = await alerts.raise(key, { count, topReason }, { repeat });
    if (outcome === "sent" || outcome === "logged") {
      covered.set(key, new Map(rows.map((row) => [counterOf(row), row.count])));
    }
  }

  return async (db, nowMs) => {
    const { rows } = await db.read<FailureRow>(FAILURES_SQL, [nowMs, SPONSOR_FAILURE_PREFIX]);
    const are = (failure: SponsorFailure) => ({ reason }: FailureRow) => reason.startsWith(`${SPONSOR_FAILURE_PREFIX}${failure}:`);
    const [refused, unrecorded] = [rows.filter(are(REFUSED)), rows.filter(are(UNRECORDED))];
    await raiseOrClear("sponsor_signatures_refused", refused);
    await raiseOrClear("sponsor_executions_failing", rows.filter((row) => !refused.includes(row) && !unrecorded.includes(row)));
    if (unrecorded.length > 0) await alerts.raise("presale_buys_unrecorded");
    else alerts.clear("presale_buys_unrecorded");
  };
}
