import { referralPageMetadata } from "#web/lib/backend-api/referrals.ts";
import type { ReferralSearchParams } from "#web/modules/social/referrals/share.ts";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { cache } from "react";

import { CoinHome } from "#web/components/social/coin-home/CoinHome.tsx";
import { loadHome, type HomeReaders } from "#web/components/social/coin-home/home-load.ts";
import { HOME_ROWS_COOKIE, parseHomeRows } from "#web/components/social/coin-home/home-rows.ts";
import { HOME_SECTIONS_COOKIE, parseHomeSections } from "#web/components/social/coin-home/home-sections.ts";
import { viewStateOf } from "#web/components/social/coin-home/home-state.ts";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";
import { readBondingHeroFromBackend } from "#web/lib/backend-api/bonding.ts";
import { readFeaturedPresalesFromBackend } from "#web/lib/backend-api/presales.ts";
import { readFeedPageFromBackend, readHomeFromBackend, readHomeTradersFromBackend } from "#web/lib/backend-api/social-reads.ts";

// Home's title is the brand alone (FEATURE-MAP §0.3). `/` serves this page, so `/` is its address.
export async function generateMetadata({ searchParams }: Readonly<{ searchParams: ReferralSearchParams }>): Promise<Metadata> {
  return { ...await referralPageMetadata(searchParams) ?? { title: { absolute: "Blast" } }, alternates: { canonical: "/" } };
}

const requestNow = cache((): number => Date.now());
const readers: HomeReaders = {
  coins: (query) => readHomeFromBackend(query),
  traders: (window) => readHomeTradersFromBackend(window),
  posts: () => readFeedPageFromBackend(),
  presales: readFeaturedPresalesFromBackend,
  curves: readBondingHeroFromBackend,
};

/**
 * `/` while the social feed is on (an internal rewrite): the coin-centred
 * Home. The URL's view (`?src=&sort=&w=…`) chooses the source, sort, window
 * and filters; the `blast.home` cookie (the device's choice, never the
 * server's) chooses which sections show and in what order. Discover's first
 * page is read on the server exactly as `GET /api/social/home` reads it (on
 * the replica), the traders and the posts beside it, each only when its
 * section shows. On Trending the presales ride in the same read. Following and the Watchlist are the viewer's and read in
 * the browser.
 */
export default async function SocialHomePage({ searchParams }: Readonly<{ searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  const { trading } = await requestLaunchFlags();
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") params.set(key, value);
  }
  const state = viewStateOf(params);
  const jar = await cookies();
  const sections = parseHomeSections(jar.get(HOME_SECTIONS_COOKIE)?.value);
  const rows = parseHomeRows(jar.get(HOME_ROWS_COOKIE)?.value);
  await connection();
  const loaded = await loadHome(readers, state, sections, rows);
  return (
    <CoinHome
      initial={loaded.coins}
      initialRows={rows}
      initialState={state}
      nowMs={requestNow()}
      pinned={loaded.pinned}
      sections={sections}
      traders={loaded.traders}
      posts={loaded.posts}
      trading={trading}
    />
  );
}
