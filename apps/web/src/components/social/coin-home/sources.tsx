"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import clsx from "clsx";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { Button, ButtonLink, IconButton } from "#web/components/blast-ui/Button.tsx";
import { CloseIcon } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { LAUNCH_PATH } from "#web/components/blast-ui/nav.ts";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { AsOf } from "@blast/core/web/contracts/items.ts";
import { SOCIAL_FEED_DELAYED_LAG_MS } from "@blast/core/web/contracts/feed.ts";
import { HOME_COINS_MAX_IDS, type HomeCoinsPage, type HomeQuery, type HomeSort, type HomeSource, type HomeNewAge, type HomeStage, type HomeWindow } from "@blast/core/web/contracts/home.ts";

import { useSignInGate, useSocialViewer } from "../SignInGate";
import { useWatchlistSnapshot, useWatchlistRetry, useWatchStar } from "../watchlist/Watchlist";
import { CoinCard, type CoinCardProps } from "./CoinCard";
import styles from "./CoinHome.module.css";
import { coinsByIdsQuery, discoverQuery, followingCoinsQuery } from "./home-client";
import { resultsAnnouncement, SORT_LABELS, type HeaderSort } from "./home-state";
import { addPops, biggestTrade, homeCoinKey, tradeCueOf, type HomeCueTrade, type HomePop } from "./home-model";
import { TableFooter } from "./TableFooter";
import { countWords } from "@blast/core/web/format.ts";
import type { MarketTradeCue } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import type { FeedFreshnessSource } from "../home/feed-freshness";
import { useHomeRank, type HomeListCoin } from "./use-home-rank";
import { useHomeLive } from "./use-home-live";
import { useSortPrefetch } from "./use-sort-prefetch";
import { homeTrade, newerHomePrice, useHomePrices } from "./use-home-prices";
import { useLiveCoins, type RankedCoin } from "./use-live-coins";
import { useListedRefresh, useLiveSaleRows } from "./use-live-sale-rows";
import { useRankMotion } from "./use-rank-motion";
import { useRankings, type Rankings } from "./use-rankings";
import { RankingControls, useRankingsSlot } from "./RankingControls";
import { NewLaunchEmpty } from "./HomeControls";

function listTiming({ data, isError, isPlaceholderData }: Readonly<{
  data?: Readonly<{ as_of?: AsOf }>;
  isError: boolean;
  isPlaceholderData: boolean;
}>) {
  const stamp = data?.as_of;
  return {
    timingAsOf: stamp?.timestamp_ms,
    timingPending: !data || isError || isPlaceholderData || (stamp?.lag_ms ?? 0) > SOCIAL_FEED_DELAYED_LAG_MS,
  };
}

/** What every source list shares: the view and the clock. */
export type ListProps = Readonly<{
  source: HomeSource;
  window: HomeWindow;
  nowMs: number;
  trading: boolean;
  onReset?: () => void;
  onWindow?: (window: HomeWindow) => void;
  /** New's launch age, which its empty state widens to 7 days. */
  onAge?: (age: HomeNewAge) => void;
  marketLoading?: boolean;
  /** Sales whose market cap is loading on this list: listed since its last read, until its one re-read settles (`useListedRefresh`). */
  loadingMarkets?: ReadonlySet<string>;
  timingAsOf?: number;
  timingPending?: boolean;
  /** Discover's tab (its stage and order) and how a header changes the order; the other sources keep their own order. */
  stage?: HomeStage;
  sort?: HomeSort;
  /** The order a sorted header returns to when pressed again. */
  defaultSort?: HomeSort;
  streamPrices?: boolean;
  rankMetrics?: CoinCardProps["rankMetrics"];
  rankMotionVersion?: number;
  onSort?: (sort: HomeSort) => void;
  /** The list's page (the URL's) and the device's rows per page, and how to change them. */
  page: number;
  rows: number;
  onPage: (page: number, scroll?: boolean) => void;
  onRows: (rows: number) => void;
}>;

