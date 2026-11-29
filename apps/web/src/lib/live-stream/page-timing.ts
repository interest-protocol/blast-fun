/** Only these route families have first-viewport instrumentation. */
export type TimedPage = "home" | "bonding" | "coin";
export type PageTiming = Readonly<{
  page: TimedPage;
  ready_ms: number | null;
  worst_age_ms: number | null;
  interaction_ms: number | null;
}>;

export function timedPage(pathname: string): TimedPage | null {
  if (pathname === "/" || pathname === "/feed") return "home";
  if (pathname === "/bonding") return "bonding";
  return /^\/(?:coin|presale)\/[^/]+$/.test(pathname) ? "coin" : null;
}

const duration = (value: unknown): value is number | null =>
  value === null || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);

/** All durations are nullable. A visitor who leaves during loading still counts. */
export function parsePageTiming(value: unknown): PageTiming | null {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 4) return null;
  const { page, ready_ms, worst_age_ms, interaction_ms } = value as Record<string, unknown>;
  if (page !== "home" && page !== "bonding" && page !== "coin") return null;
  if (!duration(ready_ms) || !duration(worst_age_ms) || !duration(interaction_ms)) return null;
  return { page, ready_ms, worst_age_ms, interaction_ms };
}
