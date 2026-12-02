import "server-only";

import { loadHome } from "#web/components/social/coin-home/home-load.ts";
import { HOME_ROWS_DEFAULT } from "#web/components/social/coin-home/home-rows.ts";
import { HOME_SECTIONS_DEFAULT } from "#web/components/social/coin-home/home-sections.ts";
import { viewStateOf } from "#web/components/social/coin-home/home-state.ts";

import { readSharedBondingHero } from "./bonding.ts";
import { readSharedFeaturedPresales } from "./presales.ts";
import { readFeedPageFromBackend, readHomeFromBackend, readHomeTradersFromBackend, SHARED_PAGE_READ } from "./social-reads.ts";

/**
 * Home for the shared copy of `/` and `/feed` (docs/security/page-cache.md):
 * the default view, sections and rows a visitor with no Home cookie gets, read
 * with no visitor. Every read finishes before the copy is stored, and
 * `failed` names any read that failed, so the twin can keep its last good copy.
 */
export async function readSharedHome() {
  const nowMs = Date.now();
  // The view of an address with no query, exactly as the strict page reads it.
  const state = viewStateOf(new URLSearchParams());
  const failed: string[] = [];
  const home = await loadHome({
    coins: (query) => readHomeFromBackend(query, SHARED_PAGE_READ),
    traders: (window) => readHomeTradersFromBackend(window, SHARED_PAGE_READ),
    posts: () => readFeedPageFromBackend(SHARED_PAGE_READ),
    presales: readSharedFeaturedPresales,
    curves: () => readSharedBondingHero().then((seed) => (seed?.answer.section.state === "unavailable" ? null : seed)),
  }, state, HOME_SECTIONS_DEFAULT, HOME_ROWS_DEFAULT, (read) => failed.push(read));
  const [coins, traders, posts] = await Promise.all([home.coins, home.traders, home.posts]);
  // A missing answer (404) stores no seed, so every visitor of the copy would read it again: refuse it too.
  for (const [read, value] of [["discover", coins], ["traders", traders], ["posts", posts]] as const) {
    if (value === null && !failed.includes(read)) failed.push(read);
  }
  return {
    ...home, coins, traders, posts,
    state, sections: HOME_SECTIONS_DEFAULT, rows: HOME_ROWS_DEFAULT,
    nowMs,
    failed,
  };
}
