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
