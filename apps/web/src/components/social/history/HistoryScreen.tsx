"use client";

import { useContext, useState, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ago, HIDDEN_AMOUNT, NO_VALUE, px, shortAddress, shortDollars } from "@blast/core/web/format.ts";
import type { HistoryLike, HistoryRecord } from "@blast/core/web/contracts/history.ts";
import { postIdOf } from "@blast/core/web/contracts/item-routes.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { CloseIcon } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { RouteLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { SkeletonRows, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { SocialAccountContext } from "../use-social-account.ts";
import { SignInLink } from "../SignInGate.tsx";
import { coinsByIdsQuery } from "../coin-home/home-client.ts";
import { newerHomePrice, useHomePrices } from "../coin-home/use-home-prices.ts";
import { recentMarketBatches, recentPath } from "../recent-coins/recent-coins.ts";
import { historyQuote, sinceVisit } from "./history.ts";
import { readLikes, readVisits, saveHistory, useHistoryOwner } from "./visits.ts";
import styles from "./HistoryScreen.module.css";

const tabs = ["coins", "wallets", "likes", "transactions"] as const;
const names = { coins: "Coins", wallets: "Wallets", likes: "Likes", transactions: "Transactions" };
type HistoryTab = typeof tabs[number];
type Tab = Exclude<HistoryTab, "transactions">;
type Owner = NonNullable<ReturnType<typeof useHistoryOwner>>;
type Row = HistoryRecord | HistoryLike;
type Quote = ReturnType<typeof historyQuote>;

function useQuotes(records: HistoryRecord[], enabled: boolean, now: number) {
  const coins = enabled ? records.flatMap(({ visit }) => visit.kind === "coin"
    ? [{ ...visit, coinType: visit.key, iconUrl: null }] : []) : [];
  const batches = recentMarketBatches(coins, "");
  const reads = useQueries({ queries: batches.map(ids => ({
    ...coinsByIdsQuery(ids, "24h", 1, "market"),
    refetchInterval: (query: Parameters<typeof pollInterval>[1]) => pollInterval(60_000, query),
  })) }, useAppQueryClient());
  const pages = reads.flatMap(read => read.isSuccess && !read.failureCount ? [read.data] : []);
  const latest = useHomePrices(pages.flatMap(page => page.coins), enabled);
  const quotes = new Map<string, Quote>();
  for (const page of pages) {
    for (const row of page.coins) {
      const key = coinKey(row.coin_type);
      if (!key || !coins.some(coin => coin.coinType === key && coin.presaleId === row.presale_id)) continue;
      quotes.set(key, historyQuote(row, newerHomePrice(latest, row, page.as_of.checkpoint), page.as_of.timestamp_ms, now));
    }
  }
  return quotes;
}

function dayLabel(at: number, now: number) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (at >= today.getTime()) return "Today";
  today.setDate(today.getDate() - 1);
  return at >= today.getTime() ? "Yesterday" : "Earlier";
}

function matches(item: Row, tab: Tab, term: string) {
  if ("visit" in item) {
    const { visit } = item;
    if ((visit.kind === "coin" ? "coins" : "wallets") !== tab) return false;
    return [visit.key, visit.kind === "coin" ? visit.symbol : ""].some(value => value.toLowerCase().includes(term));
  }
  return tab === "likes" && [item.text, item.author, item.symbol].some(value => value?.toLowerCase().includes(term));
}

function Entry({ item, now, quote, hidden }: Readonly<{ item: Row; now: number; quote: Quote; hidden: boolean }>) {
  const timestamp = new Date(item.at).toISOString();
  const time = <time dateTime={timestamp} title={timestamp}>{ago(item.at, now)}</time>;
  if ("id" in item) {
    const author = item.author ? "@" + item.author : "Post";
    return <RouteLink className={styles.entry} href={"/p/" + postIdOf(item.id)} prefetch={false}>
      <AvatarBall decorative name={author} size="sm" />
      <span className={styles.name}><b>{author} {item.symbol && " · $" + item.symbol}</b><span>{item.text}</span></span>{time}
    </RouteLink>;
  }
  const { visit } = item;
  if (visit.kind !== "coin") {
    const wallet = visit.kind === "wallet";
    const name = wallet ? shortAddress(visit.key, 8, 6) : "@" + visit.key;
    return <RouteLink className={styles.entry} href={wallet ? walletPagePath(visit.key) : profilePath(visit.key)} prefetch={false} title={visit.key}>
      <AvatarBall decorative name={name} size="sm" />
      <span className={styles.name}><b>{name}</b><span>{wallet ? "Wallet" : "Profile"}</span></span>{time}
    </RouteLink>;
  }
  return <CoinEntry visit={visit} quote={quote} time={time} hidden={hidden} />;
}

