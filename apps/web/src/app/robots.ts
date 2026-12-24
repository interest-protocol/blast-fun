import type { MetadataRoute } from "next";
import { webConfig } from "#web/lib/server-config.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";

// Cache robots.txt for an hour.
export const revalidate = 3600;

export default function robots(): MetadataRoute.Robots {
  if (!webConfig().searchIndexingAllowed) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: {
      userAgent: "*",
      allow: "/",
    },
    sitemap: `${SITE_ORIGIN}/sitemap.xml`,
    host: SITE_ORIGIN,
  };
}
