import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { keepListedCoins } from "#web/lib/listed-coins.server.ts";
import { readSitemapLists } from "#web/lib/backend-api/sitemap-lists.ts";
import { sitemapEntries } from "#web/lib/sitemap-entries.ts";

// The backend signs the caller's platform address, so the sitemap renders per
// request; its lists are cached for an hour in readSitemapLists.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await keepListedCoins();
  return sitemapEntries(await readSitemapLists(await headers()));
}
