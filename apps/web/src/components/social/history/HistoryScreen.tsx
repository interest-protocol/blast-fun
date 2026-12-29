"use client";

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { NO_VALUE, px, shortAddress, shortDollars } from "@blast/core/web/format.ts";
import type { HistoryLike, HistoryRecord } from "@blast/core/web/contracts/history.ts";
import { postIdOf } from "@blast/core/web/contracts/item-routes.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { ListFrame, VisitedSwitch } from "#web/components/blast-ui/blocks/profile/tool-frames.tsx";
import { HISTORY_COLUMNS, HISTORY_NAMES, HISTORY_TAB_NAMES, HISTORY_TABS, historyTabOf, type HistoryList } from "#web/components/blast-ui/blocks/profile/tool-tabs.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { DataList, DataRow, NoMatches, RowTime } from "#web/components/blast-ui/DataList.tsx";
import { CloseIcon } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { readAgain } from "#web/components/blast-ui/reads-on.ts";
import { PageTabs } from "#web/components/blast-ui/PageTabs.tsx";
import { useListSearch } from "#web/components/blast-ui/use-list-search.ts";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { SocialAccountContext } from "../use-social-account.ts";
import { SignInLink } from "../SignInGate.tsx";
import { marketClock, marketPoll, unlistedKeys } from "../coin-home/market-batch.ts";
import { coinsByIdsQuery } from "../coin-home/home-client.ts";
import { newerHomePrice, useHomePrices } from "../coin-home/use-home-prices.ts";
import { recentMarketBatches, recentPath } from "../recent-coins/recent-coins.ts";
import { historyQuote, sinceVisit } from "./history.ts";
import { pruneGuestVisits, readLikes, readVisits, saveHistory, useHistoryOwner } from "./visits.ts";
import styles from "./HistoryScreen.module.css";

type Tab = Exclude<HistoryList, "transactions">;
type OnVisited = (list: "coins" | "wallets") => void;
type Owner = NonNullable<ReturnType<typeof useHistoryOwner>>;
type Row = HistoryRecord | HistoryLike;
type Quote = ReturnType<typeof historyQuote>;

function useQuotes(records: HistoryRecord[], enabled: boolean, now: number) {
  const coins = enabled ? records.flatMap(({ visit }) => visit.kind === "coin"
    ? [{ ...visit, coinType: visit.key, iconUrl: null }] : []) : [];
  const batches = recentMarketBatches(coins, "");
  const reads = useQueries({ queries: batches.map(ids => ({
    ...coinsByIdsQuery(ids, "24h", 1, "market"),
    refetchInterval: marketPoll,
  })) }, useAppQueryClient());
  const pages = reads.flatMap(read => read.isSuccess && !read.failureCount ? [read.data] : []);
  const latest = useHomePrices(pages.flatMap(page => page.coins), enabled);
  const quotes = new Map<string, Quote>();
  for (const page of pages) {
    for (const id of unlistedKeys(page)) {
      const coin = coins.find(item => (item.presaleId ?? item.coinType) === id);
      if (coin) quotes.set(coin.coinType, null);
    }
    for (const row of page.coins) {
      const key = coinKey(row.coin_type);
      if (!key || !coins.some(coin => coin.coinType === key && coin.presaleId === row.presale_id)) continue;
      const { as_of } = marketClock(page, row.presale_id ?? row.coin_type);
      quotes.set(key, historyQuote(row, newerHomePrice(latest, row, as_of.checkpoint), as_of.timestamp_ms, now));
    }
  }
  // Who is behind a coin does not depend on its price: an old or missing one keeps the mark.
  const verified = new Set(pages.flatMap(page => page.coins).filter(row => row.verified_team).map(row => coinKey(row.coin_type)));
  return { quotes, verified, excluded: reads.flatMap(read => read.data?.excluded ?? []).join(","),
    pending: reads.some(read => read.isPending), failed: reads.some(read => read.isError), retry: () => Promise.all(reads.map(read => read.isError && readAgain(read))) };
}

function belongs(item: Row, tab: Tab) {
  if ("visit" in item) return tab === (item.visit.kind === "coin" ? "coins" : "wallets");
  return tab === "likes";
}

