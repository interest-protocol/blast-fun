import { topTenQuery } from "#web/components/social/app-home/home-seeds.ts";
import { homeSnapshot } from "#web/lib/backend-api/home-snapshot.ts";
import { readRecentBuysFromBackend, readTrendingFromBackend } from "#web/lib/backend-api/social-reads.ts";

export { homeSeedState } from "#web/components/social/app-home/home-seeds.ts";

export const query = topTenQuery();
export const topTen = homeSnapshot((signal, source) => readTrendingFromBackend(query, signal, source));
export const recent = homeSnapshot(readRecentBuysFromBackend);