/** Each source owns its result announcement alongside the data it renders. */
function ResultsAnnouncement({ props, count, pages, quiet = false }: Readonly<{ props: ListProps; count: number; pages: number; quiet?: boolean }>) {
  return <p aria-live={quiet ? "off" : "polite"} className="sr" role={quiet ? undefined : "status"}>{resultsAnnouncement({ source: props.source, page: props.page, stage: props.stage ?? "all", sort: props.sort ?? "relevant", window: props.window }, count, pages)}</p>;
}

/** The footer under a list: rows per page and the count ("45 coins") on the left, the pager on the right. */
function listPager(props: ListProps, page: number, pages: number, total: number | undefined, pending = false): ReactNode {
  return <TableFooter pending={pending} count={total === undefined ? undefined : countWords(total, "coin", "coins")} rows={props.rows} onRows={props.onRows} onPage={props.onPage} page={page} pages={pages} what="coins" />;
}

/** A page asked for beyond the end (a shorter list since the link was made) settles on the last page, once the answer is in. */
function useLastPage(page: number, pages: number | undefined, onPage: ListProps["onPage"]): void {
  useEffect(() => {
    if (pages !== undefined && page > pages) onPage(pages, false);
  }, [page, pages, onPage]);
}

type HeadProps = Pick<ListProps, "sort" | "defaultSort" | "onSort" | "window"> & Readonly<{ /** Table roles; off while a result stands in for the rows. */ table?: boolean }>;

/**
 * A sortable column's header: a button inside the header cell, and `aria-sort` on the sorted column only.
 * The sorted header pressed again returns to the stage's own order (Trending on the whole list). Without an order to change, the label alone.
 */
function SortHead({ label, by, className, sort, defaultSort = "relevant", onSort, table = true }: HeadProps & Readonly<{ label: string; by: HeaderSort; className: string }>) {
  const role = table ? "columnheader" : undefined;
  if (!onSort) return <span className={className} role={role}>{label}</span>;
  const on = sort === by;
  return (
    <span aria-sort={on && table ? "descending" : undefined} className={className} role={role}>
      <button className={styles.sortHead} data-on={on || undefined} onClick={() => onSort(on ? defaultSort : by)} title={on && defaultSort !== by ? `Back to ${SORT_LABELS[defaultSort]}` : undefined} type="button">
        {label}{on ? <span aria-hidden="true">↓</span> : null}
      </button>
    </span>
  );
}

/**
 * The Coins table's header (plan decision 7): Coin · MCap · price change · Vol · Holders · Status.
 * MCap, Vol and Holders sort Discover; a phone keeps only those three.
 */
export function ListHead(props: HeadProps) {
  const role = props.table === false ? undefined : "columnheader";
  return <div className={clsx(styles.listHead, styles.cols)} role={role && "row"}>
    <span className={styles.hIdent} role={role}>Coin</span>
    <SortHead {...props} by="market_cap" className={styles.hMcap} label="MCap" />
    <span className={styles.hChange} role={role}>{props.window}</span>
    <SortHead {...props} by="trending" className={styles.hVol} label={`Vol ${props.window}`} />
    <SortHead {...props} by="held" className={styles.hHolders} label="Holders" />
    <span className={styles.hStatus} role={role}>Status</span>
    <span className={clsx(styles.hActions, "sr-only")} role={role}>Actions</span>
  </div>;
}

/**
 * A new sort or filter re-ranks the same list (same `group`), so its rows slide; another source or page starts fresh.
 * `motionVersion` is in both keys: a blur or keyboard update makes the next reorder land without motion.
 */
function motionKeys(props: ListProps, viewKey: string | undefined, motionVersion: unknown): Readonly<{ view: string; group: string }> {
  return {
    view: JSON.stringify([viewKey ?? [props.source, props.window, props.sort, props.page, props.rows], motionVersion]),
    group: JSON.stringify([props.source, props.page, props.rows, motionVersion, props.rankMotionVersion]),
  };
}

/**
 * Live rows under one header; only background rank changes move into place.
 * With no rows (a `result` in their place) the pager, count go;
 * a settled `empty` result drops the column header and its sorts too.
 */
