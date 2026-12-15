"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { z } from "zod";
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

export function useDirectory(query: string | null) {
  return useInfiniteQuery({
    queryKey: ["blast", "vesting", "search", query],
    enabled: query !== "",
    initialPageParam: "",
    getNextPageParam: (last: z.infer<typeof page>) => last.next,
    queryFn: async ({ signal, pageParam }) => {
      const params = new URLSearchParams(query === null ? { browse: "1" } : { q: query });
      if (pageParam) params.set("after", pageParam);
      const response = await fetch("/api/vesting?" + params, { signal });
      if (!response.ok) throw new Error(response.status === 400 ? "Invalid search" : "Vesting unavailable");
      return page.parse(await response.json());
    },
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
