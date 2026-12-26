"use client";

import { useContext } from "react";
import { NOT_OPEN_YET, opensAt, timeLeft } from "@blast/core/web/format.ts";
import { PHASE_LABEL } from "@blast/core/modules/presale/presentation.ts";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { presaleCoin } from "#web/components/blast-ui/blocks/profile/presale-row-model.ts";
import { PRESALE_COLUMNS } from "#web/components/blast-ui/blocks/profile/tool-tabs.ts";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { DataList, NoMatches } from "#web/components/blast-ui/DataList.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { useListSearch } from "#web/components/blast-ui/use-list-search.ts";
import { useCommitClock } from "../commit/commit-clock.ts";
import { useSocialViewer } from "../SignInGate.tsx";
import { SocialAccountContext } from "../use-social-account.ts";
import { useWatchedChanges } from "./watched-changes.ts";
import { useWatchlistRows } from "./Watchlist.tsx";
import { rowOfSummary, watchedCoin, watchlistLine, watchlistOrder, type WatchlistRow } from "./watchlist-model.ts";

/** An open sale's time ticks every second; the clock redraws only this text. The server's time first, so the markup matches. */
function TimeLeft({ end, serverNowMs }: Readonly<{ end: number; serverNowMs: number }>) {
  const now = useCommitClock(true) || serverNowMs;
  return <>{timeLeft(Math.max(end - now, 0))} left</>;
}

function Opening({ start }: Readonly<{ start: number }>) {
  const open = opensAt(start);
  return open === null ? NOT_OPEN_YET : <DateStamp at={open} plain />;
}

/** The line under the ticker: what a coin that trades has made, or that this is still a presale. */
function rowNote(item: WatchlistRow, nowMs: number): string {
  if (item.phase !== "trading") return `Presale · ${item.name}`;
  return item.multiple === null ? item.name : watchlistLine(item, nowMs);
}

/** The figure and the line under it, by where the presale stands. */
function figures(item: WatchlistRow, nowMs: number, change: number | null | undefined) {
  const coin = watchedCoin(item, change);
  if (coin?.move === "loading") return { value: coin.price, note: <SkeletonText>+0.00%</SkeletonText> };
  if (coin) return { value: coin.price, note: coin.move?.text, noteTone: coin.move?.tone };
  if (item.phase === "open") return { value: item.fill_pct + "%", note: <TimeLeft end={item.end_ms} serverNowMs={nowMs} /> };
  if (item.phase === "pending") return { value: <Opening start={item.start_ms} />, note: "Opens" };
  return { value: PHASE_LABEL[item.phase] };
}

export function FollowingList({ items, status, changes, nowMs, onRetry, errorMessage }: Readonly<{
  items: readonly WatchlistRow[]; status: "loading" | "ready" | "error" | "visitor"; nowMs: number; onRetry?: () => void; errorMessage?: string;
  /** Each coin's last 24 hours; a coin still being read is missing. */
  changes?: ReadonlyMap<string, number | null>;
}>) {
  const { field, matches, searching, clear } = useListSearch("profile:presales:saved", "Followed presales");
  const pending = status === "loading" && !items.length;
  let empty = <EmptyActivity title="No followed presales yet" />;
  if (status === "error" && !items.length) empty = <ActivityError title="Followed presales couldn’t load" retry={onRetry}>
    {errorMessage ? <DiagnosticText message={errorMessage} /> : null}</ActivityError>;
  else if (searching && items.length) empty = <NoMatches what="presales" onClear={clear} />;
  return <DataList columns={PRESALE_COLUMNS.saved} empty={empty} label="Followed presales" pending={pending} search={field(!pending)}
    items={watchlistOrder(items).filter(item => matches(item.symbol, item.name))} itemKey={item => item.presale_id}
    row={item => <CoinRow {...presaleCoin({ ...item, verified_team: item.verifiedTeam })} {...figures(item, nowMs, changes ? changes.get(item.presale_id) : null)}
      sub={rowNote(item, nowMs)} />} />;
}

/** The presales this account follows, coins first, with live prices. */
export function FollowingPresales({ nowMs }: Readonly<{ nowMs: number }>) {
  const { rows, signedIn, retry } = useWatchlistRows();
  const viewer = useSocialViewer();
  const account = useContext(SocialAccountContext);
  // Signed in without a list: the account is still on its way, or it could not be read.
  const missing = !signedIn && (viewer.sessionPending || viewer.signedIn);
  const failed = missing && account?.status === "error";
  const status = failed ? "error" : signedIn || missing ? rows?.status ?? "loading" : "visitor";
  const items = rows?.items.map(item => rowOfSummary(item.presale)) ?? [];
  return <FollowingList changes={useWatchedChanges(items)} errorMessage={rows?.errorMessage} items={items} nowMs={nowMs}
    onRetry={failed ? account.refresh : retry} status={status} />;
}