/** What a search looks through on one row. */
function wordsOf(item: Row) {
  if (!("visit" in item)) return [item.text, item.author, item.symbol];
  return item.visit.kind === "coin" ? [item.visit.symbol, item.visit.key] : [item.visit.key];
}

/** The coin a liked post is about, by the post's own artwork: two coins can share a ticker. */
function LikedCoin({ symbol, artwork }: Pick<HistoryLike, "symbol" | "artwork">) {
  if (!symbol && !artwork) return NO_VALUE;
  return <span className={styles.liked}>
    <CoinMark size={18} coin={{
      key: artwork?.presaleId ?? "unknown", coinType: artwork?.coinType ?? undefined,
      iconUrl: artwork?.iconUrl ?? null, symbol: symbol ?? undefined,
    }} />
    {symbol ?? "Coin"}
  </span>;
}

function LikeRow({ item, now }: Readonly<{ item: HistoryLike; now: number }>) {
  return <DataRow
    href={"/p/" + postIdOf(item.id)}
    mark={<AvatarBall decorative name={item.author || "Post"} />}
    name={item.author ? "@" + item.author : "Post"}
    note={<RowTime at={item.at} now={now} />}
    sub={item.text.trim() || undefined}
    value={<LikedCoin symbol={item.symbol} artwork={item.artwork} />}
  />;
}

type VisitProps = Readonly<{ item: HistoryRecord; now: number; quote: Quote; verified: boolean; busy: boolean; onRemove: () => void }>;

function VisitRow({ item, now, quote, verified, busy, onRemove }: VisitProps) {
  const { visit, at } = item;
  const remove = (name: string) => <IconButton size="lg" tone="muted" aria-label={"Remove " + name + " from history"} disabled={busy} onClick={onRemove}><CloseIcon /></IconButton>;
  if (visit.kind === "coin") return <VisitedCoin visit={visit} at={at} now={now} quote={quote} verified={verified} action={remove(visit.symbol)} />;
  const wallet = visit.kind === "wallet";
  const name = wallet ? shortAddress(visit.key) : "@" + visit.key;
  return <DataRow
    action={remove(name)}
    copy={wallet ? { value: visit.key, label: `Copy the full address ${name}` } : undefined}
    href={wallet ? walletPagePath(visit.key) : profilePath(visit.key)}
    mark={<AvatarBall decorative name={visit.key} toneKey={visit.key} />}
    name={name}
    sub={wallet ? "Wallet" : "Profile"}
    title={visit.key}
    value={<RowTime at={at} now={now} />}
  />;
}

type Change = Readonly<{ text: string; tone: "up" | "down" | null; title?: string }>;

/** The two prices behind the change, or which one is missing. */
function changeTitle(before: string | null, now: string | null | undefined) {
  if (!before) return "No price at last visit";
  return now ? px(Number(before)) + " → " + px(Number(now)) : "Current price unavailable";
}

/** What the coin is worth now, and how far it moved since the visit. */
function quoteFigures(quote: Quote, before: string | null): Readonly<{ cap: string; change: Change }> {
  const since = sinceVisit(quote?.price ?? null, before);
  return {
    cap: quote?.cap ? shortDollars(Number(quote.cap)) : NO_VALUE,
    change: { text: since?.text ?? NO_VALUE, tone: since?.tone ?? null, title: changeTitle(before, quote?.price) },
  };
}

function VisitedCoin({ visit, at, now, quote, verified, action }: Readonly<{
  visit: Extract<HistoryRecord["visit"], { kind: "coin" }>; at: number; now: number; quote: Quote; verified: boolean; action: ReactNode;
}>) {
  const icon = quote?.icon ?? null;
  const { cap, change } = quoteFigures(quote, visit.price);
  return <CoinRow
    action={action}
    coin={{ type: visit.key, symbol: visit.symbol, icon, verified }}
    href={recentPath({ coinType: visit.key, presaleId: visit.presaleId, symbol: visit.symbol, iconUrl: icon })}
    // Without a price there is one dash, as on a launch without one.
    note={cap === NO_VALUE && change.text === NO_VALUE ? null : <span title={change.title}>{change.text}</span>}
    noteTone={change.tone}
    sub={<><RowTime at={at} now={now} />{quote?.quiet ? " · price " + quote.quiet + " old" : null}</>}
    value={cap}
  />;
}