export function CoinList({ coins, props, result, empty = false, end, viewKey, rankings, checkpoint = 0, pops = NO_POPS, swapping = false, onTradeCue }: Readonly<{ coins: readonly RankedCoin<HomeListCoin>[]; props: ListProps; result?: ReactNode; empty?: boolean; end?: ReactNode; viewKey?: string; rankings?: Rankings; checkpoint?: number; /** Trades popping on these rows. */ pops?: readonly HomePop[]; /** The previous view's rows, held while the new view loads. */ swapping?: boolean; onTradeCue?: (cue: MarketTradeCue) => void }>) {
  const motion = motionKeys(props, viewKey, rankings?.motionVersion);
  const list = useRankMotion(motion.view, { group: motion.group, holding: swapping });
  const hasResult = Boolean(result);
  const latest = useHomePrices(coins, props.streamPrices === true && !hasResult, onTradeCue);
  // Home shows new-coin admissions in the Coins header.
  const slotted = useRankingsSlot(rankings);
  const controls = rankings && !slotted ? <RankingControls rankings={rankings} /> : null;
  const head = { defaultSort: props.defaultSort, window: props.window, onSort: props.source === "discover" ? props.onSort : undefined, sort: props.sort };
  if (result) return <>
    {controls}
    {empty ? null : <ListHead {...head} table={false} />}
    <div data-timing-state={props.timingPending || !empty ? "pending" : "settled"} data-timing-as-of={props.timingAsOf} data-timing-max-age-ms={SOCIAL_FEED_DELAYED_LAG_MS} aria-busy={props.marketLoading || undefined} className={styles.coinResult} data-list-none={empty || undefined}>{result}</div>
  </>;
  return (
    <>
      {controls}
      {/* react-doctor-disable-next-line react-doctor/prefer-tag-over-role -- Rows are grid list items that restack on a phone and slide when ranks move; a native table cannot take that layout, so ARIA table roles give the sorted headers their columns. */}
      <div aria-label="Coins" data-timing-state={swapping || props.timingPending ? "pending" : "settled"} data-timing-as-of={props.timingAsOf} data-timing-max-age-ms={SOCIAL_FEED_DELAYED_LAG_MS} data-source={props.source} role="table">
        <ListHead {...head} />
        <CoinRows pops={pops} checkpoint={checkpoint} coins={coins} latest={latest} list={list} props={props} rankings={rankings} swapping={swapping} />
      </div>
      <div data-table-end="">
        {props.rankMetrics ? <p className={styles.rankScope}>DEX trades count Cetus and Bluefin swaps.</p> : null}
        {end}
      </div>
    </>
  );
}

function CoinRows({ coins, props, latest, checkpoint, pops, list, rankings, swapping }: Readonly<{ coins: readonly RankedCoin<HomeListCoin>[]; props: ListProps; latest: ReturnType<typeof useHomePrices>; checkpoint: number; pops: readonly HomePop[]; list: ReturnType<typeof useRankMotion>; rankings?: Rankings; swapping: boolean }>) {
  const popsByRow = new Map<string, HomePop[]>();
  for (const pop of pops) popsByRow.set(pop.coinKey, [...popsByRow.get(pop.coinKey) ?? [], pop]);
  return <ol aria-busy={swapping || undefined} className={clsx(styles.list, styles.rankedList)} data-swapping={swapping || undefined} data-sort={props.source === "discover" ? props.sort : undefined} ref={list} role="rowgroup" {...rankings?.interactionProps}>
    {coins.map((coin) => (
    <CoinCard
      key={homeCoinKey(coin)}
      coin={coin}
      rankMetrics={props.rankMetrics}
      pops={popsByRow.get(homeCoinKey(coin))}
      livePrice={props.streamPrices && !("rankOnly" in coin) ? newerHomePrice(latest, coin, coin.readCheckpoint ?? checkpoint) : undefined}
      nowMs={props.nowMs}
      trade={props.streamPrices && !("rankOnly" in coin) ? homeTrade(latest, coin) : null}
      marketLoading={coin.presale_id !== null && props.loadingMarkets?.has(coin.presale_id) === true}
      trading={props.trading}
      watchlist={props.source === "watchlist"}
      window={props.window}
    />
    ))}
  </ol>;
}

function listReadError(read: Pick<UseQueryResult, "error" | "isError" | "isFetching">, loaded: boolean, onRetry: () => void): ReactNode {
  if (!read.isError || (!loaded && read.isFetching)) return null;
  return <ListError error={read.error} loaded={loaded} onRetry={onRetry} retrying={read.isFetching} />;
}

