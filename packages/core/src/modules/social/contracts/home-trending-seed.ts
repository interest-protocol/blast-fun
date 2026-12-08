import { HOME_DEFAULT_QUERY, socialHomePath, withHomeDiscoverDetails } from "./home.ts";

export const HOME_TRENDING_SEED_QUERY = {
  ...HOME_DEFAULT_QUERY,
  limit: 12,
  presales: true,
} as const;

const trendingPath = new URL(
  withHomeDiscoverDetails(socialHomePath(HOME_TRENDING_SEED_QUERY)),
  "https://dev.blast.fun",
);

/** Match only the unfiltered 24-hour Trending document read. */
export function isLiveTrendingSeed(url: URL): boolean {
  return url.pathname === trendingPath.pathname &&
    url.searchParams.size === trendingPath.searchParams.size &&
    [...trendingPath.searchParams].every(([key, value]) => url.searchParams.get(key) === value);
}
