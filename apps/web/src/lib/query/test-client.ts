import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";

import { makeQueryClient } from "./client";

/**
 * A client for tests (OA-38): no retries and no garbage-collection delay, so a
 * failure surfaces at once and nothing outlives the test. Everything else is
 * the app's defaults (`staleTime`, no refetch on focus), so a test sees the
 * same dedupe and freshness the app does. Override per test, e.g.
 * `createTestQueryClient({ queries: { retry: 2, retryDelay: 0 } })` to drive
 * the retry path.
 */
export function createTestQueryClient(
  overrides: Readonly<{ queries?: Record<string, unknown>; mutations?: Record<string, unknown> }> = {},
): QueryClient {
  return makeQueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, ...overrides.queries },
      mutations: { retry: false, ...overrides.mutations },
    },
  });
}

/** `children` under `client` (a test's `QueryProvider`), without JSX so plain `.ts` tests can use it. */
export function withQueryClient(client: QueryClient, children: ReactNode) {
  return createElement(QueryClientProvider, { client }, children);
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Real time, kept out of reach of a test that freezes `performance.now` for the code under test. */
const clock = performance.now.bind(performance);

/**
 * Waits until no query or mutation of `client` is fetching, and the
 * observers have heard of it (TanStack Query tells them on a later macrotask):
 * a test's "settle".
 *
 * The budget is real time, so it measures the machine as much as the code. At two seconds a busy box
 * failed chart tests that had nothing wrong with them. It bounds a query that never finishes, which is
 * worth seconds, not speed: a settle that works returns as soon as the queries are idle and never waits
 * for this, so a longer budget costs a passing test nothing. One slow render can use all of it, so only a
 * query that is still fetching fails.
 */
export async function settleQueries(client: QueryClient, timeoutMs = 10_000): Promise<void> {
  const deadline = clock() + timeoutMs;
  for (let idle = 0; idle < 3; ) {
    await tick();
    idle = client.isFetching() === 0 && client.isMutating() === 0 ? idle + 1 : 0;
    if (idle === 0 && clock() > deadline) throw new Error("Queries did not settle.");
  }
}