function CoinEntry({ visit, quote, time, hidden }: Readonly<{
  visit: Extract<HistoryRecord["visit"], { kind: "coin" }>; quote: Quote; time: ReactNode; hidden: boolean;
}>) {
  const coin = { ...visit, coinType: visit.key, iconUrl: quote?.icon ?? null };
  const change = sinceVisit(quote?.price ?? null, visit.price);
  const cap = quote?.cap ? shortDollars(Number(quote.cap)) : NO_VALUE;
  const explanation = !visit.price ? "No price at last visit" : !quote ? "Current price unavailable"
    : px(Number(visit.price)) + " → " + px(Number(quote.price));
  return <RouteLink className={styles.coin} href={recentPath(coin)} prefetch={false}>
    <span className={styles.identity}><CoinMark coin={coin} size={32} showInitial />
      <span className={styles.name}><b dir="auto">{visit.symbol}</b>{time}</span>
    </span>
    <span className={styles.cap}>{hidden ? HIDDEN_AMOUNT : cap}</span>
    <strong data-direction={hidden ? undefined : change?.direction} title={hidden ? undefined : explanation}>
      {hidden ? HIDDEN_AMOUNT : change?.text ?? NO_VALUE}
      {quote?.quiet && !hidden && <small className={styles.observed}>Price {quote.quiet} ago</small>}
    </strong>
  </RouteLink>;
}

function Loading() {
  return <SkeletonRows count={4} label="Loading history" rowClassName={styles.row}>
    <SkeletonText>Recent visit</SkeletonText>
  </SkeletonRows>;
}

function HistoryList({ user, tab, term }: Readonly<{ user: Owner; tab: Tab; term: string }>) {
  const client = useAppQueryClient();
  const now = useChartClock(5_000, true) ?? 0;
  const { amountsHidden } = useShellPrefs();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const likes = tab === "likes";
  const visits = useQuery({ queryKey: queryKeys.me.history(user.owner), queryFn: ({ signal }) => readVisits(user, signal),
    enabled: !likes, staleTime: 0, retry: false }, client);
  const reactions = useQuery({ queryKey: [...queryKeys.me.history(user.owner), "likes"], queryFn: ({ signal }) => readLikes(user, signal),
    enabled: likes, staleTime: 0, retry: false }, client);
  const result = likes ? reactions : visits;
  const rows = (result.data ?? []).filter(row => matches(row, tab, term));
  const quotes = useQuotes(visits.data ?? [], tab === "coins" && !amountsHidden, now);

  async function remove(key?: string) {
    setBusy(true);
    setFailed(false);
    await saveHistory(user, Promise.resolve(key ? { action: "remove", key } : { action: "clear" }))
      .then(async ok => {
        if (ok) await visits.refetch();
        setFailed(!ok);
      })
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  }

  if (likes && user.owner === "guest") return <EmptyState title="Sign in to see your likes" action={<SignInLink />} />;
  if (result.isError) return <EmptyState role="alert" title="Couldn’t load history"
    action={<KitButton onClick={() => void result.refetch()}>Retry</KitButton>} />;
  if (result.isPending || !now) return <Loading />;
  if (!rows.length) return <EmptyHistory tab={tab} term={term} />;
  return <HistoryRows rows={rows} tab={tab} now={now} quotes={quotes} amountsHidden={amountsHidden}
    failed={failed} busy={busy} remove={remove} />;
}

