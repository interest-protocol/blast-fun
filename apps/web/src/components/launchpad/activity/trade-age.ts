/** Elapsed whole months use UTC anniversaries, including short months. */
function elapsedMonths(at: number, now: number): number {
  const start = new Date(at);
  const end = new Date(now);
  const months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  const anniversary = start.setUTCFullYear(end.getUTCFullYear(), end.getUTCMonth(), Math.min(start.getUTCDate(), lastDay));
  return anniversary > now ? months - 1 : months;
}

const units = { second: "s", minute: "m", hour: "h", day: "d", week: "w", month: "mo" };

export function tradeAge(at: number, now: number, compact = false): string {
  function ago(count: number, unit: keyof typeof units) {
    return compact ? `${count}${units[unit]}` : `${count} ${unit}${count === 1 ? "" : "s"} ago`;
  }
  if (!now) return "—";
  const seconds = Math.floor((now - at) / 1000);
  if (seconds < 1) return compact ? "now" : "Just now";
  if (seconds < 60) return ago(seconds, "second");
  if (seconds < 3600) return ago(Math.floor(seconds / 60), "minute");
  if (seconds < 86400) return ago(Math.floor(seconds / 3600), "hour");
  const days = Math.floor(seconds / 86400);
  if (days < 7) return ago(days, "day");
  const months = elapsedMonths(at, now);
  return months ? ago(months, "month") : ago(Math.floor(days / 7), "week");
}
