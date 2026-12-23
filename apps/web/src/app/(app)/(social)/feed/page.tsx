import { referralPageMetadata } from "#web/lib/backend-api/referrals.ts";
import type { ReferralSearchParams } from "#web/modules/social/referrals/share.ts";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { after, connection } from "next/server";
import { cache, Suspense } from "react";

import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { AppHomeScreen } from "#web/components/social/app-home/AppHomeScreen.tsx";
import { type AppHomePrefs, APP_HOME_PREFS_COOKIE, isFollowingLink, LAUNCHES_WINDOW, parseAppHomePrefs, withFollowingLink } from "#web/components/social/app-home/app-home-model.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";
import { homeSnapshot } from "#web/lib/backend-api/home-snapshot.ts";
import { readAppHomeFromBackend } from "#web/lib/backend-api/launches-read.ts";

// A return within 5 minutes draws the last Home at once: the browser keeps the board's reads and refreshes the ones
// that are due (`followSeeds`, `useHomeBoard`), as it already does on browser Back.
export const unstable_dynamicStaleTime = 300;

// Home's title is the brand alone (FEATURE-MAP §0.3). `/` serves this page, so `/` is its address.
export async function generateMetadata({ searchParams }: Readonly<{ searchParams: ReferralSearchParams }>): Promise<Metadata> {
  return { ...await referralPageMetadata(searchParams) ?? { title: { absolute: "Blast" } }, alternates: { canonical: "/" } };
}

/** Bound the first board read independently of the relay's longer retry budget. */
const SEED_BUDGET_MS = 1_000;
// Do not hold an available Top 10 behind a slow Launches publisher.
const EXPANDED_LAUNCHES_BUDGET_MS = 420;
const launches = homeSnapshot((signal, source) => readAppHomeFromBackend(LAUNCHES_WINDOW, signal, source));

const requestNow = cache((): number => Date.now());

// On a cold server the phone frame gives CSS a head start. Once warm, sending the
// board inline avoids React's reveal delay (~300 ms on throttled Chromium).
// Snapshot this hint per render. Only the boolean survives across requests.
let servedHome = false;
const isColdHome = cache(() => !servedHome);

function markHomeServed() {
  servedHome = true;
}

/**
 * With the social feed enabled, `/` rewrites here. The phone frame can stream
 * while the server reads the saved tab and its first rows. Launches receives
 * the board directly. Trending and Posts hydrate the browser query cache.
 * Following stays a browser read. If a read fails or exceeds the budget,
 * the selected tab handles loading and retry.
 */
export default async function SocialHomePage({ searchParams }: Readonly<{ searchParams?: ReferralSearchParams }>) {
  await connection();
  const [params, requestHeaders] = await Promise.all([searchParams, headers()]);
  const phoneOnly = phoneDocument(requestHeaders);
  const board = <HomeBoard params={params} phoneOnly={phoneOnly} />;
  if (params?.nojs === "1" || !isColdHome()) return board;
  after(markHomeServed);

  // A streamed boundary can hide already visible lanes when the desktop
  // bundle suspends during hydration. Keep dual-layout documents inline
  // until delayed desktop scripts no longer bring back the page fallback.
  if (!phoneOnly) return board;

  // A streamed boundary needs React's reveal script. Only browsers without
  // scripting follow this same-origin reload to a complete, unstreamed board.
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) query.append(key, item);
  }
  query.set("nojs", "1");
  const fallback = <>
    <noscript><meta httpEquiv="refresh" content={`0;url=/?${query}`} /></noscript>
    <SkeletonRows label="Home" />
  </>;
  return <Suspense fallback={fallback}>{board}</Suspense>;
}

async function HomeBoard({ params, phoneOnly }: Readonly<{ params: Awaited<ReferralSearchParams> | undefined; phoneOnly: boolean }>) {
  const jar = await cookies();
  const saved = parseAppHomePrefs(jar.get(APP_HOME_PREFS_COOKIE)?.value);
  // An old Following link opens Trending with the Following chip on, for this visit: a link never
  // overwrites the saved choice (the next press saves the screen as it then is, and drops the link).
  const prefs = isFollowingLink((key) => params?.[key]) ? withFollowingLink(saved) : saved;
  // A personal Launches link must not show public rows before the viewer's filters hydrate.
  const personal = [params?.positions, params?.followBuys].some(value => (Array.isArray(value) ? value[0] : value) === "1");
  // A collapsed desktop or phone board makes no requests for Top 10.
  const [{ trading }, board] = await Promise.all([
    requestLaunchFlags(),
    prefs.tab === "launches"
      ? launchBoard(personal, Boolean(prefs.top) && !phoneOnly)
      : otherBoard(prefs, phoneOnly),
  ]);
  return <AppHomeScreen {...board} publicLaunches={!personal && prefs.tab === "launches"} initialPrefs={prefs} phoneOnly={phoneOnly} trading={trading} />;
}

async function launchBoard(personal: boolean, top: boolean) {
  const request = await headers();
  const deadline = AbortSignal.timeout(top ? EXPANDED_LAUNCHES_BUDGET_MS : SEED_BUDGET_MS);
  const lanes = personal ? null : seedRead("app-home", () => launches(request, after), deadline);
  // Start both reads together. The strip has its own Suspense boundary, so
  // a ranking arriving after the lanes can still paint before hydration.
  const topSeed = top ? topRows(request) : undefined;
  const initial = await lanes;
  if (!topSeed) return { initial, nowMs: requestNow(), seeds: null };
  // A settled ranking belongs in the first HTML. Only a still-pending read
  // needs React's reveal script. Query links keep the entire board inline.
  const seeds = request.has("x-blast-home-document")
    ? await Promise.race([topSeed, Promise.resolve(undefined)])
    : await topSeed;
  return seeds === undefined
    ? { initial, nowMs: requestNow(), seeds: null, topSeed }
    : { initial, nowMs: requestNow(), seeds };
}

async function topRows(request: Headers) {
  const deadline = AbortSignal.timeout(SEED_BUDGET_MS);
  const { topTen, query, homeSeedState } = await import("./top-rows.ts");
  if (deadline.aborted) return null;
  const trending = await seedRead("trending", () => topTen(request, after), deadline);
  return homeSeedState({ trending: trending && { query, page: trending }, posts: null }, requestNow());
}

async function otherBoard(prefs: AppHomePrefs, phoneOnly: boolean) {
  const [{ homeSeedState, reopenedTrendingQuery }, { readTrendingFromBackend, readHomePostsFromBackend }] = await Promise.all([
    import("#web/components/social/app-home/home-seeds.ts"),
    import("#web/lib/backend-api/social-reads.ts"),
  ]);
  const query = reopenedTrendingQuery(prefs, phoneOnly ? "phone" : "desktop");
  const trending = prefs.tab === "trending" ? await seedRead("trending", (signal) => readTrendingFromBackend(query, signal)) : null;
  const posts = prefs.tab === "posts" ? await seedRead("posts", readHomePostsFromBackend) : null;
  const nowMs = requestNow();
  const seeds = homeSeedState({ trending: trending && { query, page: trending }, posts }, nowMs);
  return { initial: null, nowMs, seeds };
}

/** A first-paint read on the budget; one that fails, times out or answers nothing paints the tab's own loading and retry. */
async function seedRead<Result>(read: string, run: (signal: AbortSignal) => Promise<Result | null>, signal = AbortSignal.timeout(SEED_BUDGET_MS)): Promise<Result | null> {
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