function ListError({ loaded, onRetry, error, retrying }: Readonly<{ loaded: boolean; onRetry: () => void; error: unknown; retrying: boolean }>) {
  const retry = <Button aria-disabled={retrying} onClick={() => { if (!retrying) onRetry(); }} size="sm">Retry</Button>;
  return (
    <div className={styles.end}>
      {loaded ? <p role="alert">Couldn’t refresh the coins. Showing the previous result.</p>
        : <EmptyState action={retry} compact listEmpty role="alert" title="Couldn’t load the coins" />}
      <details className={styles.diagnostics}><summary>Diagnostics</summary>{publicErrorMessage(error)}</details>
      {loaded ? retry : null}
    </div>
  );
}

/** "Activity is delayed" (spec AC-042): the read's chain lag over a minute, said over the data it has. */
function FreshnessNote({ asOf }: Readonly<{ asOf: AsOf | null | undefined }>) {
  if (!asOf || asOf.lag_ms <= SOCIAL_FEED_DELAYED_LAG_MS) return null;
  return (
    <p className={styles.delayed} role="status">
      <strong>Activity is delayed.</strong> The chain is being indexed {Math.round(asOf.lag_ms / 60_000)} min behind; recent trades may be missing for a moment, and everything shown stays accurate.
    </p>
  );
}

/** The Following source's empty states: nobody followed yet, or a quiet window. */
function FollowingEmpty({ following, props, onDiscover }: Readonly<{ following: number; props: ListProps; onDiscover: () => void }>) {
  if (following === 0) return <EmptyState action={<Button onClick={onDiscover} size="sm">Discover coins</Button>} title="You’re not following anyone yet" />;
  const hourly = props.window === "1h";
  return <EmptyState
    action={hourly && props.onWindow ? <Button onClick={() => props.onWindow?.("24h")} size="sm">View 24 hours</Button> : undefined}
    title={hourly ? "No activity in the last hour" : "No activity in the last 24 hours"}
  />;
}

/** Discover: the public ranking, with the server's first page as its first answer. */
function settledHomePage(read: Pick<UseQueryResult<HomeCoinsPage>, "data" | "isPlaceholderData">) {
  return read.isPlaceholderData ? undefined : read.data;
}

export function DiscoverPending({ props }: Readonly<{ props: ListProps }>) {
  return (
    <CoinList
      coins={[]}
      props={props}
      result={<PendingPanel label="Loading coins" />}
    />
  );
}

function holdNewCoins(query: HomeQuery): boolean {
  return query.sort === "newest" && query.page === 1 && query.cursor === null;
}

/** How long a pop stays on its row: long enough to read the figure, matched by the CSS animation. */
const HOME_POP_MS = 1_500;
/** Screen readers hear at most one trade this often: the biggest of its batch. */
const HOME_POP_ANNOUNCE_MS = 5_000;
const NO_POPS: readonly HomePop[] = [];

/**
 * The pops showing on the current view's rows. Each batch of trades (`useHomeLive`) is one state update
 * and one timer that clears it; a view change drops every pop of the old view.
 */
