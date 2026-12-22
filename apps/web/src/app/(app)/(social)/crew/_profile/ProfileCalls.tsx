"use client";

import { useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { socialProfileItemsPath } from "@blast/core/web/contracts/profiles.ts";
import { ago, multiple, NO_VALUE } from "@blast/core/web/format.ts";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { coinCopy } from "#web/components/blast-ui/blocks/profile/coin-copy.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { DataList, DataRow, ListSwitch } from "#web/components/blast-ui/DataList.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { feedItems, feedQuery } from "#web/components/social/feed-query.ts";
import { profileCallsQuery } from "#web/components/social/queries.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { MoreRows } from "./MoreRows.tsx";
import { mergedCalls, type Call } from "./profile-calls.ts";
import { LOOKING_BACK, NoMatches } from "./ProfileTrades.tsx";

const VIEWS = [{ value: "all", label: "All" }, { value: "wins", label: "Wins" }] as const;
type View = (typeof VIEWS)[number]["value"];

function CallRow({ call, nowMs }: Readonly<{ call: Call; nowMs: number }>) {
  const { coin, times } = call;
  const age = ago(call.at, nowMs);
  const tone = times === null || times === 1 ? null : times > 1 ? "up" as const : "down" as const;
  return <DataRow
    copy={coinCopy(coin.type, coin.symbol)}
    href={call.href}
    mark={<CoinMark showInitial size={40} coin={{ key: coin.presaleId, coinType: coin.type ?? undefined, symbol: coin.symbol, iconUrl: coin.icon }} />}
    name={coin.symbol}
    note={call.under ?? (age === "now" ? "now" : age + " ago")}
    sub={call.why ? <span title={call.why}>{call.why}</span> : coin.name}
    title={coin.name}
    tone={tone}
    value={times === null ? call.status || NO_VALUE : multiple(times)}
    verified={coin.verified}
  />;
}

function matchingCalls(calls: readonly Call[], view: View, query: string) {
  const term = query.toLowerCase().trim();
  return calls.filter(call => (view === "all" || (call.times ?? 0) > 1) &&
    (!term || (call.coin.symbol + " " + call.coin.name + " " + (call.why ?? "")).toLowerCase().includes(term)));
}

/** What this account called and why, newest first, with how each did since. */
export function ProfileCalls({ callsign, loading = false, nowMs }: Readonly<{ callsign: string; loading?: boolean; nowMs: number }>) {
  const client = useAppQueryClient();
  const calls = useQuery({ ...profileCallsQuery(callsign), enabled: !loading, retry: false }, client);
  const posts = useInfiniteQuery({ ...feedQuery(socialProfileItemsPath(callsign), null), enabled: !loading }, client);
  const now = useNow(nowMs, 30_000);
  const [{ view, query }, set] = useState<Readonly<{ view: View; query: string }>>({ view: "all", query: "" });
  useListContent("profile:calls", { view, query }, set, { restoreOnMount: true });
  const pending = calls.isPending || posts.isPending;
  const all = mergedCalls(calls.data?.calls ?? [], feedItems(posts.data));
  const shown = matchingCalls(all, view, query);
  // A page that failed at the end has its own retry there.
  const unread = posts.isError && !posts.isFetchNextPageError;
  const failed = calls.isError || unread;
  const retry = () => {
    if (calls.isError) void calls.refetch();
    if (unread) void posts.refetch();
  };
  let empty = <EmptyActivity title="No calls yet" />;
  if (all.length) empty = <NoMatches what="calls" />;
  else if (failed) empty = <ActivityError title="Calls could not load" retry={retry} />;
  else if (posts.hasNextPage) empty = LOOKING_BACK;
  const missing = failed && all.length > 0;
  return <DataList
    label="Calls"
    columns={["Coin", "Since the call"]}
    items={shown}
    itemKey={call => call.id}
    row={call => <CallRow call={call} nowMs={now} />}
    pending={pending}
    search={{ placeholder: "Search calls", value: query, onChange: pending ? undefined : text => set({ view, query: text }) }}
    filter={<ListSwitch aria-label="Calls shown" items={VIEWS} value={view} onValueChange={next => set({ view: next, query })} />}
    empty={empty}
    end={missing || posts.hasNextPage ? <>
      {missing ? <><span>Some calls are missing.</span><KitButton size="sm" variant="line" onClick={retry}>Try again</KitButton></> : null}
      {posts.hasNextPage ? <MoreRows query={posts} /> : null}
    </> : undefined}
    virtual={shown.length > 60}
  />;
}