function useHistoryRows(records: HistoryRecord[], items: Row[], tab: Tab, found: (row: Row) => boolean, guest: boolean, now: number) {
  const guestCoins = tab === "coins" && guest;
  const { quotes, verified, excluded, pending, failed: quoteError, retry } = useQuotes(records, tab === "coins", now);
  useEffect(() => {
    if (guestCoins && excluded) void pruneGuestVisits(new Set(excluded.split(",")));
  }, [guestCoins, excluded]);
  const rows = items.filter(row => belongs(row, tab) && found(row) &&
    (!guestCoins || ("visit" in row && quotes.has(row.visit.key))));
  const checking = guestCoins && !rows.length;
  return { rows, quotes, verified, loadingCoins: checking && pending, failedCoins: checking && quoteError, retry };
}

const NOTHING: Readonly<Record<Tab, Readonly<{ title: string; how?: string }>>> = {
  coins: { title: "No coins visited yet" },
  wallets: { title: "No wallets or profiles visited yet" },
  likes: { title: "No likes yet", how: "Tap the rocket on a post to find it here." },
};

/** What a tab's list is called, and searched as: "Coins", "Search coins". */
function BrowsingFrame({ tab, empty, onVisited }: Readonly<{ tab: Tab; empty?: ReactNode; onVisited: OnVisited }>) {
  return <ListFrame action={tab !== "likes"} columns={HISTORY_COLUMNS[tab]} empty={empty} filter={<VisitedSwitch list={tab} onList={onVisited} />} label={HISTORY_NAMES[tab]} />;
}

/** Forget one visit, or all of them, and read the list again. */
function useForget(user: Owner, reread: () => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function forget(key?: string) {
    setBusy(true);
    setFailed(false);
    await saveHistory(user, Promise.resolve(key ? { action: "remove", key } : { action: "clear" }))
      .then(async ok => {
        if (ok) await reread();
        setFailed(!ok);
      })
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  }
  return { busy, failed, forget };
}

/** Under the visits: a failed change, where they are kept, and the way to clear them. */
function VisitsEnd({ guest, busy, failed, onClear }: Readonly<{ guest: boolean; busy: boolean; failed: boolean; onClear: () => void }>) {
  const [confirm, setConfirm] = useState(false);
  const error = failed ? <span role="alert">Couldn’t update history. Try again.</span> : null;
  if (confirm) return <>
    {error}
    <span>Clear all coins and wallets? Likes and transactions stay.</span>
    <KitButton size="sm" disabled={busy} onClick={() => setConfirm(false)}>Cancel</KitButton>
    <KitButton size="sm" danger disabled={busy} onClick={onClear}>Clear all</KitButton>
  </>;
  return <>
    {error ?? (guest ? <span>Saved on this device</span> : null)}
    <KitButton size="sm" variant="text" onClick={() => setConfirm(true)}>Clear browsing history</KitButton>
  </>;
}

/** The tab's own read: visits, or likes, which only an account has. */
function useBrowsing(user: Owner, likes: boolean) {
  const client = useAppQueryClient();
  const visits = useQuery({ queryKey: queryKeys.me.history(user.owner), queryFn: ({ signal }) => readVisits(user, signal),
    enabled: !likes, staleTime: 0, retry: false }, client);
  const reactions = useQuery({ queryKey: [...queryKeys.me.history(user.owner), "likes"], queryFn: ({ signal }) => readLikes(user, signal),
    enabled: likes && user.owner !== "guest", staleTime: 0, retry: false }, client);
  return { visits, result: likes ? reactions : visits };
}

type NothingProps = Readonly<{ tab: Tab; failed: boolean; failedCoins: boolean; searching: boolean; reread: () => unknown; retry: () => unknown; onClear: () => void }>;

function Nothing({ tab, failed, failedCoins, searching, reread, retry, onClear }: NothingProps) {
  if (failed) return <ActivityError title="Couldn’t load history" retry={reread} />;
  if (failedCoins) return <ActivityError title="Couldn’t load coins" retry={retry} />;
  if (searching) return <NoMatches what={HISTORY_NAMES[tab].toLowerCase()} onClear={onClear} />;
  const { title, how } = NOTHING[tab];
  return <EmptyActivity title={title}>{how}</EmptyActivity>;
}

