import { referralPageMetadata } from "#web/lib/backend-api/referrals.ts";
import type { ReferralSearchParams } from "#web/modules/social/referrals/share.ts";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { cache } from "react";

import { AppHomeScreen } from "#web/components/social/app-home/AppHomeScreen.tsx";
import { APP_HOME_PREFS_COOKIE, LAUNCHES_WINDOW, parseAppHomePrefs } from "#web/components/social/app-home/app-home-model.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";
import { readAppHomeFromBackend, readHomePostsFromBackend, readTrendingFromBackend } from "#web/lib/backend-api/social-reads.ts";
import type { HomeSeeds } from "#web/components/social/app-home/home-seeds.ts";
import { trendingQuery } from "#web/components/social/app-home/phone-home-model.ts";
import { SHOW_MORE } from "#web/components/social/app-home/desktop/desktop-home-model.ts";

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
 * browser read. A failed read paints the tab's retry state.
 */
export default async function SocialHomePage() {
  await connection();
  const { trading } = await requestLaunchFlags();
  const prefs = parseAppHomePrefs((await cookies()).get(APP_HOME_PREFS_COOKIE)?.value);
  // Only the tab Home reopens on is read; the browser reads another tab when the reader opens it.
  const initial = prefs.tab !== "launches" ? null : await seedRead("app-home", () => readAppHomeFromBackend(LAUNCHES_WINDOW));
  const at = requestNow();
  const trendingRead = trendingQuery(prefs.trendingWindow, prefs.sort, SHOW_MORE.trending.first);
  const trending = prefs.tab !== "trending" ? null : await seedRead("trending", () => readTrendingFromBackend(trendingRead));
  const posts = prefs.tab !== "posts" ? null : await seedRead("posts", readHomePostsFromBackend);
  const seeds: HomeSeeds = { at, trending: trending && { query: trendingRead, page: trending }, posts };
  return <AppHomeScreen initial={initial} initialPrefs={prefs} nowMs={at} seeds={seeds} trading={trading} />;
}

/** A first-paint read; a failure paints the tab's own loading and retry, as before the server read it. */
function seedRead<Result>(read: string, run: () => Promise<Result | null>): Promise<Result | null> {
  return run().catch(() => {
    recordMetric("social.home", { outcome: "error", read });
    return null;
  });
}
