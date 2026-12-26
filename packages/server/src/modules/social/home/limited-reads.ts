import { timed } from "@blast/core/lib/metrics.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { SemaphoreTimeoutError, type Semaphore } from "@blast/server/lib/concurrency.ts";

const WAIT_SAMPLE_RATE = 0.05;

/**
 * `db` sending at most `slots.limit` reads at once; the rest wait their turn without holding a connection
 * (the wait is `social.app_home.reads`). A read that waits past `waitMs` ends as `service_unavailable`, like
 * one the pool could not serve. A slot covers one statement, so no read ever waits on its own caller.
 */
export function limitedReads(db: ReadableDatabase, slots: Semaphore, waitMs: number): ReadableDatabase {
  return {
    async read(...args) {
      const release = await timed("social.app_home.reads", () => slots.acquire(waitMs), {}, { sampleRate: WAIT_SAMPLE_RATE })
        .catch((error: unknown) => {
          throw error instanceof SemaphoreTimeoutError ? new SocialRouteError("service_unavailable") : error;
        });
      try {
        return await db.read(...args);
      } finally {
        release();
      }
    },
  };
}
