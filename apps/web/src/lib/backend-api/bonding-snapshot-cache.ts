import "server-only";

import { getCache, waitUntil } from "@vercel/functions";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { bondingBrowserAuditRun } from "@blast/core/modules/backend-api/bonding-origin-audit.ts";
import { parseDiscoveryResponse } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { bondingCatalogPath } from "#web/lib/bonding-catalog.ts";
import { boundedPageText } from "#web/lib/backend-api/private-page-read.ts";
import { discoveryNext, discoveryRows, withoutTestLaunches } from "#web/lib/test-launches.ts";
import type { BondingCatalogSeed } from "./bonding.ts";

const CACHE_SECONDS = 5;
const MAX_CACHED_READ_AGE_MS = 8_000;
const MAX_SOURCE_AGE_MS = 15_000;
const CATALOG_PATH = bondingCatalogPath("bonding", "progress", "", null);
export const FEATURED_PATH = "/api/launchpad/discovery?catalog=featured";

type Read = "featured" | "catalog";

function key(scope: string, read: Read) {
  return `bonding-first-screen-v2:${scope}:${read}`;
}

export function canSeedBondingSnapshot(snapshot: BondingCatalogSeed, read: Read, now: number): boolean {
  const { section } = snapshot.answer;
  if (section.state !== "available" && section.state !== "empty") return false;
  const sourceTime = section.provenance?.timestampMs;
  if (sourceTime == null || sourceTime > now || now - sourceTime > MAX_SOURCE_AGE_MS ||
    snapshot.nowMs > now || now - snapshot.nowMs > MAX_CACHED_READ_AGE_MS) return false;
  return read !== "catalog" || discoveryRows(snapshot.answer) > 0 || discoveryNext(snapshot.answer) === null;
}

export function bondingSnapshotFill(request: Request, scope: string | undefined) {
  if (!scope || request.method !== "GET" || request.headers.has("x-blast-partner-key")) return;
  const run = bondingBrowserAuditRun(request);
  if (!run?.startsWith("bcache-candidate-")) return;
  const url = new URL(request.url);
  const path = url.pathname + url.search;
  const read = path === FEATURED_PATH ? "featured" : path === CATALOG_PATH ? "catalog" : null;
  if (url.origin !== "https://dev.blast.fun" || !read) return;

  const cacheKey = key(scope, read);
  const nowMs = Date.now();
  return (response: Response) => {
    if (response.status !== 200) return;
    const stored = store(response.clone(), read);
    waitUntil(stored);
    return stored;

    async function store(copy: Response, read: Read) {
      try {
        const body = await boundedPageText(copy, 128 * 1024, "Bonding snapshot unavailable");
        const answer = withoutTestLaunches(parseDiscoveryResponse(JSON.parse(body)));
        const snapshot = { answer, nowMs };
        if (!canSeedBondingSnapshot(snapshot, read, Date.now())) {
          observeMetric("bonding.snapshot_fill", { run, read, outcome: "unusable" });
          return;
        }
        await getCache().set(cacheKey, snapshot, { ttl: CACHE_SECONDS });
        observeMetric("bonding.snapshot_fill", { run, read, outcome: "write_attempted" });
      } catch {
        observeMetric("bonding.snapshot_fill", { run, read, outcome: "unavailable" });
      }
    }
  };
}

/** A cache miss is left to the gated browser route, which owns the origin read and fill. */
export async function readCachedBondingSnapshot(scope: string, read: Read): Promise<BondingCatalogSeed | null> {
  const value = await getCache().get(key(scope, read));
  if (!value || typeof value !== "object" || !("nowMs" in value) ||
    typeof value.nowMs !== "number" || !Number.isFinite(value.nowMs) || !("answer" in value)) {
    return null;
  }
  return { nowMs: value.nowMs, answer: parseDiscoveryResponse(value.answer) };
}
