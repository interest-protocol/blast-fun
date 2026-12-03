"use client";

/*
 * The desktop Home's lists: Launches (the three live lanes, or one lane's cards), Trending and
 * Following. Each reads what the phone's tab reads; only the layout is the desktop board's.
 */
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type PointerEvent, type ReactNode } from "react";

import { APP_HOME_COLUMNS, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_DEFAULT_QUERY, HOME_DEFAULT_WINDOW, type HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import type { DesktopCoin, TradePop } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { DesktopCoinCard, DesktopCoinGrid } from "#web/components/blast-ui/blocks/home/desktop/DesktopCoinCard.tsx";
import { DesktopCoinRow } from "#web/components/blast-ui/blocks/home/desktop/DesktopCoinRow.tsx";
import { DesktopLane } from "#web/components/blast-ui/blocks/home/desktop/DesktopLane.tsx";
import type { DesktopView } from "#web/components/blast-ui/blocks/home/desktop/DesktopTabs.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { withoutTestCoins } from "#web/lib/test-launches.ts";

import { discoverQuery, followingCoinPagesQuery } from "../../coin-home/home-client";
import { homeCoinKey } from "../../coin-home/home-model";
import { useHomeLive as useListLive } from "../../coin-home/use-home-live";
import { useSocialViewer } from "../../SignInGate";
import { followingColumn, followingNeedsMore, followingRows } from "../app-home-following";
import { APP_HOME_LIVE_POOLS, heldLane, statKey, type Trail } from "../app-home-live";
import { hotKeys, LANE_WORD, type LiveFigures, type QuickPay } from "../app-home-model";
import { homeCoinView, phoneFilter } from "../home-coin-view";
import { rowBuy, TRENDING_ORDER, TRENDING_TIMEFRAMES, trendingRows, trendingSort, type RowBuy, type TrendingWindow } from "../phone-home-model";
import { useLaneHold, useVisibleArrivals, type useHomeBoard } from "../use-home-board";
import type { HomeController } from "../use-home-controller";
import { laneChoiceOf, laneFilterOf, UNBACKED_FIELDS } from "./desktop-home-model";
import { useRowFigures } from "./use-desktop-rows";
import styles from "./DesktopHome.module.css";

/** An empty lane's one line: where its coins come from (the phone's words). */
const EMPTY_WORD: Readonly<Record<AppHomeColumn, string>> = {
  new: "New launches land here live",
  graduating: "Coins past 40% land here live",
  graduated: "Graduations land here live",
};
/** A parked mouse stops holding its lane after this long (the wide Home's rule). */
const IDLE_RELEASE_MS = 3_000;
/** Each lane's first rows stream on a relay without lanes: the pool cap shared by three lanes. */
const LANE_POOLS = Math.floor(APP_HOME_LIVE_POOLS / APP_HOME_COLUMNS.length);
/** The Following read's one window, rows and page size (as the phone reads it). */
const FOLLOWING_ROWS = 20;
const FOLLOWING_READ_LIMIT = 50;

/** What every list needs to draw a coin and buy it in one tap. */
export type DesktopListContext = Readonly<{
  home: HomeController;
  nowMs: number;
  trading: boolean;
  balances: Readonly<Record<QuickPay, string>> | null;
  tap: (buy: RowBuy, coin: DesktopCoin) => void;
}>;

type CoinContext = DesktopListContext & Readonly<{
  column: AppHomeColumn;
  figures: LiveFigures;
  hot?: boolean;
  trail?: Trail;
  pop?: TradePop | null;
  arrival?: number;
}>;

/** One coin as a desktop row or card, from the read and its live figures. */
function coinNode(row: AppHomeCoin, view: DesktopView, { home, nowMs, trading, balances, tap, column, figures, hot = false, trail, pop = null, arrival }: CoinContext): ReactNode {
  const coin: DesktopCoin = homeCoinView(row, figures, { column, hot, nowMs, trail, ...(figures.asOfMs === null ? {} : { tick: figures.asOfMs }) });
  const buy = rowBuy(row, home.quick, nowMs, trading, balances);
  const shared = {
    busy: home.buys.busy.has(homeCoinKey(row)),
    coin,
    quickBuy: buy?.pill ?? null,
    onQuickBuy: (picked: DesktopCoin) => { if (buy) tap(buy, picked); },
  };
  return view === "grid"
    ? <DesktopCoinCard key={coin.key} {...shared} />
    : <DesktopCoinRow arrival={arrival} key={coin.key} lane={column} pop={pop} {...shared} />;
}

const mouse = (event: PointerEvent) => event.pointerType === "mouse";

type Board = ReturnType<typeof useHomeBoard>;

/** Each lane's rows through its saved filter (the phone's), kept while nothing they read changes. */
function useLanes(board: Board["board"], choices: HomeController["choices"], nowMs: number, figuresOf: Board["figuresOf"]) {
  return useMemo(() => Object.fromEntries(APP_HOME_COLUMNS.map((column) => [column,
    board ? phoneFilter(board[column], column, choices[column], nowMs, figuresOf) : null])) as Record<AppHomeColumn, readonly AppHomeCoin[] | null>,
  [board, nowMs, figuresOf, choices]);
}

/** Launches: New, Graduating and Graduated side by side and live, or one lane's cards in the grid view. */
export function LaunchesPanel({ read, board, live, figuresOf, pops, view, onViewed, ...rest }: DesktopListContext & Readonly<{
  read: Board["read"];
  board: Board["board"];
  live: Board["live"];
  figuresOf: Board["figuresOf"];
  pops: Board["trades"]["pops"];
  view: DesktopView;
  /** The rows to stream on a relay without lanes: each shown lane's first rows, up to the pool cap. */
  onViewed: (keys: readonly string[]) => void;
}>) {
  const ctx: DesktopListContext = rest;
  const { home, nowMs } = ctx;
  const { choices } = home;
  const [filtersOpen, setFiltersOpen] = useState<AppHomeColumn | null>(null);
  const lanes = useLanes(board, choices, nowMs, figuresOf);
  const { held, hold, release } = useLaneHold(lanes);
  const shown = useMemo(() => {
    if (!held) return lanes;
    const current = lanes[held.column];
    return current ? { ...lanes, [held.column]: heldLane(held.rows, current).rows } : lanes;
  }, [lanes, held]);
  const glow = useVisibleArrivals(live.arrivals, shown, held?.column ?? null);
  const failed = board === null && read.isError;
  const viewedKey = (view === "grid" ? [home.lane] : APP_HOME_COLUMNS)
    .flatMap((column) => (lanes[column] ?? []).slice(0, view === "grid" ? APP_HOME_LIVE_POOLS : LANE_POOLS).map((row) => statKey(row.coin_type)))
    .join(",");
  useEffect(() => { onViewed(viewedKey ? viewedKey.split(",") : []); }, [viewedKey, onViewed]);

  const rowsOf = (column: AppHomeColumn, as: DesktopView) => {
    const hot = board ? hotKeys(board[column]) : new Set<string>();
    return (shown[column] ?? []).map((row) => {
      const key = homeCoinKey(row);
      const stat = statKey(row.coin_type);
      return coinNode(row, as, {
        ...ctx, column, figures: figuresOf(row), hot: hot.has(key), trail: live.trails.get(stat),
        pop: pops.get(key) ?? null, arrival: glow.rows.has(stat) ? glow.seq : undefined,
      });
    });
  };

  if (view === "grid") {
    const lane = home.lane;
    return <div aria-label="Launches" role="tabpanel">
      <div className="gc-tabs">
        <Seg aria-label="Lane" fit onValueChange={home.pickLane} size="sm" value={lane}
          items={APP_HOME_COLUMNS.map((column) => ({ value: column, label: LANE_WORD[column] }))} />
      </div>
      <DesktopCoinGrid label={LANE_WORD[lane]}>{rowsOf(lane, "grid")}</DesktopCoinGrid>
      {failed ? <Retry onRetry={() => void read.refetch()} /> : null}
    </div>;
  }

  return <div aria-label="Launches" role="tabpanel">
    <div className={styles.lanes}>
      {APP_HOME_COLUMNS.map((column) => (
        <div className={styles.lane} key={column}
          onPointerLeave={(event) => { if (mouse(event)) release(); }}
          onPointerMove={(event) => { if (mouse(event)) hold(column, IDLE_RELEASE_MS); }}>
          <DesktopLane
            arrival={glow.lanes.has(column) ? glow.seq : undefined}
            empty={failed ? "Home did not load" : EMPTY_WORD[column]}
            filter={laneFilterOf(column, home.choice(column))}
            filtersOpen={filtersOpen === column}
            hidden={UNBACKED_FIELDS[column]}
            lane={column}
            loading={board === null && !read.isError}
            onFilterChange={(next) => home.setChoice(column, laneChoiceOf(column, next))}
            onFiltersOpenChange={(open) => setFiltersOpen(open ? column : null)}
            title={LANE_WORD[column]}
          >
            {rowsOf(column, "list")}
          </DesktopLane>
        </div>
      ))}
    </div>
    {failed ? <Retry onRetry={() => void read.refetch()} /> : null}
  </div>;
}

function Retry({ onRetry }: Readonly<{ onRetry: () => void }>) {
  return <div className={styles.retry}><KitButton onClick={onRetry} size="sm">Retry</KitButton></div>;
}

/** A list of Home rows outside the lanes (Trending, Following): rows in one column, or cards. */
function CoinList({ label, rows, view, figuresOf, pops, ctx, loading, empty }: Readonly<{
  label: string;
  rows: readonly AppHomeCoin[];
  view: DesktopView;
  figuresOf: (coin: AppHomeCoin) => LiveFigures;
  pops: ReadonlyMap<string, TradePop>;
  ctx: DesktopListContext;
  loading: boolean;
  empty: string | null;
}>) {
  const nodes = rows.map((row) => coinNode(row, view, { ...ctx, column: followingColumn(row), figures: figuresOf(row), pop: pops.get(homeCoinKey(row)) ?? null }));
  if (rows.length === 0) {
    return <p aria-busy={loading} className={`k-row-sub ${styles.note}`} role="status">{loading ? "Loading" : empty}</p>;
  }
  return view === "grid"
    ? <DesktopCoinGrid label={label}>{nodes}</DesktopCoinGrid>
    : <div aria-label={label} className={styles.list} role="list">{nodes.map((node, index) => <div key={rows[index] ? homeCoinKey(rows[index]) : index} role="listitem">{node}</div>)}</div>;
}

/** Trending: the Home read's coins over 1 h or 24 h in the chosen order, live. */
export function TrendingPanel({ view, window, onWindow, ...ctx }: DesktopListContext & Readonly<{ view: DesktopView; window: TrendingWindow; onWindow: (window: TrendingWindow) => void }>) {
  const client = useAppQueryClient();
  const sort = trendingSort(ctx.home.sort);
  const query = useMemo(() => ({ ...HOME_DEFAULT_QUERY, window, sort: TRENDING_ORDER[sort]! }), [window, sort]);
  const read = useQuery(discoverQuery(query, true), client);
  useListLive(query, read.data !== undefined);
  const rows = useMemo(() => read.data ? followingRows(withoutTestCoins(read.data).coins as readonly HomeCoin[]) : [], [read.data]);
  const { figuresOf, pops } = useRowFigures(rows, window);
  const ordered = trendingRows(rows, sort, (row) => figuresOf(row).changeBps);
  const failed = read.isError && !read.data;
  return <div aria-label="Trending" role="tabpanel">
    <div className="tr-ctl">
      <Seg aria-label="Timeframe" fit onValueChange={onWindow} size="sm" value={window}
        items={TRENDING_TIMEFRAMES.map((frame) => ({ value: frame, label: frame, "aria-label": frame === "1h" ? "1 hour" : "24 hours" }))} />
    </div>
    <CoinList ctx={ctx} empty={failed ? "Trending did not load" : "Nothing trending yet"} figuresOf={figuresOf} label="Trending"
      loading={!read.data && !read.isError} pops={pops} rows={ordered} view={view} />
    {failed ? <Retry onRetry={() => void read.refetch()} /> : null}
  </div>;
}

/** An empty Following list's one line: sign in, retry, no verified match, or follow someone. */
function followingEmpty(signedOut: boolean, failed: boolean, filtered: boolean): string {
  if (signedOut) return "Sign in to see what the people you follow buy";
  if (failed) return "Following did not load";
  return filtered ? "No match" : "Follow traders to see their coins";
}

/** Following: the coins the people you follow traded today, newest first, live. */
export function FollowingPanel({ verified, onSignIn, ...ctx }: DesktopListContext & Readonly<{ verified: boolean; onSignIn: () => void }>) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const token = viewer.getAccessToken;
  const enabled = viewer.signedIn && token !== undefined && viewer.callsign !== null;
  const read = useInfiniteQuery({
    ...followingCoinPagesQuery(token ?? (async () => null), viewer.callsign ?? "", HOME_DEFAULT_WINDOW, FOLLOWING_READ_LIMIT),
    enabled,
  }, client);
  const data = read.isPlaceholderData ? undefined : read.data;
  const all = useMemo(() => followingRows(data ? data.pages.flatMap((one) => withoutTestCoins(one).coins) : []).slice(0, FOLLOWING_ROWS), [data]);
  const more = data !== undefined && followingNeedsMore(all.length, FOLLOWING_ROWS, data.pages, enabled && !read.isFetching && !read.isError);
  const { fetchNextPage } = read;
  useEffect(() => { if (more) void fetchNextPage(); }, [more, fetchNextPage]);
  const rows = useMemo(() => verified ? all.filter((row) => row.verified_team === true) : all, [all, verified]);
  const { figuresOf, pops } = useRowFigures(rows, HOME_DEFAULT_WINDOW);
  const signedOut = !viewer.signedIn && !viewer.sessionPending;
  const failed = read.isError && all.length === 0;
  const waiting = enabled && !read.isError && (data === undefined || (all.length === 0 && (more || read.isFetchingNextPage)));
  const loading = !signedOut && (viewer.sessionPending || waiting);
  const empty = followingEmpty(signedOut, failed, verified && all.length > 0);
  return <div aria-label="Following" role="tabpanel">
    <CoinList ctx={ctx} empty={empty} figuresOf={figuresOf} label="Following" loading={loading} pops={pops}
      rows={signedOut ? [] : rows} view="list" />
    {signedOut ? <div className={styles.retry}><KitButton onClick={onSignIn} size="sm" variant="primary">Sign in</KitButton></div> : null}
    {failed ? <Retry onRetry={() => void read.refetch()} /> : null}
  </div>;
}
