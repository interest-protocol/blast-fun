import { observeMetric } from "@blast/core/lib/metrics.ts";
import type { AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import type { AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { SemaphoreTimeoutError, type Semaphore } from "@blast/server/lib/concurrency.ts";

/** Builds a board for each filter `take` returns. Until it calls `take`, more filters can join. */
export type FilterBatchBuild = (
  take: () => readonly AppHomeFilters[], readAt: (ms: number) => void,
) => Promise<readonly PromiseSettledResult<AppHome>[]>;

type Batch = { readonly filters: AppHomeFilters[]; readAtMs: number; boards: Promise<readonly PromiseSettledResult<AppHome>[]> };

/**
 * Filters asked for at about the same time share one build. The first opens a batch, waits `gatherMs` and then for a
 * slot; whoever comes before its rows are picked goes along, also in its
 * failure: a batch that gets no slot in `waitMs` tells all of them to retry. At most `maxWaiting` wait in one process, and the next is
 * told to retry, so arbitrary filters never pile up on a slow read. `key`: everything but the filters that changes a board.
 */
export function createFilterBatches(slots: Semaphore, { gatherMs, waitMs, maxWaiting }: Readonly<{ gatherMs: number; waitMs: number; maxWaiting: number }>) {
  const open = new Map<string, Batch>();
  const busy = () => {
    observeMetric("social.app_home.filtered", { outcome: "busy" });
    return new SocialRouteError("service_unavailable");
  };
  const run = async (key: string, batch: Batch, build: FilterBatchBuild) => {
    const take = () => {
      if (open.get(key) === batch) open.delete(key);
      return batch.filters;
    };
    try {
      await new Promise((resolve) => { setTimeout(resolve, gatherMs); });
      const release = await slots.acquire(waitMs).catch((error: unknown) => {
        throw error instanceof SemaphoreTimeoutError ? busy() : error;
      });
      try {
        return await build(take, (ms) => { batch.readAtMs = Math.min(batch.readAtMs, ms); });
      } finally {
        release();
      }
    } finally {
      take();
    }
  };
  return async (key: string, filters: AppHomeFilters, build: FilterBatchBuild, readAt: (ms: number) => void): Promise<AppHome> => {
    const waiting = [...open.values()].reduce((sum, batch) => sum + batch.filters.length, 0);
    if (waiting >= maxWaiting) throw busy();
    let batch = open.get(key);
    const place = batch?.filters.length ?? 0;
    if (batch) {
      batch.filters.push(filters);
    } else {
      batch = { filters: [filters], readAtMs: Number.POSITIVE_INFINITY, boards: Promise.resolve([]) };
      open.set(key, batch);
      batch.boards = run(key, batch, build);
    }
    const board = (await batch.boards)[place]!;
    readAt(batch.readAtMs);
    if (board.status === "rejected") throw board.reason;
    return board.value;
  };
}
