"use client";

import { useQueries } from "@tanstack/react-query";
import { traderProfileKey, RECENT_TRADES_LIMIT, type TraderProfileRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { loadTraderProfiles } from "#web/components/launchpad/activity/trader-profiles.ts";
import { confirmedNameQuery } from "#web/components/blast-ui/blocks/leaderboard/name-query.ts";
import { useRowsInView } from "#web/lib/use-rows-in-view.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { DirectoryRow } from "#web/lib/vesting/directory.ts";

function scheduledPeople(group: readonly DirectoryRow[]) {
  const people = new Map<string, TraderProfileRequest>();
  for (const row of group) {
    if (row.created_timestamp_ms === null) continue;
    const timestampMs = Number(row.created_timestamp_ms);
    if (!Number.isSafeInteger(timestampMs)) continue;
    for (const address of [row.creator, row.beneficiary]) {
      if (address) people.set(traderProfileKey({ address, timestampMs }), { address, timestampMs });
    }
  }
  return [...people.values()];
}

function profileBatches(rows: readonly DirectoryRow[], visible: ReadonlySet<string> | null) {
  // Keep the same query keys as the viewport moves. Each page of two rows
  // fits the four-person profile endpoint, even with two distinct addresses each.
  const batches = new Map<string, TraderProfileRequest[]>();
  const size = Math.max(1, Math.floor(RECENT_TRADES_LIMIT / 2));
  for (let i = 0; i < rows.length; i += size) {
    const group = rows.slice(i, i + size);
    if (!group.some(row => visible?.has(row.schedule_id))) continue;
    const people = scheduledPeople(group);
    if (people.length) batches.set(people.map(traderProfileKey).join(","), people);
  }
  return [...batches.values()];
}

// Public callsigns are scoped to the creation time. A later account link
// cannot retroactively identify the wallet on an earlier schedule.
export function useVestingNames(rows: readonly DirectoryRow[]) {
  const [visible, observe] = useRowsInView(true);
  const client = useAppQueryClient();
  const batches = profileBatches(rows, visible);
  const profiles = useQueries({ queries: batches.map(batch => ({
    queryKey: ["vesting", "public-names", batch],
    queryFn: ({ signal }: { signal: AbortSignal }) => loadTraderProfiles(batch, signal),
    staleTime: 60_000, refetchOnWindowFocus: true, retry: false,
  })) }, client);
  // Keep the last successful label while reading the page. A stale query
  // refreshes on focus or re-entry. A failed refresh clears the label.
  const callsigns = new Map<string, string>();
  const pending = new Set<string>();
  profiles.forEach((result, index) => {
    for (const person of batches[index]!) {
      const key = traderProfileKey(person);
      const profile = result.data?.[key];
      if (result.isSuccess && profile) callsigns.set(key, "@" + profile.callsign);
      if (result.isPending) pending.add(key);
    }
  });
  const unnamed = new Set<string>();
  for (const row of rows) {
    if (!visible?.has(row.schedule_id)) continue;
    for (const address of [row.creator, row.beneficiary]) {
      const key = address + ":" + row.created_timestamp_ms;
      if (address && !callsigns.has(key) && !pending.has(key)) unnamed.add(address);
    }
  }
  const wallets = [...unnamed];
  const names = useQueries({ queries: wallets.map(confirmedNameQuery) }, client);
  const confirmed = new Map<string, string>();
  names.forEach((result, index) => {
    if (result.isSuccess && result.data) confirmed.set(wallets[index]!, result.data);
  });
  function name(row: DirectoryRow, address: string) {
    return callsigns.get(address + ":" + row.created_timestamp_ms) ?? confirmed.get(address);
  }
  return { observe, name };
}
