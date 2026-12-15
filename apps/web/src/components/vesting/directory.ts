import { vestingAmounts, isContinuousLinear, type PublicVesting } from "@blast/core/modules/vesting/model.ts";
import { releaseAfter } from "./detail-schedule.ts";
import { scheduleBounds, vestingDate } from "./schedule-display.ts";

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

export function timing(row: DirectoryRow, now: bigint) {
  if (row.status === "closed") return "Closed";
  if (row.status === "canceled") return "Canceled";
  if (row.total === row.released) return "Fully claimed";
  const next = nextRelease(row, now);
  if (!next) return directoryAmounts(row, now) ? "Fully unlocked" : "Dates unavailable";
  const live = isContinuousLinear(row.terms) && (directoryAmounts(row, now)?.releasable ?? 0n) > 0n;
  return (live ? "Ends " : "Next ") + vestingDate(next).replace(/(\d{2}:\d{2}):\d{2}(?:\.\d+)? UTC$/, "$1 UTC");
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
