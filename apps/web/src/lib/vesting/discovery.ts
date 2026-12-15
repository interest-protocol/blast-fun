import { coinSummary, directoryAmounts, type DirectoryRow } from "./directory.ts";
import { scheduleBounds } from "./schedule-display.ts";

/** Sample the remaining releases, weighted by atoms, from now through the final unlock. */
function projection(rows: DirectoryRow[], now: bigint, locked: bigint) {
  let end = now;
  const active = rows.filter(row => directoryAmounts(row, now)?.unvested);
  for (const row of active) {
    const last = scheduleBounds(row.terms)?.[1];
    if (last && last > end) end = last;
  }
  let path = "M2 32";
  for (let i = 1n; i <= 24n; i++) {
    const at = now + (end - now) * i / 24n;
    const remaining = coinSummary(active, at)?.locked;
    if (remaining === undefined) return null;
    path += "H" + (2n + i * 3n) + "V" + (2n + remaining * 30n / locked);
  }
  return path;
}

export function lockedCoins(rows: readonly DirectoryRow[], now: bigint) {
  const groups = new Map<string, DirectoryRow[]>();
  for (const row of rows) {
    const group = groups.get(row.coin_type);
    if (group) group.push(row);
    else groups.set(row.coin_type, [row]);
  }
  return [...groups.values()].flatMap(group => {
    const locked = coinSummary(group, now)?.locked;
    if (!locked) return [];
    return [{ coin: group[0]!, locked, path: projection(group, now, locked) }];
  });
}

const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export function releaseDate(time: bigint, now: bigint) {
  const date = new Date(Number(time));
  if (!Number.isFinite(date.getTime())) return "Next unlock";
  const year = date.getUTCFullYear();
  return shortDate.format(date) + (year === new Date(Number(now)).getUTCFullYear() ? "" : " ’" + String(year).slice(-2));
}
