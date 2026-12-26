const ago = new Intl.RelativeTimeFormat("en", { numeric: "always" });
const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Recent activity stays relative. Older dates match the UTC transaction record. */
export function activityTime(at: Date, nowMs: number) {
  const minutes = Math.floor((nowMs - at.getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return ago.format(-minutes, "minute");
  if (minutes < 1440) return ago.format(-Math.floor(minutes / 60), "hour");
  if (minutes < 10080) return ago.format(-Math.floor(minutes / 1440), "day");
  return (at.getUTCFullYear() === new Date(nowMs).getUTCFullYear() ? monthDay : fullDate).format(at);
}
