const pad = (value: number) => String(value).padStart(2, "0");
/** A moment as the date box writes it: in the viewer's zone, or the UTC day where candles are days. */
export function fieldTime(at: number, daily: boolean): string {
  const date = new Date(at);
  if (daily) return date.toISOString().slice(0, 10);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** What the box holds as a moment, or why it is none. An hour that comes twice when clocks go back is its first one. */
export function askedMoment(value: string, daily: boolean, now = Date.now()): Readonly<{ at: number } | { problem: string }> {
  const at = daily ? Date.parse(`${value}T00:00:00Z`) : new Date(value).getTime();
  if (!Number.isFinite(at)) return { problem: "Enter a date." };
  // When clocks go forward an hour is left out, and the browser would silently take the one after it.
  if (!fieldTime(at, daily).startsWith(value)) return { problem: "Clocks went forward then, so this time does not exist. Pick another." };
  return at > now ? { problem: "This is in the future." } : { at };
}
