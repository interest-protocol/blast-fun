import type { PublicVesting } from "@blast/core/modules/vesting/model.ts";

/**
 * The rows that pay this wallet. The read answers "beneficiary OR creator", so it also
 * returns schedules this wallet created to pay someone else: that money goes out, not
 * in, and the section says "paying you". The response echoes the single wallet it
 * queried, so filtering on it loses nothing. With no wallet named there is no way to
 * tell the direction, and a wrong direction is worse than an empty list.
 */
export function schedulesPaying(
  body: Readonly<{ wallet: string | null; schedules: readonly PublicVesting[] }>,
): readonly PublicVesting[] {
  return body.wallet === null ? [] : body.schedules.filter((schedule) => schedule.beneficiary === body.wallet);
}

export type ScheduleFilter = "receiving" | "created" | "history";

/** Keep outgoing schedules out of the amounts shown as payable to this wallet. */
export function scheduleRows(body: Parameters<typeof schedulesPaying>[0], filter: ScheduleFilter) {
  if (!body.wallet) return [];
  if (filter === "receiving") return schedulesPaying(body).filter(row => row.status === "active");
  if (filter === "created") return body.schedules.filter(row => row.creator === body.wallet);
  return body.schedules.filter(row => row.status !== "active" && (row.creator === body.wallet || row.beneficiary === body.wallet));
}
