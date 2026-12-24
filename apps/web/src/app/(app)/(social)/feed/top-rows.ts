import { getCache } from "@vercel/functions";
import type { HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import { homeCoinsPageReadSchema } from "@blast/core/web/contracts/home-read-schemas.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { z } from "@blast/core/lib/zod.ts";
import { topTenQuery } from "#web/components/social/app-home/home-seeds.ts";
import { homeSnapshot } from "#web/lib/backend-api/home-snapshot.ts";
import { readTrendingFromBackend } from "#web/lib/backend-api/social-reads.ts";

export { homeSeedState } from "#web/components/social/app-home/home-seeds.ts";

export const query = topTenQuery();

// Only this fixed, anonymous ranking is shared. Never cache the visitor's
// document, personal filters, or account response.
const snapshot = z.strictObject({ fresh: z.int(), expires: z.int(), value: homeCoinsPageReadSchema });
const region = getCache({ namespace: "dev-home-top-ten-v1" });
const key = JSON.stringify(query);
export const topTen = homeSnapshot<HomeCoinsPage>(
  (signal, source) => readTrendingFromBackend(query, signal, source),
  Date.now, undefined,
  webConfig().canonicalDev ? {
    async read() {
      const result = snapshot.safeParse(await region.get(key));
      return result.success && result.data.value.window === "24h" && result.data.value.page === 1 ? result.data : undefined;
    },
    async write(data, ttl) {
      await region.set(key, data, { ttl, name: "Home Top 10" });
    },
  } : undefined,
);
