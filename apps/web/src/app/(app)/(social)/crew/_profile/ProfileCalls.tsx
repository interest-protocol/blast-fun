"use client";

import { useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { socialProfileItemsPath } from "@blast/core/web/contracts/profiles.ts";
import { multiple, NO_VALUE } from "@blast/core/web/format.ts";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { DataList, ListSwitch, MissingRows, NoMatches, RowTime } from "#web/components/blast-ui/DataList.tsx";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { feedItems, feedQuery } from "#web/components/social/feed-query.ts";
import { profileCallsQuery } from "#web/components/social/queries.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { MoreRows } from "#web/components/blast-ui/MoreRows.tsx";
import { readAgain, readsOn } from "#web/components/blast-ui/reads-on.ts";
import { mergedCalls, type Call } from "./profile-calls.ts";

const VIEWS = [{ value: "all", label: "All" }, { value: "wins", label: "Wins" }] as const;
type View = (typeof VIEWS)[number]["value"];

function toneOf(times: number | null) {
  if (times === null || times === 1) return null;
  return times > 1 ? "up" : "down";
}

function CallRow({ call, nowMs }: Readonly<{ call: Call; nowMs: number }>) {
  const { coin, times } = call;
  return <CoinRow
    coin={{ ...coin, key: coin.presaleId }}
    href={call.href}
    note={call.under ?? <RowTime at={call.at} now={nowMs} />}
    sub={call.why ? <span title={call.why}>{call.why}</span> : coin.name}
    tone={toneOf(times)}
    value={times === null ? call.status || NO_VALUE : multiple(times)}
  />;
}

function matchingCalls(calls: readonly Call[], view: View, query: string) {
  const term = query.toLowerCase().trim();
  return calls.filter(call => (view === "all" || (call.times ?? 0) > 1) &&
    (!term || (call.coin.symbol + " " + call.coin.name + " " + (call.why ?? "")).toLowerCase().includes(term)));
}

/** The presales they backed and the coins they posted about are two reads, shown as one list. */
function useCalls(callsign: string, enabled: boolean) {
  const client = useAppQueryClient();
  const backed = useQuery({ ...profileCallsQuery(callsign), enabled, retry: false }, client);
  const posts = useInfiniteQuery({ ...feedQuery(socialProfileItemsPath(callsign), null), enabled }, client);
  const all = mergedCalls(backed.data?.calls ?? [], feedItems(posts.data));
  // A page that failed at the end has its own retry there.
  const unread = posts.isError && !posts.isFetchNextPageError;
  const failed = backed.isError || unread;
  return {
    all, posts, failed,
    pending: backed.isPending || posts.isPending || (!all.length && !failed && readsOn(posts)),
    retry: () => Promise.all([backed.isError && readAgain(backed), unread && readAgain(posts)]),
  };
}

type Calls = ReturnType<typeof useCalls>;

function NoCalls({ all, failed, posts, retry }: Calls) {
  if (all.length) return <NoMatches what="calls" />;
  if (failed) return <ActivityError title="Calls couldn’t load" retry={retry} />;
  return posts.isError ? <ActivityError title="Calls couldn’t load" /> : <EmptyActivity title="No calls yet" />;
}

/** Under the last row: a read that is missing from the rows above, and the next page. */
function endOf({ all, failed, posts, retry }: Calls) {
  const missing = failed && all.length > 0;
  if (!missing && !posts.hasNextPage) return undefined;
  return <>
    {missing ? <MissingRows text="Some calls are missing." retry={retry} /> : null}
    {posts.hasNextPage ? <MoreRows query={posts} /> : null}
  </>;
}

/** What this account called and why, newest first, with how each did since. */
export function ProfileCalls({ callsign, loading = false, nowMs }: Readonly<{ callsign: string; loading?: boolean; nowMs: number }>) {
  const calls = useCalls(callsign, !loading);
  const now = useNow(nowMs, 30_000);
  const [{ view, query }, set] = useState<Readonly<{ view: View; query: string }>>({ view: "all", query: "" });
  useListContent("profile:calls", { view, query }, set, { restoreOnMount: true });
  const shown = matchingCalls(calls.all, view, query);
  return <DataList
    label="Calls"
    columns={["Coin", "Since the call"]}
    items={shown}
    itemKey={call => call.id}
    row={call => <CallRow call={call} nowMs={now} />}
    pending={calls.pending}
    search={{ placeholder: "Search calls", value: query, onChange: calls.pending ? undefined : text => set({ view, query: text }) }}
    filter={<ListSwitch aria-label="Calls shown" items={VIEWS} value={view} onValueChange={next => set({ view: next, query })} />}
    nothing={!calls.all.length}
    empty={<NoCalls {...calls} />}
    end={endOf(calls)}
    virtual={shown.length > 60}
  />;
}
