"use client";

import { useQuery } from "@tanstack/react-query";
import { withAnyAbort } from "#web/lib/any-abort.ts";
import { browserConnectivity } from "#web/lib/live-stream/connectivity.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { HEALTH_POLL_MS, HEALTH_STALE_MS, serviceHealthSchema, type ServiceHealth } from "@blast/core/modules/service-health/contracts.ts";

export type PriceStatus = "Connecting" | "Live" | "Recovered" | "Reconnecting" | "Syncing" | "Partial" | "Last available";

/** A page's first live prices also wait for their ticket, so until then a page is starting, not late. */
export const FIRST_JOIN_MS = 5_000;

export function priceWarning(prices?: PriceStatus): string | null {
  switch (prices) {
    case "Last available": return "Showing last available launches";
    case "Partial": return "Some prices may be delayed";
    case "Syncing":
    case "Reconnecting": return `${prices} · Prices may be delayed`;
    default: return null;
  }
}

// One poll for the shell's status and every page that asks whether lists are late.
/** A health answer that was not OK; a 4xx means the route is off or gated, not that the backend is down. */
export class HealthReadError extends Error {
  readonly status: number;

  constructor(status: number) {
    super("Health check unavailable.");
    this.status = status;
  }
}

/**
 * One health answer, plus what this browser's own round trip to it took.
 * The server's trips are its own: this is the one the person is waiting on.
 */
export type HealthRead = ServiceHealth & Readonly<{ readMs: number }>;

export function useHealthRead(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["service-health"],
    async queryFn({ signal }): Promise<HealthRead> {
      const started = performance.now();
      const ended = browserConnectivity.asking();
      const body = await withAnyAbort([signal], 5_000, async (deadline): Promise<unknown> => {
        const response = await fetch("/api/social/health", { cache: "no-store", signal: deadline }).catch((error: unknown) => {
          ended(error instanceof TypeError ? false : null);
          throw error;
        });
        ended(true);
        if (!response.ok) throw new HealthReadError(response.status);
        return response.json();
      });
      const readMs = Math.max(0, Math.round(performance.now() - started));
      return { ...serviceHealthSchema.parse(body), readMs };
    },
    staleTime: HEALTH_STALE_MS,
    refetchInterval: (query) => pollInterval(HEALTH_POLL_MS, query),
    refetchOnWindowFocus: "always",
    networkMode: "always",
    retry: false,
  }, useAppQueryClient());
}

/**
 * True while the backend that serves lists is degraded or down: a fresh health read says so,
 * or, with no fresh read, the relay cannot reach it (5xx, timeout). One failed poll after a fresh
 * healthy read, an offline browser or an answer that does not parse is not "late".
 * Only lists with no rows give way to the page-level line.
 */
export function useListsLate(): boolean {
  const health = useHealthRead();
  // A stale answer still counts while its refetch is in flight, so lists do not flash their own empty states.
  if (health.data && (!health.isStale || health.isFetching)) return health.data.backend !== "healthy";
  const error = health.error;
  if (error instanceof HealthReadError) return error.status >= 500;
  return error instanceof DOMException && error.name === "TimeoutError";
}

// One line on what a person will notice, instead of the raw connection words.
export function impactLine(backend: ServiceHealth["backend"] | null, sui: ServiceHealth["sui"]["status"] | null): string | null {
  const lists = backend !== null && backend !== "healthy";
  const chain = sui !== null && sui !== "healthy";
  if (lists && chain) return "Coin lists may be late or empty, and trades may confirm slowly.";
  if (lists) return "Coin lists may be late or empty. Your balances are safe.";
  if (chain) return "Trades and balances may update slowly.";
  return null;
}

const backendLabels = { healthy: "Online", degraded: "Degraded", unavailable: "Unavailable" };
const suiLabels = { healthy: "Online", stale: "Delayed", unavailable: "Unavailable" };

/** Milliseconds while they read as milliseconds; past a second a trader reads "2.9 s" faster than four digits. */
function trip(latencyMs: number): string {
  return latencyMs < 1_000 ? `${latencyMs} ms` : `${(latencyMs / 1_000).toFixed(1)} s`;
}

/**
 * What each connection row reads. A healthy connection shows the round trip
 * measured on the path that serves it, because the number says both "up" and
 * "fast"; a hurt one keeps the word, which is what matters then.
 *
 * The rows differ in who did the measuring. The browser's figure is the whole
 * wait for the answer, this link plus whatever the server spent fetching it,
 * so its row is named for the wait and not for the trader's connection: a
 * hanging Sui node must never read as a slow link. The other two are the
 * server's own trips to the backend and to its Sui node, which no browser can
 * measure. An older server sends neither, and those rows fall back to the word.
 * Before the first answer there is nothing to read: null, drawn as a skeleton.
 */
export function connectionLabels(health: HealthRead | null): Readonly<{ you: string | null; backend: string | null; sui: string | null }> {
  if (!health) return { you: null, backend: null, sui: null };
  const serverTrip = (latencyMs: number | null, label: string) => (latencyMs === null ? label : trip(latencyMs));
  return {
    you: trip(health.readMs),
    backend: health.backend === "healthy"
      ? serverTrip(health.latencyMs.backend, backendLabels.healthy)
      : backendLabels[health.backend],
    sui: health.sui.status === "healthy"
      ? serverTrip(health.latencyMs.sui, suiLabels.healthy)
      : suiLabels[health.sui.status],
  };
}