function useHomePops(query: HomeQuery, settled: boolean, showTrades: boolean | undefined, freshness: FeedFreshnessSource | undefined, coins: readonly RankedCoin<HomeListCoin>[], quietRecovery: boolean) {
  const view = JSON.stringify(query);
  const [pops, setPops] = useState<{ view: string; showing: readonly HomePop[] }>({ view, showing: NO_POPS });
  const [announced, setAnnounced] = useState("");
  const nextAnnounceAt = useRef(0);
  const queueTrade = useHomeLive(query, settled, freshness, trades => {
    if (!showTrades) return;
    const listed = new Map(coins.map(coin => [homeCoinKey(coin), coin.symbol]));
    const popping = trades.filter(trade => listed.has(trade.coin_key));
    if (!popping.length) return;
    setPops(current => {
      const showing = addPops(current.view === view ? current.showing : NO_POPS, popping);
      return current.view === view && showing === current.showing ? current : { view, showing };
    });
    // Trade ids are unique (`useHomeLive` reports each once), so the batch's ids name exactly the pops it added.
    const batch = new Set(popping.map(trade => trade.activity_id));
    const now = performance.now();
    const loudest = biggestTrade(popping);
    const announcing = loudest !== undefined && now >= nextAnnounceAt.current;
    if (announcing) {
      nextAnnounceAt.current = now + HOME_POP_ANNOUNCE_MS;
      setAnnounced(tradeAnnouncement(listed.get(loudest.coin_key)!, loudest));
    }
    // A timer that outlives the list sets state nothing reads; React ignores it.
    window.setTimeout(() => {
      setPops(current => current.showing.some(pop => batch.has(pop.id)) ? { ...current, showing: current.showing.filter(pop => !batch.has(pop.id)) } : current);
      // Cleared by the batch that set it, so the same words later are announced again.
      if (announcing) setAnnounced("");
    }, HOME_POP_MS);
  }, undefined, quietRecovery);
  const byType = useMemo(() => new Map(coins.map(coin => [coinKey(coin.coin_type), coin])), [coins]);
  const receiveCue = (cue: MarketTradeCue) => {
    const row = byType.get(cue.coin_type);
    if (!row) return;
    queueTrade({
      coin_key: homeCoinKey(row), activity_id: cue.cursor, side: cue.side,
      occurred_at_ms: cue.timestamp_ms, quote_atoms: cue.quote_atoms,
      quote_symbol: null, quote_decimals: null, usd: cue.usd,
    });
  };
  return {
    pops: settled && pops.view === view ? pops.showing : NO_POPS,
    announced,
    onTradeCue: settled && showTrades ? receiveCue : undefined,
  };
}

/** One trade as a screen reader hears it: `JOEY buy for $42`. */
function tradeAnnouncement(symbol: string, trade: HomeCueTrade): string {
  const cue = tradeCueOf(trade);
  return cue ? `${symbol} ${trade.side} for ${cue.text.slice(1)}` : "";
}

function discoverListResult(
  loaded: boolean,
  hasCoins: boolean,
  error: ReturnType<typeof listReadError>,
  query: HomeQuery,
  props: ListProps,
) {
  if (!loaded) return { result: error ?? <PendingPanel label="Loading coins" />, empty: error !== null };
  if (hasCoins) return { result: null, empty: false };
  return { result: <DiscoverEmpty query={query} onAge={props.onAge} onReset={props.onReset} />, empty: true };
}

function useDiscoverRows(
  query: HomeQuery,
  read: Parameters<typeof settledHomePage>[0],
  trading: ListProps["trading"],
) {
  const settled = settledHomePage(read);
  // Keep populated rows during a view change, but only show an empty message for the current view.
  const previous = read.isPlaceholderData && read.data?.coins.length ? read.data : undefined;
  const rank = useHomeRank(query, trading, settled);
  const data = rank.projection ?? settled ?? previous;
  const rankings = useRankings<HomeListCoin>(rank.projection?.coins ?? settled?.coins, rank.enabled ? JSON.stringify(["home-rank", query]) : JSON.stringify(query), {
    holdIncoming: holdNewCoins(query),
    anchorOnRelease: rank.enabled,
    checkpoint: settled?.as_of?.checkpoint,
    asOf: settled?.as_of?.timestamp_ms,
  });
  const placeholder = rank.projection ? undefined : previous;
  const swapping = placeholder !== undefined;
  const coins = placeholder?.coins ?? rankings.coins;
  return { coins, data, previous, rank, rankings, settled, swapping };
}

