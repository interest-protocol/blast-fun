import { referralPageMetadata } from "#web/lib/backend-api/referrals.ts";
import type { ReferralSearchParams } from "#web/modules/social/referrals/share.ts";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import { cache } from "react";

import { AppHomeScreen } from "#web/components/social/app-home/AppHomeScreen.tsx";
import { APP_HOME_PREFS_COOKIE, isFollowingLink, LAUNCHES_WINDOW, parseAppHomePrefs, withFollowingLink } from "#web/components/social/app-home/app-home-model.ts";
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
 * paints rows, not "Loading"; Trending's Following chip is the viewer's own
 * and stays a browser read. Trending and Posts reach the screen through the browser's
 * own query cache (`useHomeSeeds`). A read that fails or outlasts
 * `SEED_BUDGET_MS` paints the tab's own loading and retry.
 */
export default async function SocialHomePage({ searchParams }: Readonly<{ searchParams?: ReferralSearchParams }>) {
  await connection();
  const [jar, requestHeaders, params] = await Promise.all([cookies(), headers(), searchParams]);
  const saved = parseAppHomePrefs(jar.get(APP_HOME_PREFS_COOKIE)?.value);
  // An old Following link opens Trending with the Following chip on, for this visit: a link never
  // overwrites the saved choice (the next press saves the screen as it then is, and drops the link).
  const prefs = isFollowingLink((key) => params?.[key]) ? withFollowingLink(saved) : saved;
  // A personal Launches link must not show public rows before the viewer's filters hydrate.
  const personal = [params?.positions, params?.followBuys].some(value => (Array.isArray(value) ? value[0] : value) === "1");
  // Only the opening tab is seeded. The browser reads the other tabs on demand.
  const trendingRead = trendingSeedQuery(prefs.trendingWindow, prefs.sort);
  const [{ trading }, initial, trending, posts] = await Promise.all([
    requestLaunchFlags(),
    prefs.tab === "launches" && !personal ? seedRead("app-home", (signal) => readAppHomeFromBackend(LAUNCHES_WINDOW, signal)) : null,
    prefs.tab === "trending" ? seedRead("trending", (signal) => readTrendingFromBackend(trendingRead, signal)) : null,
    prefs.tab === "posts" ? seedRead("posts", readHomePostsFromBackend) : null,
  ]);
  const at = requestNow();
  const seeds = homeSeedState({ trending: trending && { query: trendingRead, page: trending }, posts }, at);
  return <AppHomeScreen initial={initial} initialPrefs={prefs} nowMs={at} phoneOnly={phoneDocument(requestHeaders)} seeds={seeds} trading={trading} />;
}

/** A first-paint read on the budget; one that fails, times out or answers nothing paints the tab's own loading and retry. */
async function seedRead<Result>(read: string, run: (signal: AbortSignal) => Promise<Result | null>): Promise<Result | null> {
  const signal = AbortSignal.timeout(SEED_BUDGET_MS);
  const expired = new Promise<null>((resolve) => signal.addEventListener("abort", () => resolve(null), { once: true }));
  const result = await Promise.race([run(signal).catch(() => null), expired]);
  if (result === null) recordMetric("social.home", { outcome: signal.aborted ? "timeout" : "unavailable", read });
  return result;
}

// A rendering hint for the first frame only. Keep both layouts for tablets,
// narrow desktop windows and unknown clients. Never use this for data access.
function phoneDocument(request: Headers): boolean {
  const width = Number(request.get("sec-ch-viewport-width"));
  if (Number.isFinite(width) && width > 0) return width <= 760;
  const mobile = request.get("sec-ch-ua-mobile");
  if (mobile === "?1" || mobile === "?0") return mobile === "?1";
  return /\b(?:iPhone|iPod)\b|\bAndroid\b.*\bMobile\b/i.test(request.get("user-agent") ?? "");
}
