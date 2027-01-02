import { vestingAmounts, isContinuousLinear, type PublicVesting } from "@blast/core/modules/vesting/model.ts";
import { releaseAfter } from "./detail-schedule.ts";
import { scheduleBounds } from "./schedule-display.ts";

export type DirectoryRow = PublicVesting & { developer?: string | null };

/** An indexed claim can be ahead of the browser clock. Avoid displaying impossible amounts. */
export function directoryAmounts(row: DirectoryRow, now: bigint) {
  try {
    return vestingAmounts(row, now);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

export function developerRole(row: DirectoryRow) {
  if (!row.developer) return null;
  const made = row.developer === row.creator;
  const receives = row.developer === row.beneficiary;
  if (made && receives) return "Dev created and receives";
  if (made) return "Dev created";
  return receives ? "Dev receives" : null;
}

/** A schedule the wallet pays or is paid by: its amounts are the reader's own. */
export function ownSchedule(row: Pick<DirectoryRow, "beneficiary" | "creator">, wallet: string | null) {
  return wallet !== null && (row.beneficiary === wallet || row.creator === wallet);
}

export function payable(row: DirectoryRow, wallet: string | null, now: bigint) {
  return !!wallet && row.beneficiary === wallet && row.status === "active" &&
    (directoryAmounts(row, now)?.releasable ?? 0n) > 0n;
}

export function nextRelease(row: DirectoryRow, now: bigint) {
  if (row.status !== "active") return null;
  const amounts = directoryAmounts(row, now);
  if (!amounts || !amounts.unvested) return null;
  if (isContinuousLinear(row.terms) && amounts.releasable > 0n)
    return scheduleBounds(row.terms)?.[1] ?? null;
  return releaseAfter(row, now)?.time ?? null;
}

const DAY = 86_400_000n;
const units = [
  [365n * DAY, "y", "year"], [30n * DAY, "mo", "month"], [7n * DAY, "w", "week"],
  [DAY, "d", "day"], [3_600_000n, "h", "hour"], [60_000n, "m", "minute"],
] as const;

// Allow small clock drift around a whole week or month.
function matchesDurationUnit(ms: bigint, size: bigint, compact: boolean) {
  if (size < 7n * DAY) return ms >= size;
  const tolerance = compact ? 60_000n : size >= 30n * DAY ? 4n * DAY : DAY / 2n;
  const remainder = ms % size;
  return size - remainder <= tolerance || (ms >= size && remainder <= tolerance);
}

/** Approximate the nearest unit for scanning. Keep short spans and precise dates distinct. */
export function duration(ms: bigint, compact = true) {
  if (ms <= 0n) return compact ? "0m" : "now";
  for (const [size, short, word] of units) {
    if (!matchesDurationUnit(ms, size, compact)) continue;
    const count = (ms + size / 2n) / size;
    return compact ? count + short : `in ${count} ${word}${count === 1n ? "" : "s"}`;
  }
  return compact ? "<1m" : "in <1 min";
}

/** Unlike the reminder clock, the list must include the next positive atom even mid-stream. */
export function upcoming(row: DirectoryRow, now: bigint) {
  if (row.status !== "active" || !directoryAmounts(row, now)?.unvested) return null;
  return releaseAfter(row, now);
}

export function timing(row: DirectoryRow, now: bigint, next = upcoming(row, now)) {
  if (row.status === "closed") return "Closed";
  if (row.status === "canceled") return "Canceled";
  if (row.total === row.released) return "Fully claimed";
  if (!next) return directoryAmounts(row, now) ? "Fully unlocked" : "Unavailable";
  if (isContinuousLinear(row.terms) && next.time - now < 60_000n && (directoryAmounts(row, now)?.vested ?? 0n) > 0n)
    return "Streaming";
  return duration(next.time - now, false);
}

/** For dated releases the first payment is not when the coins were locked. */
export function timeline(row: DirectoryRow, now: bigint) {
  const bounds = scheduleBounds(row.terms);
  if (!bounds) return null;
  const end = bounds[1];
  const start = row.created_timestamp_ms !== null ? BigInt(row.created_timestamp_ms) :
    row.terms.kind === "linear" ? bounds[0] : null;
  const remaining = end > now ? end - now : 0n;
  if (start === null || start >= end) return { end, remaining, term: null };
  const total = end - start;
  const elapsed = now < start ? 0n : total - remaining;
  return { end, remaining, term: { start, total, elapsed, percent: Number(elapsed * 1000n / total) / 10 } };
}

export function lockState(row: DirectoryRow) {
  if (row.status === "canceled") return "Canceled";
  if (row.status === "closed" || row.total === row.released) return "Paid out";
  return row.refund_recipient ? "Cancelable" : "Irrevocable";
}

export const scopes = ["All", "Irrevocable", "Cancelable", "Canceled", "Next 7d"] as const;
export type Scope = typeof scopes[number];

export function matchesScope(row: DirectoryRow, scope: Scope, dev: boolean, now: bigint) {
  if (dev && !developerRole(row)) return false;
  if (scope === "All") return true;
  if (scope !== "Next 7d") return lockState(row) === scope;
  const next = upcoming(row, now);
  return next !== null && next.time <= now + 7n * DAY;
}

export function coinSummary(rows: readonly DirectoryRow[], now: bigint) {
  const first = rows[0];
  if (!first) return null;
  let locked = 0n, ready = 0n, made = false, receives = false;
  for (const row of rows) {
    if (row.coin_type !== first.coin_type || row.coin_decimals !== first.coin_decimals) return null;
    if (row.status !== "active" || row.total === row.released) continue;
    const amounts = directoryAmounts(row, now);
    if (!amounts) return null;
    locked += amounts.unvested;
    ready += amounts.releasable;
    if (row.developer && row.creator === row.developer) made = true;
    if (row.developer && row.beneficiary === row.developer) receives = true;
  }
  return { locked, ready, made, receives };
}

/**
 * The dev's own coins that are still in vestings: locked, or ready and not claimed yet. They are in no wallet, so a
 * holding leaves them out. Null when there are none, or when a schedule's amounts cannot be read. `dev` is the wallet
 * the page names, when it names one: after a coin changes hands, an older read still has the last dev's.
 */
export function devVested(rows: readonly DirectoryRow[], now: bigint, dev: string | null = null) {
  const own = rows.filter(row => row.developer && row.beneficiary === row.developer && (!dev || row.developer === dev));
  const summary = coinSummary(own, now);
  const amount = summary ? summary.locked + summary.ready : 0n;
  return amount > 0n ? { amount, decimals: own[0]!.coin_decimals } : null;
}

/** Only unvested coins count here. A sender's transferable balance is unrelated. */
export function lockedRecipients(rows: readonly DirectoryRow[], now: bigint) {
  return new Set(rows.filter(row => row.status === "active" && directoryAmounts(row, now)?.unvested)
    .map(row => row.beneficiary));
}
