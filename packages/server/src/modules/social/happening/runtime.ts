import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { getSocialConfig } from "@blast/core/modules/social/config/reader.ts";
import type { Pool } from "pg";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import type { HappeningDatabase } from "@blast/server/modules/social/happening/top-coins.ts";
import { socialFeedPool } from "@blast/server/modules/social/feed/runtime.ts";
import { sharedSocialRouteKit } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { createSocialHappeningRoute } from "@blast/server/modules/social/happening/route.ts";

/** Only a count cache miss pays for BEGIN and COMMIT. #1141 measured about a second of JIT
 * compilation on that read alone, beyond the 400 ms response budget. Keep prices on autocommit. */
export function happeningDatabase(replica: Pool): HappeningDatabase {
  return {
    ...autocommitReader(replica, "social", { label: "social.feed" }),
    countReader: {
      read: (text, values, rowMode) => withTransaction(replica,
        (tx) => tx.read(text, values, rowMode),
        { jit: false, label: "social.top_coin_counts" }),
    },
  };
}

/** The process's `GET /api/social/happening` handler: on the replica, like the feed. */
export function socialHappeningRoute(): ReturnType<typeof createSocialHappeningRoute> {
  return processSingleton("social.happening-route", () =>
    createSocialHappeningRoute({
      kit: sharedSocialRouteKit(),
      database: () => happeningDatabase(socialFeedPool()),
      config: getSocialConfig,
    }));
}
