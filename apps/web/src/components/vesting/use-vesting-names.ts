"use client";

import { useQueries } from "@tanstack/react-query";
import { traderProfileKey, RECENT_TRADES_LIMIT, type TraderProfileRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { loadTraderProfiles } from "#web/components/launchpad/activity/trader-profiles.ts";
import { confirmedNameQuery } from "#web/components/blast-ui/blocks/leaderboard/name-query.ts";
import { useRowsInView } from "#web/lib/use-rows-in-view.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { DirectoryRow } from "#web/lib/vesting/directory.ts";
import type { VestingHistoryEvent } from "@blast/core/modules/vesting/model.ts";
import { historyEntry } from "#web/lib/vesting/history-copy.ts";

/** Wallets to name on one row, as they were known at `at`. `id` is the row's `data-stat`. */
type NamedRow = Readonly<{ id: string; at: string | null; addresses: readonly (string | null)[] }>;

function peopleOf(group: readonly NamedRow[]) {
  const people = new Map<string, TraderProfileRequest>();
  for (const row of group) {
    if (row.at === null) continue;
    const timestampMs = Number(row.at);
    if (!Number.isSafeInteger(timestampMs)) continue;
    for (const address of row.addresses) {
      if (address) people.set(traderProfileKey({ address, timestampMs }), { address, timestampMs });
    }
  }
  return [...people.values()];
}

function profileBatches(rows: readonly NamedRow[], visible: ReadonlySet<string> | null, perRow: number) {
  // Keep the same query keys as the viewport moves. Each page of rows
  // fits the four-person profile endpoint, even when every address differs.
  const batches = new Map<string, TraderProfileRequest[]>();
  const size = Math.max(1, Math.floor(RECENT_TRADES_LIMIT / perRow));
  for (let i = 0; i < rows.length; i += size) {
    const group = rows.slice(i, i + size);
    if (!group.some(row => visible?.has(row.id))) continue;
    const people = peopleOf(group);
    if (people.length) batches.set(people.map(traderProfileKey).join(","), people);
  }
  return [...batches.values()];
}

// Public callsigns are scoped to the row's own time. A later account link
// cannot retroactively identify the wallet on an earlier schedule or event.
function usePublicNames(rows: readonly NamedRow[], perRow: number) {
  const [visible, observe] = useRowsInView(true);
  const client = useAppQueryClient();
  const batches = profileBatches(rows, visible, perRow);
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
    if (!visible?.has(row.id)) continue;
    for (const address of row.addresses) {
      const key = address + ":" + row.at;
      if (address && !callsigns.has(key) && !pending.has(key)) unnamed.add(address);
    }
  }
  const wallets = [...unnamed];
  const names = useQueries({ queries: wallets.map(confirmedNameQuery) }, client);
  const confirmed = new Map<string, string>();
  names.forEach((result, index) => {
    if (result.isSuccess && result.data) confirmed.set(wallets[index]!, result.data);
  });
  function nameAt(address: string, at: string | null) {
    return callsigns.get(address + ":" + at) ?? confirmed.get(address);
  }
  return { observe, nameAt };
}

/** The creator and beneficiary of each schedule in view. */
export function useVestingNames(rows: readonly DirectoryRow[]) {
  const { observe, nameAt } = usePublicNames(rows.map(row => (
    { id: row.schedule_id, at: row.created_timestamp_ms, addresses: [row.creator, row.beneficiary] })), 2);
  return { observe, name: (row: DirectoryRow, address: string) => nameAt(address, row.created_timestamp_ms) };
}

/** The one other person each History event in view names; your own wallet reads "You". */
export function useHistoryNames(events: readonly VestingHistoryEvent[], wallet: string) {
  const { observe, nameAt } = usePublicNames(events.map(event => {
    const { address } = historyEntry(event, wallet).person;
    return { id: event.event_id, at: event.timestamp_ms, addresses: [address === wallet ? null : address] };
  }), 1);
  return { observe, name: (event: VestingHistoryEvent, address: string) => nameAt(address, event.timestamp_ms) };
}
