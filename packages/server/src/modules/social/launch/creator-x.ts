import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import type { SocialDataClient } from "@blast/server/modules/social/social-data/client.ts";

function waitForLookup(result: Promise<string | null>, signal: AbortSignal): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    result.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/**
 * The stable X id behind a handle, for a new fee assignment. Every answer comes
 * from SocialData now: a handle can change hands, so nothing here is kept and
 * Home's profile cache (`home/x-followers.ts`) is never read. Publishers of the
 * same handle share a lookup that is still running, without tying it to any of them.
 */
export function creatorXLookup(client: Pick<SocialDataClient, "userByHandle"> | null, concurrency: number) {
  const slots = createSemaphore(concurrency);
  const pending = new Map<string, Promise<string | null>>();

  async function lookup(handle: string): Promise<string | null> {
    if (!client) throw new SocialRouteError("creator_x_unavailable");
    const release = await slots.acquire(0);
    try {
      const answer = await client.userByHandle(handle);
      if (answer.kind === "not_found") return null;
      if (answer.kind === "ok") return answer.id;
      const waitMs = "retryAfterMs" in answer ? answer.retryAfterMs : 0;
      throw new SocialRouteError("creator_x_unavailable", waitMs > 0 ? { retryAfterSeconds: Math.ceil(waitMs / 1_000) } : {});
    } finally {
      release();
    }
  }

  return async function resolve(handle: string, signal?: AbortSignal): Promise<string | null> {
    signal?.throwIfAborted();
    const key = handle.toLowerCase();
    let result = pending.get(key);
    if (!result) {
      result = lookup(key)
        .catch((error: unknown) => { throw error instanceof SocialRouteError ? error : new SocialRouteError("creator_x_unavailable"); })
        .finally(() => pending.delete(key));
      pending.set(key, result);
    }
    return signal ? waitForLookup(result, signal) : result;
  };
}
