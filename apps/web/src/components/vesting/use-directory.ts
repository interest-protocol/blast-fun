"use client";

import { useInfiniteQuery, useQueries } from "@tanstack/react-query";
import { z } from "@blast/core/lib/zod.ts";
import { isContinuousLinear } from "@blast/core/modules/vesting/model.ts";
import { publicVestingSchema } from "@blast/core/modules/vesting/responses.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useBoundaryClock } from "#web/components/blast-ui/use-boundary-clock.ts";
import { directoryAmounts, nextRelease, type DirectoryRow } from "#web/lib/vesting/directory.ts";

const page = z.object({
  schedules: z.array(publicVestingSchema.extend({ developer: z.string().nullable() })),
  next: z.string().nullable(),
  aggregate: z.object({ made: z.boolean(), receives: z.boolean(), remaining: z.string().regex(/^\d+$/) }).optional(),
});

async function readDirectory(query: string | null, after: string, signal: AbortSignal) {
  const params = new URLSearchParams(query === null ? { browse: "1" } : { q: query });
  if (after) params.set("after", after);
  const response = await fetch("/api/vesting?" + params, { signal });
  if (!response.ok) throw new Error(response.status === 400 ? "Invalid search" : "Vesting unavailable");
  return page.parse(await response.json());
}

/** All of each wallet's schedules, in order; undefined for a wallet not read, or with more than one page. */
export function useWalletSchedules(wallets: readonly string[]) {
  const reads = useQueries({
    queries: wallets.map(wallet => ({
      queryKey: ["blast", "vesting", "search", wallet, "first"],
      queryFn: ({ signal }: { signal: AbortSignal }) => readDirectory(wallet, "", signal),
      staleTime: 10_000,
      retry: false,
    })),
  }, useAppQueryClient());
  return {
    schedules: reads.map(read => read.data?.next === null ? read.data.schedules : undefined),
    pending: reads.some(read => read.isPending),
    updatedAt: Math.max(0, ...reads.map(read => read.dataUpdatedAt)),
  };
}

export function useDirectory(query: string | null) {
  return useInfiniteQuery({
    queryKey: ["blast", "vesting", "search", query],
    enabled: query !== "",
    initialPageParam: "",
    getNextPageParam: (last: z.infer<typeof page>) => last.next,
    queryFn: ({ signal, pageParam }) => readDirectory(query, pageParam, signal),
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    retry: false,
  }, useAppQueryClient());
}

/** Update on a positive unlock. Continuous schedules jump to the last release after the first. */
export function useReleaseClock(rows: readonly DirectoryRow[], timestamp: number, mode: "amounts" | "list" | "alerts" = "amounts") {
  return BigInt(useBoundaryClock(clock => {
    let earliest = Infinity;
    for (const row of rows) {
      const next = nextRelease(row, BigInt(clock));
      if (next === null) continue;
      earliest = Math.min(earliest, Number(next));
      // One local clock for the list. Never poll the API just to update a countdown.
      if (mode === "list") earliest = Math.min(earliest, clock + 60_000);
      if (mode !== "alerts" && isContinuousLinear(row.terms) && directoryAmounts(row, BigInt(clock))?.vested)
        earliest = Math.min(earliest, clock + 30_000);
    }
    return Number.isFinite(earliest) ? earliest : null;
  }, timestamp));
}