function EmptyHistory({ tab, term }: Readonly<{ tab: Tab; term: string }>) {
  const likes = tab === "likes";
  return <EmptyState title={term ? "No matches" : likes ? "No likes yet" : tab === "coins" ? "No coins visited yet" : "No wallets or profiles visited yet"}>
    {term ? "Try a different search." : likes ? "Tap the rocket on a post to find it here." : null}
  </EmptyState>;
}

function HistoryRows({ rows, tab, now, quotes, amountsHidden, failed, busy, remove }: Readonly<{
  rows: Row[]; tab: Tab; now: number; quotes: Map<string, Quote>; amountsHidden: boolean;
  failed: boolean; busy: boolean; remove: (key?: string) => Promise<void>;
}>) {
  const [confirm, setConfirm] = useState(false);
  const likes = tab === "likes";
  return <>
    {rows.map((item, index) => {
      const day = dayLabel(item.at, now);
      const previous = rows[index - 1];
      const visit = "visit" in item ? item.visit : null;
      const name = visit?.kind === "coin" ? visit.symbol : visit?.key;
      return <div key={"id" in item ? item.id : item.visit.key}>
        {(!previous || dayLabel(previous.at, now) !== day) && <div className={styles.group}>
          <h2>{day}</h2>
          {tab === "coins" && <><span className={styles.cap}>Market cap</span><span>Since visit</span></>}
        </div>}
        <div className={styles.row}>
          <Entry item={item} now={now} quote={quotes.get(visit?.key ?? "") ?? null} hidden={amountsHidden} />
          {visit && <IconButton size="sm" tone="muted" aria-label={"Remove " + name + " from history"} disabled={busy}
            onClick={() => void remove(visit.key)}><CloseIcon /></IconButton>}
        </div>
      </div>;
    })}
    {failed && <p role="alert">Couldn’t update history. Try again.</p>}
    {!likes && <div className={styles.clear}>
      {confirm ? <>
        <span>Clear all coins and wallets? Likes and transactions stay.</span>
        <KitButton size="sm" disabled={busy} onClick={() => setConfirm(false)}>Cancel</KitButton>
        <KitButton size="sm" danger disabled={busy} onClick={() => void remove()}>Clear all</KitButton>
      </> : <KitButton size="sm" variant="text" onClick={() => setConfirm(true)}>Clear browsing history</KitButton>}
    </div>}
  </>;
}

function BrowsingHistory({ tab, search }: Readonly<{ tab: Tab; search: string }>) {
  const user = useHistoryOwner();
  const account = useContext(SocialAccountContext);
  if (account?.status === "error") return <EmptyState role="alert" title="Couldn’t load your account"
    action={<KitButton onClick={() => account.refresh()}>Retry</KitButton>} />;
  if (!user) return <Loading />;
  return <>
    {user.owner === "guest" && tab !== "likes" && <p className={styles.device}>Saved on this device</p>}
    <HistoryList key={user.owner + tab} user={user} tab={tab} term={search.trim().toLowerCase().replace(/^[@$]/, "")} />
  </>;
}

export function HistoryScreen({ embedded, exportAction, transactions }: Readonly<{
  embedded: boolean; exportAction: ReactNode; transactions: ReactNode;
}>) {
  const [tab, setTab] = useState<HistoryTab>(embedded ? "transactions" : "coins");
  const [search, setSearch] = useState("");
  return <section className={styles.page} data-embedded={embedded || undefined}>
    <PageHeader title="History" actions={tab === "transactions" ? exportAction :
      <TextField className={styles.search} type="search" aria-label="Search history" value={search} placeholder="Search history"
        onChange={event => setSearch(event.currentTarget.value)} />} />
    <UnderlineTabs className={styles.tabs} label="History" tabs={tabs} names={names} tab={tab} onTab={setTab} panelGroup="history" />
    {tabs.map(id => <div key={id} role="tabpanel" id={`history-${id}-panel`} aria-labelledby={`history-${id}`} hidden={tab !== id}>
      {tab === id && (id === "transactions" ? transactions : <BrowsingHistory tab={id} search={search} />)}
    </div>)}
  </section>;
}
