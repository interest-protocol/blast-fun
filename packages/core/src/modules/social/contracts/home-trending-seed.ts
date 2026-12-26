import { HOME_DEFAULT_QUERY, HOME_RECENT_VOLUME_PARAM, socialHomePath, withHomeDiscoverDetails } from "./home.ts";

export const HOME_TRENDING_SEED_QUERY = {
  ...HOME_DEFAULT_QUERY,
  sort: "trending",
  limit: 12,
  presales: true,
} as const;

const trendingPath = new URL(
  withHomeDiscoverDetails(socialHomePath(HOME_TRENDING_SEED_QUERY)),
  "https://dev.blast.fun",
);
// Each copy of the page is matched by whether the request asks for the five-minute volume.
trendingPath.searchParams.delete(HOME_RECENT_VOLUME_PARAM);

/** Match the exact 24-hour document request. Opt-ins must have their own publisher keys. */
export function isLiveTrendingSeed(url: URL, recentVolume = false, hideZeroTrades = false): boolean {
  return url.pathname === trendingPath.pathname &&
    url.searchParams.size === trendingPath.searchParams.size + Number(recentVolume) + Number(hideZeroTrades) &&
    (!hideZeroTrades || url.searchParams.get("hide_zero_trades") === "1") &&
    (!recentVolume || url.searchParams.get(HOME_RECENT_VOLUME_PARAM) === "1") &&
    [...trendingPath.searchParams].every(([key, value]) => url.searchParams.get(key) === value);
}