export function DiscoverList({ query, initial, props, freshness }: Readonly<{ query: HomeQuery; initial: HomeCoinsPage | null; props: ListProps; freshness?: FeedFreshnessSource }>) {
  const client = useAppQueryClient();
  const read = useQuery({ ...discoverQuery(query, true), initialData: initial ?? undefined }, client);
  useSortPrefetch(query);
  const { coins, data, previous, rank, rankings, settled, swapping } = useDiscoverRows(query, read, props.trading);
  const { pops, announced, onTradeCue } = useHomePops(query, settled !== undefined, props.streamPrices, freshness, coins, rank.enabled);
  useLastPage(props.page, settled?.pages, props.onPage);

  const refresh = () => void read.refetch({ cancelRefetch: false });
  const loaded = data !== undefined;
  const error = listReadError(read, loaded, refresh);
  const { result, empty } = discoverListResult(loaded, coins.length > 0, error, query, props);

  return (
    <>
      <span className="sr-only" role="status">{announced}</span>
      {data && !swapping ? <ResultsAnnouncement props={props} count={data.total} pages={data.pages} quiet={rank.enabled} /> : null}
      <FreshnessNote asOf={(settled ?? previous)?.as_of} />
      <CoinList
        checkpoint={previous?.as_of?.checkpoint}
        pops={pops}
        onTradeCue={onTradeCue}
        rankings={rankings}
        viewKey={JSON.stringify([query, read.isPlaceholderData])}
        coins={coins}
        end={listPager(props, props.page, data?.pages ?? 1, data?.total, read.isPlaceholderData)}
        props={{ ...props, rankMetrics: swapping ? undefined : rank.metrics, rankMotionVersion: rank.motionVersion, marketLoading: data !== undefined && read.isFetching, ...listTiming(read) }}
        result={result}
        empty={empty}
        swapping={swapping}
      />
      {data ? error : null}
    </>
  );
}

type DiscoverEmptyProps = Readonly<{ query: HomeQuery; onReset?: () => void; onAge?: (age: HomeNewAge) => void; compact?: boolean }>;

export function DiscoverEmpty({ query, onReset, onAge, compact }: DiscoverEmptyProps) {
  // New's age is its own control, not a filter: its empty state offers the week instead.
  const filtered = query.minParticipants > 0 || (query.stage !== "new" && query.age !== "all") || query.tradable || query.knownDeployer;
  if (!filtered) return <DiscoverCatalogEmpty compact={compact} onAge={onAge} query={query} />;
  return <FilteredDiscoverEmpty compact={compact} onAge={onAge} onReset={onReset} query={query} />;
}

/** An empty tab says what it is waiting for; Graduating, with no live curve at all, offers the launch instead. */
const STAGE_EMPTY: Readonly<Record<Exclude<HomeStage, "new">, string>> = {
  all: "No coins to discover.",
  almost: "Launch the next curve",
  graduated: "No coin has graduated yet.",
};

function DiscoverCatalogEmpty({ compact, query, onAge }: Readonly<{ compact?: boolean; query: HomeQuery; onAge?: (age: HomeNewAge) => void }>) {
  if (query.stage === "new") return <NewLaunchEmpty age={query.age} compact={compact} onAge={onAge} />;
  const action = query.stage === "almost" ? <ButtonLink href={LAUNCH_PATH} size="sm">Launch</ButtonLink> : undefined;
  return <EmptyState action={action} compact={compact} listEmpty role="status" title={STAGE_EMPTY[query.stage]} />;
}

function FilteredDiscoverEmpty({ query, onReset, onAge, compact }: DiscoverEmptyProps) {
  const client = useAppQueryClient();
  const unfiltered = useQuery(discoverQuery({ ...query, minParticipants: 0, age: query.stage === "new" ? query.age : "all", tradable: false, knownDeployer: false, page: 1, cursor: null }), client);
  const total = settledHomePage(unfiltered)?.total;
  if (total === 0) return <DiscoverCatalogEmpty compact={compact} onAge={onAge} query={query} />;
  return <EmptyState
    action={onReset && total !== undefined && total > 0 ? <Button onClick={onReset} size="sm">Reset filters</Button> : undefined}
    compact={compact}
    role="status"
    title="No coins match these filters"
  />;
}

/** The sign-in state of a personal source (the brief's §5): a plain invitation, nothing filled in. */
function SignInState({ what }: Readonly<{ what: string }>) {
  const gate = useSignInGate();
  return <EmptyState action={<ButtonLink href={gate.signInHref} onClick={gate.openSignIn} prefetch={false} size="sm">Sign in</ButtonLink>} title={`Sign in to see ${what}`} />;
}

/** Personal lists refresh their market figures every 60 s while visible; a sale's raise and backers are live (`useLiveSaleRows`). */
const PERSONAL_MARKET_POLL_MS = 60_000;

