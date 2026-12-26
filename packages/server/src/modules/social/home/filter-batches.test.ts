import assert from "node:assert/strict";
import { test } from "node:test";

import type { AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import type { AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import { createFilterBatches, type FilterBatchBuild } from "./filter-batches.ts";

const filterOf = (min_holders: number): AppHomeFilters => ({ new: { min_holders } });
/** A board that says which filter it was built for. */
const boardOf = (filters: AppHomeFilters) => ({ clock_ms: filters.new!.min_holders! }) as AppHome;

function setup({ maxWaiting = 8, waitMs = 1_000 } = {}) {
  const join = createFilterBatches(createSemaphore(1), { gatherMs: 5, waitMs, maxWaiting });
  const builds: number[] = [];
  const build: FilterBatchBuild = async (take, readAt) => {
    readAt(builds.length === 0 ? 20 : 10);
    const filters = take();
    builds.push(filters.length);
    return filters.map((filter) => (filter.new!.min_holders === 0
      ? { status: "rejected", reason: new Error("its own read failed") } : { status: "fulfilled", value: boardOf(filter) }));
  };
  const ask = async (min: number, { key = "board", using = build }: { key?: string; using?: FilterBatchBuild } = {}) => {
    const readAts: number[] = [];
    const board = await join(key, filterOf(min), using, (ms) => readAts.push(ms));
    return { min: board.clock_ms, readAts };
  };
  return { ask, build, builds };
}

test("filters asked for together share a build, each gets its own board, and one that fails fails alone", async () => {
  const { ask, builds } = setup();
  const [first, failed, third] = await Promise.allSettled([ask(5), ask(0), ask(7)]);
  assert.deepEqual(builds, [3]);
  assert.deepEqual(first, { status: "fulfilled", value: { min: 5, readAts: [20] } });
  assert.match(String(failed.status === "rejected" && failed.reason), /its own read failed/);
  assert.deepEqual(third, { status: "fulfilled", value: { min: 7, readAts: [20] } });
});

test("a filter joins until the rows are picked, the next build takes all who came later, and other settings never share", async () => {
  const { ask, build, builds } = setup();
  const loading = Promise.withResolvers<void>();
  const picked = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const slow: FilterBatchBuild = async (take, readAt) => {
    loading.resolve();
    await picked.promise;
    const boards = build(take, readAt);
    await finish.promise;
    return boards;
  };
  const first = ask(1, { using: slow });
  await loading.promise;
  const joined = ask(2);
  picked.resolve();
  await new Promise(setImmediate);
  const later = [ask(3), ask(4), ask(5, { key: "another board" })];
  finish.resolve();
  assert.deepEqual((await Promise.all([first, joined, ...later])).map(({ min }) => min), [1, 2, 3, 4, 5]);
  assert.deepEqual(builds, [2, 2, 1]);
});

test("past the limit a filter is told to retry, a batch that waits too long fails, and neither blocks the next", async () => {
  const { ask, build } = setup({ maxWaiting: 2, waitMs: 20 });
  const finish = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const running = ask(1, { using: async (take, readAt) => {
    const boards = await build(take, readAt);
    started.resolve();
    await finish.promise;
    return boards;
  } });
  await started.promise;
  const busy = { code: "service_unavailable" };
  const waiting = [ask(2), ask(3)];
  await assert.rejects(ask(4), busy);
  for (const answer of await Promise.allSettled(waiting)) assert.equal(answer.status === "rejected" && answer.reason.code, busy.code);
  finish.resolve();
  assert.equal((await running).min, 1);
  await assert.rejects(ask(6, { using: () => Promise.reject(new Error("the bases failed")) }), /the bases failed/);
  assert.equal((await ask(5)).min, 5);
});
