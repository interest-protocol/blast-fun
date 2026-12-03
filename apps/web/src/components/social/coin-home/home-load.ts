import type { SocialFeedPage } from "@blast/core/modules/social/contracts/feed.ts";
import type { HomeCoinsPage, HomeQuery, HomeTradersPage, HomeV1Window } from "@blast/core/modules/social/contracts/home.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import { HOME_DEFAULT_WINDOW } from "@blast/core/web/contracts/home.ts";

import { isHomeSectionShown, type HomeSectionPrefs } from "./home-sections.ts";
import { discoverQueryOf, type HomeViewState } from "./home-state.ts";

/** Home's server reads. The strict page passes the visitor's readers; the shared copy passes readers with no visitor. */
export type HomeReaders = Readonly<{
  coins: (query: HomeQuery) => Promise<HomeCoinsPage | null>;
  traders: (window: HomeV1Window) => Promise<HomeTradersPage | null>;
  posts: () => Promise<SocialFeedPage>;
}>;

/**
 * Start Home's visible reads together. None gates the first paint: each
 * streams into its card. A failed read is null, and the browser asks again.
 */
export function loadHome(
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
  return { coins, traders, posts };
}
