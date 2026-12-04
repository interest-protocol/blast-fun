import { referralPageMetadata } from "#web/lib/backend-api/referrals.ts";
import type { ReferralSearchParams } from "#web/modules/social/referrals/share.ts";
import type { Metadata } from "next";
import { HydrationBoundary } from "@tanstack/react-query";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { cache } from "react";

import { AppHomeScreen } from "#web/components/social/app-home/AppHomeScreen.tsx";
import { APP_HOME_PREFS_COOKIE, LAUNCHES_WINDOW, parseAppHomePrefs } from "#web/components/social/app-home/app-home-model.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";
import { readAppHomeFromBackend, readHomePostsFromBackend, readTrendingFromBackend } from "#web/lib/backend-api/social-reads.ts";
import { homeSeedState, SEED_BUDGET_MS, trendingSeedQuery } from "#web/components/social/app-home/home-seeds.ts";

// Home's title is the brand alone (FEATURE-MAP §0.3). `/` serves this page, so `/` is its address.
export async function generateMetadata({ searchParams }: Readonly<{ searchParams: ReferralSearchParams }>): Promise<Metadata> {
  return { ...await referralPageMetadata(searchParams) ?? { title: { absolute: "Blast" } }, alternates: { canonical: "/" } };
}

const requestNow = cache((): number => Date.now());

/**
 * `/` while the social feed is on (an internal rewrite): the app Home. The
 * device's `blast.appHome.v2` cookie picks the tab, lane, layout, filters and
 * quick-buy amount, so the server paints the first frame as the reader left
 * it. The tab it opens on is read on the server exactly as the browser reads
 * it (Launches' columns, Trending's first page, Posts' first page), so it
 * paints rows, not "Loading"; Following is the viewer's own and stays a
 * browser read. Trending and Posts reach the screen through the browser's
 * own query cache (`HydrationBoundary`), so a return to Home also replaces
 * older cached rows. A read that fails or outlasts `SEED_BUDGET_MS` paints
 * the tab's own loading and retry.
 */
export default async function SocialHomePage() {
  await connection();
  const { trading } = await requestLaunchFlags();
  const prefs = parseAppHomePrefs((await cookies()).get(APP_HOME_PREFS_COOKIE)?.value);
  // Only the tab Home reopens on is read; the browser reads another tab when the reader opens it.
  const initial = prefs.tab !== "launches" ? null : await seedRead("app-home", (signal) => readAppHomeFromBackend(LAUNCHES_WINDOW, signal));
  const trendingRead = trendingSeedQuery(prefs.trendingWindow, prefs.sort);
  const trending = prefs.tab !== "trending" ? null : await seedRead("trending", (signal) => readTrendingFromBackend(trendingRead, signal));
  const posts = prefs.tab !== "posts" ? null : await seedRead("posts", readHomePostsFromBackend);
  const at = requestNow();
  const seeds = homeSeedState({ trending: trending && { query: trendingRead, page: trending }, posts }, at);
  return <HydrationBoundary state={seeds ?? undefined}>
    <AppHomeScreen initial={initial} initialPrefs={prefs} nowMs={at} trading={trading} />
  </HydrationBoundary>;
}

/** A first-paint read on the budget; one that fails, times out or answers nothing paints the tab's own loading and retry. */
async function seedRead<Result>(read: string, run: (signal: AbortSignal) => Promise<Result | null>): Promise<Result | null> {
  const signal = AbortSignal.timeout(SEED_BUDGET_MS);
  const expired = new Promise<null>((resolve) => signal.addEventListener("abort", () => resolve(null), { once: true }));
  const result = await Promise.race([run(signal).catch(() => null), expired]);
  if (result === null) recordMetric("social.home", { outcome: signal.aborted ? "timeout" : "unavailable", read });
  return result;
}
