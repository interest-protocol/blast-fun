import type { SocialFeedPage } from "@blast/core/modules/social/contracts/feed.ts";
import type { HomeCoinsPage, HomeQuery, HomeTradersPage, HomeV1Window } from "@blast/core/modules/social/contracts/home.ts";
import type { FeaturedPresalesRead } from "@blast/core/modules/social/contracts/presales.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import { HOME_DEFAULT_WINDOW } from "@blast/core/web/contracts/home.ts";
import type { BondingHeroSeed } from "#web/lib/backend-api/bonding.ts";

import { isHomeSectionShown, type HomeSectionPrefs } from "./home-sections.ts";
import { discoverQueryOf, type HomeViewState } from "./home-state.ts";

/** Home's server reads. The strict page passes the visitor's readers; the shared copy passes readers with no visitor. */
export type HomeReaders = Readonly<{
  coins: (query: HomeQuery) => Promise<HomeCoinsPage | null>;
  traders: (window: HomeV1Window) => Promise<HomeTradersPage | null>;
  posts: () => Promise<SocialFeedPage>;
  presales: () => Promise<FeaturedPresalesRead>;
  curves: () => Promise<BondingHeroSeed | null>;
}>;

const coinsPending = Symbol("coins pending");

/**
 * Start Home's visible reads together. Only the launch highlights gate the
 * first paint; a ready coins result paints directly and an unfinished one
 * streams into its card. A failed read is null, and the browser asks again.
 */
export async function loadHome(
  readers: HomeReaders,
  state: HomeViewState,
  sections: HomeSectionPrefs,
  rows: number,
  onFailure: (read: string) => void = (read) => recordMetric("social.home", { outcome: "error", read }),
) {
  const failed = (read: string) => () => { onFailure(read); return null; };
  const shown = (key: Parameters<typeof isHomeSectionShown>[1]) => isHomeSectionShown(sections, key);
  const coins = shown("coins") && state.source === "discover" ? readers.coins(discoverQueryOf(state, rows)).catch(failed("discover")) : null;
  const traders = shown("traders") ? readers.traders(HOME_DEFAULT_WINDOW).catch(failed("traders")) : null;
  const posts = shown("posts") ? readers.posts().catch(failed("posts")) : null;
  const [pinnedPresales, pinnedCurves, initial] = await Promise.all([
    readers.presales().catch(failed("pinned-presales")),
    readers.curves().then((seed) => seed ?? failed("pinned-curves")(), failed("pinned-curves")),
  ]).then(async ([presales, curves]) => [presales, curves, await Promise.race([coins, coinsPending] as const)] as const);
  return {
    coins: initial === coinsPending ? coins : initial,
    traders, posts,
    pinned: { presales: pinnedPresales, curves: pinnedCurves, seed: crypto.randomUUID() },
  };
}
