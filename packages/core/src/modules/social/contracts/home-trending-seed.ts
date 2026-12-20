import { HOME_DEFAULT_QUERY, socialHomePath, withHomeDiscoverDetails } from "./home.ts";

export const HOME_TRENDING_SEED_QUERY = {
  ...HOME_DEFAULT_QUERY,
  sort: "trending",
  limit: 12,
  presales: true,
} as const;
export const HOME_TRENDING_SEED_VOLUME_PARAM = "recent_volume";

const trendingPath = new URL(
  withHomeDiscoverDetails(socialHomePath(HOME_TRENDING_SEED_QUERY)),
  "https://dev.blast.fun",
);

/** Match the exact 24-hour document request. Opt-ins must have their own publisher keys. */
export function isLiveTrendingSeed(url: URL, recentVolume = false, hideZeroTrades = false): boolean {
  return url.pathname === trendingPath.pathname &&
    url.searchParams.size === trendingPath.searchParams.size + Number(recentVolume) + Number(hideZeroTrades) &&
    (!hideZeroTrades || url.searchParams.get("hide_zero_trades") === "1") &&
    (!recentVolume || url.searchParams.get(HOME_TRENDING_SEED_VOLUME_PARAM) === "1") &&
    [...trendingPath.searchParams].every(([key, value]) => url.searchParams.get(key) === value);
}

/** The SSR relay adds recent volume. Reject extra or duplicate flags rather than serving a different seed. */
export function trendingSeedVariant(url: URL) {
  const recentVolume = url.searchParams.has(HOME_TRENDING_SEED_VOLUME_PARAM);
  const hideZeroTrades = url.searchParams.has("hide_zero_trades");
  return isLiveTrendingSeed(url, recentVolume, hideZeroTrades) ? { recentVolume, hideZeroTrades } : null;
}