function useFollowingRead(props: ListProps) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const token = viewer.getAccessToken;
  const enabled = viewer.signedIn && token !== undefined && viewer.callsign !== null;
  const read = useQuery({
    ...followingCoinsQuery(token ?? (async () => null), viewer.callsign ?? "", props.window, props.page, props.rows, true),
    enabled,
    refetchInterval: (query) => pollInterval(PERSONAL_MARKET_POLL_MS, query),
  }, client);
  return { read, viewer };
}

/** Following: strictly the accounts the viewer follows. */
export function FollowingList({ props, onDiscover }: Readonly<{ props: ListProps; onDiscover: () => void }>) {
  return <div className={styles.personalResult}><FollowingContent props={props} onDiscover={onDiscover} /></div>;
}

function followingAccountState(viewer: ReturnType<typeof useSocialViewer>) {
  if (viewer.sessionPending) return <PendingPanel label="Restoring your session" />;
  if (!viewer.signedIn) return <SignInState what="who you follow" />;
  if (!viewer.callsign) return <EmptyState role="alert" title="Your account is unavailable">Reload to restore your account and followed coins.</EmptyState>;
  return null;
}

function FollowingContent({ props, onDiscover }: Readonly<{ props: ListProps; onDiscover: () => void }>) {
  const { read, viewer } = useFollowingRead(props);
  // As in Discover: the previous page stays on screen while the next loads, outside the live list.
  const settled = read.isPlaceholderData ? undefined : read.data;
  const rankings = useRankings(settled?.coins, JSON.stringify(["following", props.window, viewer.callsign, props.page, props.rows]), { checkpoint: settled?.as_of?.checkpoint });
  const liveCoins = rankings.coins;
  const data = settled ?? read.data;
  const listCoins = read.isPlaceholderData ? read.data?.coins ?? liveCoins : liveCoins;
  const coins = useLiveSaleRows(listCoins);
  const loadingMarkets = useListedRefresh(listCoins, coins, read);
  useLastPage(props.page, settled?.pages, props.onPage);
  const accountState = followingAccountState(viewer);
  if (accountState) return <div data-timing-state={!viewer.sessionPending && !viewer.signedIn ? "settled" : "pending"}>{accountState}</div>;
  const refresh = () => void read.refetch({ cancelRefetch: false });
  const error = listReadError(read, data !== undefined, refresh);
  if (data === undefined || (read.isPlaceholderData && coins.length === 0)) {
    return <div data-timing-state="pending">{error ?? <PendingPanel label="Loading coins" />}</div>;
  }
  return (
    <>
      <ResultsAnnouncement props={props} count={data.total} pages={data.pages} />
      <FreshnessNote asOf={data.as_of} />
      <CoinList
        checkpoint={read.isPlaceholderData ? data.as_of?.checkpoint : undefined}
        rankings={rankings}
        viewKey={JSON.stringify([props.source, props.window, viewer.callsign, props.page, props.rows, read.isPlaceholderData])}
        swapping={read.isPlaceholderData}
        coins={coins}
        end={listPager(props, props.page, data.pages, data.total, read.isPlaceholderData)}
        props={{ ...props, marketLoading: read.isFetching, loadingMarkets, ...listTiming(read) }}
        result={coins.length === 0 ? <FollowingEmpty following={data.following ?? 0} onDiscover={onDiscover} props={props} /> : null}
        empty
      />
      {error}
    </>
  );
}

/** A saved sale or curve coin the web no longer shows: said so, with the way to let it go. */
function UnavailableRow({ presaleId }: Readonly<{ presaleId: string }>) {
  const star = useWatchStar({ presale_id: presaleId, name: "this coin" });
  return (
    <li className={clsx("card", styles.unavailable)}>
      <span>
        <b>Saved coin unavailable</b>
        <span className={clsx("mono", styles.unavailableId)}>{presaleId.slice(0, 6)}…{presaleId.slice(-4)}</span>
        <span>It is no longer listed on Blast.</span>
      </span>
      <IconButton aria-label="Remove unavailable coin from watchlist" onClick={star.toggle} size="touch" title="Remove from watchlist"><CloseIcon /></IconButton>
    </li>
  );
}

/** The Watchlist: the viewer's saved sales and curve coins, in the saved order, nothing recommended. */
export function WatchlistList({ props }: Readonly<{ props: ListProps }>) {
  return <div className={styles.personalResult}><WatchlistContent props={props} /></div>;
}

