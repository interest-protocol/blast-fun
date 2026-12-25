import { NOT_OPEN_YET, timeUntil } from "@blast/core/web/format.ts";
import type { SocialPresaleDetail, SocialPresaleViewerEntry } from "@blast/core/web/contracts/presales.ts";
import type { ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";
import { useCommitClock } from "#web/components/social/commit/commit-clock.ts";
import { useSignInGate } from "#web/components/social/SignInGate.tsx";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";

import type { SaleAccess } from "./sale-access";
import { saleScreen, type SaleScreen, type Words } from "./sale-screen";
import { useSaleAccess } from "./use-sale-access";

const SLOW_STEP_MS = 30_000;

/** For what moves without a countdown, such as "5m ago" and the dot on the line: every 30 seconds. `now` is the page's time until the first step. */
export function useAgoClock(now: number): number {
  return Math.max(useChartClock(SLOW_STEP_MS, true) ?? 0, now);
}

export type SaleScreenRead = Readonly<{
  screen: SaleScreen;
  access: SaleAccess;
  /** Reads the allowlist again. */
  retry: () => void;
  retrying: boolean;
}>;

/** The first screen for this viewer. Until they are known to be signed out it reads as for anyone who may buy, so the page does not change its mind. */
export function useSaleScreen(detail: SocialPresaleDetail, nowMs: number, entry: SocialPresaleViewerEntry | null): SaleScreenRead {
  const gate = useSignInGate();
  const hydrated = useHydrated();
  const now = useAgoClock(nowMs);
  const read = useSaleAccess(detail, now);
  const signedIn = gate.signedIn || gate.sessionPending || !hydrated;
  const mine = gate.signedIn ? entry?.mine ?? null : null;
  return { ...read, screen: saleScreen({ detail, access: read.access, signedIn, mine }, now) };
}

/** Words as text. Only those with a time in them follow the clock. */
export function useWords(words: Words, now: number): string {
  const timed = typeof words !== "string";
  const tick = useCommitClock(timed);
  return timed ? `${words.before}${timeUntil(words.to, Math.max(tick, now))}${words.after}` : words;
}

/** What keeps the main button shut whatever the viewer enters. */
export function useLockedBlock(words: Words, now: number): ActionBlock {
  const reason = useWords(words, now);
  return { reason, tone: "locked", ...(typeof words !== "string" && { said: words.said ?? NOT_OPEN_YET }) };
}
