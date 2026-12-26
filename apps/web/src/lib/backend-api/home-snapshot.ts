import "server-only";

import { ingressHeaders } from "@blast/core/modules/backend-api/frontend-ingress.ts";
import { backendPrivateServerRead } from "@blast/server/private/relay.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import type { BackendPageReadDependencies } from "./private-page-read.ts";

type Snapshot<T> = { value: T; fresh: number; expires: number };
type SharedSlot<T> = {
  read: () => Promise<Snapshot<T> | undefined>;
  write: (snapshot: Snapshot<T>, ttl: number) => Promise<void>;
};
type Load<T> = (signal: AbortSignal, source: BackendPageReadDependencies) => Promise<T | null>;
type Finish = (task: () => Promise<void>) => void;

// Only accept Home's explicit public policy. Next's time-based revalidation alone
// can serve a stale value indefinitely after a failed refresh.
function lifetime(response: Response, started: number) {
  const h = response.headers;
  const policy = /^public, s-maxage=(\d+)(?:, stale-while-revalidate=(\d+))?$/.exec(h.get("cache-control") ?? "");
  if (!policy || response.status !== 200 || h.has("set-cookie")) return null;
  // The backend and the transport can both append the compression variant.
  if (h.get("vary")?.split(",").some(name => name.trim().toLowerCase() !== "accept-encoding")) return null;
  const age = Number(h.get("age") ?? 0);
  if (!Number.isSafeInteger(age) || age < 0) return null;
  const fresh = started + (Math.min(10, Number(policy[1])) - age) * 1000;
  return { fresh, expires: fresh + Math.min(20, Number(policy[2] ?? 0)) * 1000 };
}

/** One slot per fixed public Home query. Only validated data survives a request.
 * Concurrent renders share the fill, never the visitor's cookies or authorization.
 * A render can stop waiting before the bounded fill finishes for the next visitor. */
export function homeSnapshot<T>(load: Load<T>, now = Date.now, relay = backendPrivateServerRead, shared?: SharedSlot<T>) {
  let saved: Snapshot<T> | undefined;
  let pending: Promise<void> | undefined;
  let lookup: Promise<void> | undefined;
  return async (request: Headers, finish: Finish) => {
    // A cold instance can borrow a public result from this region. A slow or
    // unavailable cache must leave time for the normal backend read.
    if (shared && !pending && (!saved || now() >= saved.expires)) {
      lookup ??= Promise.race([
        shared.read().catch(() => undefined),
        new Promise<undefined>(resolve => setTimeout(resolve, 35)),
      ]).then(hit => {
        if (hit && now() < hit.expires && hit.fresh <= now() + 10_000 && hit.expires <= hit.fresh + 20_000) saved = hit;
      }).finally(() => { lookup = undefined; });
      await lookup;
    }
    const start = now();
    if (saved && start < saved.fresh) return Promise.resolve(saved.value);
    const stale = saved && start < saved.expires ? saved : undefined;
    if (pending) {
      // Only the initiating render may consume an uncacheable answer.
      if (stale) return Promise.resolve(stale.value);
      return pending.then(() => saved && now() < saved.expires ? saved.value : null);
    }
    const ingress = ingressHeaders(request);
    let policy: ReturnType<typeof lifetime> = null;
    let write: Promise<void> | undefined;
    const task = load(AbortSignal.timeout(1_500), {
      origin: SITE_ORIGIN,
      headers: async () => new Headers(ingress),
      relay: async (req) => {
        const response = await relay(req);
        policy = lifetime(response, start);
        return response;
      },
    }).then((value) => {
      if (value !== null) {
        saved = policy && now() < policy.expires ? { ...policy, value } : undefined;
        if (shared && saved) {
          const ttl = Math.ceil((saved.expires - now()) / 1000);
          if (ttl > 0) write = shared.write(saved, ttl).catch(() => undefined);
        }
      }
      return value;
    }).finally(() => { pending = undefined; });
    const settled = task.then(() => undefined, () => undefined);
    pending = settled;
    finish(async () => { await settled; await write; });
    return stale ? Promise.resolve(stale.value) : task;
  };
}
