import { directoryAmounts, type DirectoryRow } from "./directory.ts";
import { scheduleBounds } from "./schedule-display.ts";

/** Sample a single schedule from now through its final unlock. */
function projection(row: DirectoryRow, now: bigint, locked: bigint) {
  const end = scheduleBounds(row.terms)?.[1];
  if (!end || end <= now) return null;
  let path = "M2 32";
  for (let i = 1n; i <= 24n; i++) {
    const at = now + (end - now) * i / 24n;
    const remaining = directoryAmounts(row, at)?.unvested;
    if (remaining === undefined) return null;
    path += "H" + (2n + i * 3n) + "V" + (2n + remaining * 30n / locked);
  }
  return path;
}

export function lockedSchedules(rows: readonly DirectoryRow[], now: bigint) {
  return rows.flatMap(row => {
    const locked = row.status === "active" && directoryAmounts(row, now)?.unvested;
    // A card is only its amount, so a coin whose decimals are not known has none to show.
    if (!locked || row.coin_decimals === null) return [];
    return [{ row, locked, path: projection(row, now, locked) }];
  });
}

const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export function releaseDate(time: bigint, now: bigint) {
  const date = new Date(Number(time));
  if (!Number.isFinite(date.getTime())) return "Next unlock";
  const year = date.getUTCFullYear();
  return shortDate.format(date) + (year === new Date(Number(now)).getUTCFullYear() ? "" : " ’" + String(year).slice(-2));
}