function WatchlistContent({ props }: Readonly<{ props: ListProps }>) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const snapshot = useWatchlistSnapshot();
  const retryWatchlist = useWatchlistRetry();
  const ids = [...snapshot.ids].slice(0, HOME_COINS_MAX_IDS);
  const query = useQuery({
    ...coinsByIdsQuery(ids, props.window, undefined, true),
    enabled: viewer.signedIn && ids.length > 0,
    refetchInterval: (query) => pollInterval(PERSONAL_MARKET_POLL_MS, query),
  }, client);
  const liveCoins = useLiveCoins(query.data?.coins, `watchlist:${viewer.callsign ?? "public"}:${props.window}:${ids.join(",")}`, { checkpoint: query.data?.as_of?.checkpoint });
  // The saved sales are one read; the pages are cut here, at the device's rows per page.
  const pages = Math.max(1, Math.ceil(liveCoins.length / props.rows));
  const page = Math.min(props.page, pages);
  const pageCoins = useMemo(() => liveCoins.slice((page - 1) * props.rows, page * props.rows), [liveCoins, page, props.rows]);
  const shown = useLiveSaleRows(pageCoins);
  const loadingMarkets = useListedRefresh(pageCoins, shown, query);
  useLastPage(props.page, query.data === undefined ? undefined : pages, props.onPage);
  if (viewer.sessionPending) return <div data-timing-state="pending"><PendingPanel label="Restoring your session" /></div>;
  if (!viewer.signedIn) return <div data-timing-state="settled"><SignInState what="your watchlist" /></div>;
  if (snapshot.status === "loading" || snapshot.status === "idle") return <div data-timing-state="pending"><PendingPanel label="Loading your watchlist" /></div>;
  if (snapshot.status === "error") {
    return <div data-timing-state="pending"><EmptyState action={<Button onClick={retryWatchlist} size="sm">Retry</Button>} listEmpty role="alert" title="Your watchlist couldn’t load" /></div>;
  }
  if (ids.length === 0) {
    return <div data-timing-state="settled"><EmptyState action={<ButtonLink href="/presale" size="sm">Browse presales</ButtonLink>} title="No saved coins">Save a coin to follow it here.</EmptyState></div>;
  }
  const refresh = () => void query.refetch({ cancelRefetch: false });
  const error = listReadError(query, query.data !== undefined, refresh);
  if (query.data === undefined) return <div data-timing-state="pending">{error ?? <PendingPanel label="Loading coins" />}</div>;
  const missing = query.data.missing;
  return (
    <>
      <ResultsAnnouncement props={props} count={liveCoins.length} pages={pages} />
      <FreshnessNote asOf={query.data.as_of} />
      <CoinList coins={shown} props={{ ...props, page, marketLoading: query.isFetching, loadingMarkets, ...listTiming(query) }} end={<>{missing.length > 0 ? <ul className={styles.list}>{missing.map((id) => <UnavailableRow key={id} presaleId={id} />)}</ul> : null}{listPager(props, page, pages, liveCoins.length)}</>} />
      {error}
      {snapshot.ids.size > HOME_COINS_MAX_IDS ? <p className={styles.caughtUp}>Showing your {HOME_COINS_MAX_IDS} most recently saved. Older saved sales are on the presales page’s Watchlist.</p> : null}
    </>
  );
}

/** Placeholder rows the size of a collapsed coin, so nothing jumps; the shell stays. */
export function ListSkeleton({ rows }: Readonly<{ rows: number }>) {
  return (
    <ol aria-busy="true" aria-label="Loading" className={styles.list} data-list-pending="" role="status">
      {Array.from({ length: rows }, (_, key) => key).map((key) => (
        <li aria-hidden="true" className={clsx(styles.item, styles.skeleton)} key={key}>
          <div className={clsx(styles.row, styles.cols)}>
            <span className={styles.ident}>
              <span className={styles.skMark} />
              <span className={styles.identText}>
                <span className={styles.skLine} data-w="40" />
                <span className={styles.skLine} data-w="30" />
              </span>
            </span>
          </div>
        </li>
      ))}
    </ol>
  );
}
