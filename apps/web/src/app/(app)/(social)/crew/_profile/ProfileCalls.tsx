"use client";

import { useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import type { ProfileCall } from "@blast/core/web/contracts/profile-page.ts";
import { socialProfileItemsPath } from "@blast/core/web/contracts/profiles.ts";
import { postPath } from "@blast/core/web/contracts/item-routes.ts";
import type { FeedItem } from "@blast/core/web/contracts/items.ts";
import { ago, multiple, NO_VALUE, px } from "@blast/core/web/format.ts";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { coinCopy } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { STATUS_LABELS } from "#web/components/blast-ui/blocks/profile/presale-row-model.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { DataList, DataRow, ListSwitch } from "#web/components/blast-ui/DataList.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { feedItems, feedQuery } from "#web/components/social/feed-query.ts";
import { profileCallsQuery } from "#web/components/social/queries.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { MoreRows } from "./MoreRows.tsx";
import { LOOKING_BACK, noMatches } from "./ProfileTrades.tsx";

const VIEWS = [{ value: "all", label: "All" }, { value: "wins", label: "Wins" }] as const;
type View = (typeof VIEWS)[number]["value"];

/** One coin they called: what they said, when, and how it went since. */
type Call = Readonly<{
  id: string;
  coin: Readonly<{ presaleId: string; type: string | null; symbol: string; name: string; icon: string | null; verified: boolean }>;
  at: number;
  why: string | null;
  /** The price now over the price they came in at. */
  times: number | null;
  under: string | null;
  status: string;
  href: string;
}>;

const LIFE: Readonly<Record<string, string>> = { pending: "Upcoming", open: "Open", funded: "Funded", cancelled: "Cancelled", migrated: "Trading" };

function backed({ presale, multiple: times, entry_price_usd: entry, price_usd: price, last_commit_ms, why }: ProfileCall): Call {
  return {
    id: presale.presale_id, at: last_commit_ms, why: why?.trim() || null, times: times === null ? null : Number(times),
    under: entry !== null && price !== null ? px(Number(entry)) + " → " + px(Number(price)) : null,
    status: STATUS_LABELS[presale.status], href: presalePath(presale.presale_id),
    coin: { presaleId: presale.presale_id, type: presale.coin_type ?? null, symbol: presale.symbol, name: presale.name, icon: presale.icon_url, verified: presale.verified_team === true },
  };
}

/** What they wrote, as a row that opens the post. */
function written(item: FeedItem): Call[] {
  const { presale, why } = item;
  if (!presale || !why) return [];
  const { market } = presale;
  return [{
    id: item.entry_id, at: item.occurred_at_ms, why: why.text.trim(), times: market?.multiple == null ? null : Number(market.multiple),
    under: null, status: LIFE[presale.lifecycle] ?? "Presale", href: postPath(item.entry_id),
    coin: { presaleId: presale.presale_id, type: presale.coin_type ?? null, symbol: presale.symbol, name: presale.name, icon: presale.icon_url, verified: presale.verified_team === true },
  }];
}

/** A coin they backed and wrote about is one call: the money's row, opening the words when there are any. */
export function mergedCalls(calls: readonly ProfileCall[], items: readonly FeedItem[]): Call[] {
  const posts = items.flatMap(written);
  const said = new Map(posts.map(post => [post.coin.presaleId, post]));
  const money = calls.map(backed);
  const covered = new Set(money.map(call => call.coin.presaleId));
  return [
    ...money.map(call => {
      const post = said.get(call.coin.presaleId);
      return post ? { ...call, why: call.why ?? post.why, href: post.href } : call;
    }),
    ...posts.filter(post => !covered.has(post.coin.presaleId)),
  ].sort((a, b) => b.at - a.at);
}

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

function matchingCalls(calls: ReturnType<typeof mergedCalls>, view: View, query: string) {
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
  if (all.length) empty = noMatches("calls");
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