function BrowsingList({ user, tab, onVisited }: Readonly<{ user: Owner; tab: Tab; onVisited: OnVisited }>) {
  const now = useChartClock(5_000, true) ?? 0;
  // Each list keeps its own search, and the switch between two of them stays in place under the keyboard.
  const searches = {
    coins: useListSearch("profile:history:coins", HISTORY_NAMES.coins),
    wallets: useListSearch("profile:history:wallets", HISTORY_NAMES.wallets),
    likes: useListSearch("profile:history:likes", HISTORY_NAMES.likes),
  };
  const { field, matches, searching, clear } = searches[tab];
  const guest = user.owner === "guest";
  const likes = tab === "likes";
  const { visits, result } = useBrowsing(user, likes);
  const { rows, quotes, verified, loadingCoins, failedCoins, retry } = useHistoryRows(
    visits.data ?? [], result.data ?? [], tab, row => matches(...wordsOf(row)), guest, now,
  );
  const { busy, failed, forget } = useForget(user, visits.refetch);
  if (likes && guest) return <BrowsingFrame onVisited={onVisited} tab={tab} empty={<EmptyState title="Sign in to see your likes" action={<SignInLink />} />} />;

  const pending = !result.isError && (result.isPending || !now || loadingCoins);
  return <DataList
    action={!likes}
    columns={HISTORY_COLUMNS[tab]}
    empty={<Nothing failed={result.isError} failedCoins={failedCoins} onClear={clear} reread={() => readAgain(result)} retry={retry} searching={searching} tab={tab} />}
    end={!likes && rows.length ? <VisitsEnd busy={busy} failed={failed} guest={guest} onClear={() => void forget()} /> : undefined}
    filter={<VisitedSwitch list={tab} onList={onVisited} />}
    itemKey={item => "id" in item ? item.id : item.visit.key}
    items={result.isError ? [] : rows}
    label={HISTORY_NAMES[tab]}
    pending={pending}
    row={item => "id" in item ? <LikeRow item={item} now={now} />
      : <VisitRow busy={busy} item={item} now={now} onRemove={() => void forget(item.visit.key)} quote={quotes.get(item.visit.key) ?? null} verified={verified.has(item.visit.key)} />}
    search={field(!pending)}
  />;
}

function BrowsingHistory({ tab, onVisited }: Readonly<{ tab: Tab; onVisited: OnVisited }>) {
  const user = useHistoryOwner();
  const account = useContext(SocialAccountContext);
  if (account?.status === "error") return <BrowsingFrame onVisited={onVisited} tab={tab} empty={<ActivityError title="Couldn’t load your account" retry={() => account.refresh()} />} />;
  if (!user) return <BrowsingFrame onVisited={onVisited} tab={tab} />;
  return <BrowsingList key={user.owner} onVisited={onVisited} tab={tab} user={user} />;
}

/** Everything the account looked at, liked and did, one tab each. */
export function HistoryScreen({ exportAction, transactions, initialTab = "transactions" }: Readonly<{
  initialTab?: "coins" | "transactions";
  exportAction: ReactNode; transactions: ReactNode;
}>) {
  const [list, setList] = useState<HistoryList>(initialTab);
  // Visited opens on the list last seen there.
  const visited = useRef<"coins" | "wallets">("coins");
  useListContent("profile:history", list, setList, { restoreOnMount: true });
  const tab = historyTabOf(list);
  const onVisited: OnVisited = (next) => { visited.current = next; setList(next); };
  return <section className={styles.page}>
    <PageHeader title="History" actions={tab === "transactions" ? exportAction : undefined} />
    <PageTabs group="history" label="History" names={HISTORY_TAB_NAMES} onTab={next => setList(next === "visited" ? visited.current : next)} tab={tab} tabs={HISTORY_TABS}>
      {list === "transactions" ? transactions : <BrowsingHistory onVisited={onVisited} tab={list} />}
    </PageTabs>
  </section>;
}
