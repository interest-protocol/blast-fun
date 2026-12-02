"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent, type ReactNode } from "react";

import { APP_HOME_COLUMNS, type AppHome as AppHomeRead, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_WINDOWS, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { Checkbox } from "#web/components/blast-ui/Checkbox.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { FilterMenu } from "#web/components/blast-ui/FilterMenu.tsx";
import { GridIcon } from "#web/components/blast-ui/Icons.tsx";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { SkeletonBox, SkeletonRows } from "#web/components/blast-ui/Skeleton.tsx";
import { SelectField } from "#web/components/blast-ui/TextField.tsx";
import { useFeelSound } from "#web/components/blast-feel/FeelProvider.tsx";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readableUsd } from "#web/lib/market-format.ts";

import { homeCoinKey } from "../coin-home/home-model";
import { newerHomePrice, useHomePrices } from "../coin-home/use-home-prices";
import { useHomeSolid } from "../coin-home/use-home-solid.ts";
import type { HomeListCoin } from "../coin-home/use-home-rank";
import { useRankMotion } from "../coin-home/use-rank-motion";
import { appHomeQuery } from "./app-home-client";
import { heldLane, laneBoard, laneStats, liveBoard, statKey, viewedPools, visibleArrivals, type Board, type LiveStats } from "./app-home-live";
import {
  activeFilters, COLUMN_FILTER_FIELDS, filterColumn, hotKeys, HOLDER_CHOICES, liveFigures,
  MARKET_CAP_CHOICES, NO_FILTERS, PROGRESS_CHOICES, VOLUME_CHOICES, WITHIN_CHOICES,
  type AppHomePrefs, type ColumnFilters, type LiveFigures,
} from "./app-home-model";
import { useHomeLive, type Arrival, type StreamHealth } from "./use-home-live";
import { useHomePools } from "./use-home-pools";
import { AppHomeCard, AppHomeRow } from "./AppHomeRow";
import { QuickBuyFooter, QuickBuyMenu } from "./QuickBuy";
import styles from "./AppHome.module.css";

const LANE_WORD: Readonly<Record<AppHomeColumn, string>> = { new: "New", graduating: "Graduating", graduated: "Graduated" };
const WINDOW_OPTIONS = HOME_WINDOWS.map((window) => [window, window] as const);
const WITHIN_WORD: Readonly<Record<ColumnFilters["within"], string>> = { any: "Any", "5m": "5 min", "1h": "1 hour", "6h": "6 hours", "24h": "24 hours" };
const usdFloor = (value: number) => value ? `${readableUsd(String(value))}+` : "Any";

function ListIcon() {
  return <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2" viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16" /></svg>;
}

export type AppHomeProps = Readonly<{
  initial: AppHomeRead | null;
  /** The device's choices; `onPrefs` saves a change (state and cookie, held by the screen). */
  prefs: AppHomePrefs;
  onPrefs: (prefs: AppHomePrefs) => void;
  /** The display clock's start: the server time on first paint, the switch time when the tab opens later. */
  nowMs: number;
  /** When the server read `initial` (the server time), so a remount after a long stay still refetches a stale board. */
  initialAt: number;
  trading: boolean;
}>;

/** How often the read refetches while the stream is down or stale (ours: the stream is the live path; this only keeps a stuck tab moving). */
const STUCK_REFETCH_MS = 30_000;
const NO_STATS: LiveStats = new Map();
/** How long "Live" shows after the stream comes back. */
const BACK_MS = 2_000;
/** A finger's hold ends this long after it lifts, so the tap's click lands on the row it touched (ours). */
const TOUCH_RELEASE_MS = 300;
/** A mouse that stops moving over a lane lets it go after this long (ours). */
const IDLE_RELEASE_MS = 3_000;

/** The phone layout (one lane on a swipe pager): its width bound matches `AppHome.module.css`. */
const PHONE_QUERY = "(max-width: 760px)";
const phone = {
  subscribe(listener: () => void) {
    const query = window.matchMedia?.(PHONE_QUERY);
    query?.addEventListener("change", listener);
    return () => query?.removeEventListener("change", listener);
  },
  get: () => window.matchMedia?.(PHONE_QUERY).matches ?? false,
  /** Unknown until hydration, so a phone never asks for all three lanes first. */
  server: () => null,
};

/**
 * The rows in view, by `data-stat` key: one IntersectionObserver over every row. A lane off screen
 * (another phone page, a hidden grid lane) has none in view.
 */
export function useRowsInView(): readonly [ReadonlySet<string>, (node: HTMLElement | null) => (() => void) | undefined] {
  const [keys, setKeys] = useState<ReadonlySet<string>>(() => new Set());
  const seen = useRef(new Set<string>());
  const observer = useRef<IntersectionObserver | null>(null);
  const publish = useCallback(() => setKeys(new Set(seen.current)), []);
  const observe = useCallback((node: HTMLElement | null) => {
    const key = node?.dataset.stat;
    if (!node || !key) return undefined;
    if (typeof IntersectionObserver !== "function") {
      seen.current.add(key);
      publish();
      return () => { seen.current.delete(key); publish(); };
    }
    observer.current ??= new IntersectionObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const at = (entry.target as HTMLElement).dataset.stat;
        if (!at) continue;
        if (entry.isIntersecting && !seen.current.has(at)) { seen.current.add(at); changed = true; }
        if (!entry.isIntersecting && seen.current.delete(at)) changed = true;
      }
      if (changed) publish();
    });
    const watching = observer.current;
    watching.observe(node);
    return () => {
      watching.unobserve(node);
      if (seen.current.delete(key)) publish();
    };
  }, [publish]);
  useEffect(() => () => observer.current?.disconnect(), []);
  return [keys, observe];
}

const STREAM_WORD = { down: "Reconnecting", stale: "Syncing" } as const;

/**
 * The stream's word on screen: "Reconnecting" while the socket is down, "Syncing" while the relay is
 * up but its numbers stopped, "Live" for a moment once back (which also refetches the read).
 */
function useStreamWord(health: StreamHealth, refetch: () => void): "Reconnecting" | "Syncing" | "Live" | null {
  const [seen, setSeen] = useState(health);
  const [back, setBack] = useState(false);
  if (health !== seen) {
    setSeen(health);
    setBack(health === "live");
  }
  const onBack = useEffectEvent(refetch);
  useEffect(() => {
    if (!back) return;
    onBack();
    const timer = window.setTimeout(() => setBack(false), BACK_MS);
    return () => window.clearTimeout(timer);
  }, [back]);
  if (health !== "live") return STREAM_WORD[health];
  return back ? "Live" : null;
}

/**
 * The app Home: New, Graduating and Graduated side by side (a pager on phones). Each lane, its order
 * and its coins' numbers come live from the relay's shared lane feed (or, on a relay without it, the
 * rows in view stream on their pools); new launches join New, a curve past 40 % joins
 * Graduating and a migration joins Graduated as they happen. Only such an arrival into a coin a
 * reader can see (after filters) glows its row and its column's title and plays one sound.
 */
export function AppHome({ initial, initialAt, prefs, onPrefs: save, nowMs: serverNowMs, trading }: AppHomeProps) {
  const client = useAppQueryClient();
  const [streamStuck, setStreamStuck] = useState(false);
  const read = useQuery({
    ...appHomeQuery(prefs.window),
    initialData: initial?.window === prefs.window ? initial : undefined,
    initialDataUpdatedAt: initialAt,
    // Only while the stream is down or stale: then the read is the one source that still moves.
    refetchInterval: streamStuck ? STUCK_REFETCH_MS : false,
  }, client);
  const data = read.data;
  const nowMs = useNow(serverNowMs, 30_000);
  const lane = prefs.lane;

  // A phone follows the lane it shows; a wider screen shows and follows all three.
  const onPhone = useSyncExternalStore(phone.subscribe, phone.get, phone.server);
  const followed = useMemo(() => onPhone === null ? [] : onPhone ? [lane] : APP_HOME_COLUMNS, [onPhone, lane]);
  const lanesLive = useHomeLive(data !== undefined, followed);
  const laneless = lanesLive.laneless;
  // Without lanes (an older relay, or the lane feed off), Home streams as before it: launches from the
  // bonding views' New page, and each row in view on its pool.
  const boardRef = useRef<Board | null>(null);
  const pools = useHomePools(data !== undefined && laneless, boardRef, prefs.window);
  const live = laneless ? pools : lanesLive;
  // While the lanes are down or stale, the 30 s recovery read is the board: kept lanes would hide its coins.
  const lanesUp = !laneless && lanesLive.health === "live";
  const stats = useMemo(() => {
    if (laneless) return pools.stats;
    return lanesUp ? laneStats(lanesLive.views) : NO_STATS;
  }, [laneless, lanesUp, lanesLive.views, pools.stats]);
  const board = useMemo(() => {
    if (!data) return null;
    if (laneless) return liveBoard(data.columns, pools.launches, stats);
    return liveBoard(lanesUp ? laneBoard(data.columns, lanesLive.views, prefs.window) : data.columns, [], stats);
  }, [data, laneless, lanesUp, lanesLive.views, pools.launches, prefs.window, stats]);
  useLayoutEffect(() => { boardRef.current = board; }, [board]);
  if ((live.health !== "live") !== streamStuck) setStreamStuck(live.health !== "live");
  const streamWord = useStreamWord(live.health, () => void read.refetch());

  // Without lanes, stream the rows a reader can see; the pool set changes at most once per delay.
  const [inView, observe] = useRowsInView();
  const viewed = useMemo(() => board && laneless ? viewedPools(board, inView) : [], [board, laneless, inView]);
  const poolKey = viewed.join(",");
  const { setPools } = pools;
  // `viewed` is read through its key: a new board with the same pools sets nothing.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setPools(viewed), [poolKey, setPools]);

  const all = useMemo(() => board ? APP_HOME_COLUMNS.flatMap((column) => board[column]) : [], [board]);
  const graduated = useMemo(() => board?.graduated ?? [], [board]);
  const { cues, onTradeCue, announcement } = useHomeSolid(all as unknown as readonly HomeListCoin[], data !== undefined);
  const prices = useHomePrices(graduated as unknown as Parameters<typeof useHomePrices>[0], data !== undefined, onTradeCue);
  const figuresOf = (coin: AppHomeCoin): LiveFigures => liveFigures(coin, {
    price: newerHomePrice(prices, coin as unknown as Parameters<typeof newerHomePrice>[1], coin.live_inputs?.price_checkpoint ?? 0),
    ...(laneless && coin.launch_id ? pools.curves.get(coin.launch_id) : undefined),
    stat: stats.get(statKey(coin.coin_type)),
    window: prefs.window,
  });
  const lanes = useMemo(() => Object.fromEntries(APP_HOME_COLUMNS.map((column) => [column,
    board ? filterColumn(board[column], column, prefs.filters[column], nowMs, figuresOf) : null])) as Record<AppHomeColumn, readonly AppHomeCoin[] | null>,
  // `figuresOf` reads the same live inputs listed here.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [board, prefs.filters, nowMs, prices, laneless, pools.curves, stats, prefs.window]);

  // A lane under the pointer or a finger holds its order; coins that arrive meanwhile wait, then the lane reorders with motion.
  const { held, hold, release, releaseSoon } = useLaneHold(lanes);
  const shown = useMemo(() => {
    if (!held) return { lanes, queued: 0 };
    const current = lanes[held.column];
    if (!current) return { lanes, queued: 0 };
    const kept = heldLane(held.rows, current);
    return { lanes: { ...lanes, [held.column]: kept.rows }, queued: kept.queued };
  }, [lanes, held]);
  const glow = useVisibleArrivals(live.arrivals, shown.lanes, held?.column ?? null);

  const pager = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const ids = useId();
  const pickLane = (next: AppHomeColumn) => {
    if (next !== prefs.lane) save({ ...prefs, lane: next });
    const node = pager.current;
    if (node && node.scrollWidth > node.clientWidth) node.scrollTo({ left: APP_HOME_COLUMNS.indexOf(next) * node.clientWidth, behavior: "smooth" });
  };
  // The underline follows the finger: the pager's scroll sets its place, the nearest page picks the tab.
  const onPagerScroll = () => {
    const node = pager.current;
    if (!node || node.scrollWidth <= node.clientWidth) return;
    const at = node.scrollLeft / node.clientWidth;
    tabs.current?.style.setProperty("--pager", String(at));
    const nearest = APP_HOME_COLUMNS[Math.round(at)];
    if (nearest && nearest !== lane) save({ ...prefs, lane: nearest });
  };
  // A phone opens on the saved lane, and stays on it when the layout changes (the pager's pages are rebuilt).
  const restoreLane = useEffectEvent(() => {
    const node = pager.current;
    if (node && node.scrollWidth > node.clientWidth) node.scrollTo({ left: APP_HOME_COLUMNS.indexOf(lane) * node.clientWidth });
  });
  useEffect(() => restoreLane(), [prefs.view]);

  const quick = { amount: prefs.amount, pay: prefs.pay, slippageBps: prefs.slippageBps };
  const setQuick = (next: typeof quick) => save({ ...prefs, ...next });
  const filtersFor = (column: AppHomeColumn) => prefs.filters[column];
  const setFilters = (column: AppHomeColumn, filters: ColumnFilters) => save({ ...prefs, filters: { ...prefs.filters, [column]: filters } });

  return <div className={styles.home} data-view={prefs.view}>
    <span className="sr-only" role="status" ref={announcement} />
    <div className={styles.laneTabs} ref={tabs} style={{ "--pager": APP_HOME_COLUMNS.indexOf(lane) } as CSSProperties}>
      <div className={styles.tabsTrack}><Segmented
        label="Columns" onChange={pickLane} stretch tabs value={lane}
        options={APP_HOME_COLUMNS.map((column) => [column, <span className={styles.laneWord} data-glow={glow.lanes.has(column) || undefined} data-lane={column} key={`${column}:${glow.lanes.has(column) ? glow.seq : 0}`}>{LANE_WORD[column]}</span>] as const)}
        panelId={(column) => `${ids}-${column}`} tabId={(column) => `${ids}-tab-${column}`}
      />
      <span aria-hidden="true" className={styles.underline} /></div>
      <span className={styles.tabFilter}>
        <ColumnFilterMenu column={lane} filters={filtersFor(lane)} onChange={(next) => setFilters(lane, next)} />
      </span>
    </div>
    <div className={styles.toolbar}>
      <Segmented label="Window" onChange={(window: HomeWindow) => save({ ...prefs, window })} options={WINDOW_OPTIONS} size="sm" value={prefs.window} />
      <Segmented label="Layout" onChange={(view) => save({ ...prefs, view })} options={[["list", <><ListIcon /><span className={styles.viewWord}>List</span></>], ["grid", <><GridIcon /><span className={styles.viewWord}>Grid</span></>]] as const} size="sm" value={prefs.view} className={styles.viewPick} />
      <span className={styles.phoneOnly}>
        <QuickBuyMenu onChange={setQuick} quick={quick} />
      </span>
      {/* At the toolbar's free end (fixed over the pager on phones): the word never moves or covers a row. */}
      <span className={styles.streamSlot} role="status">{streamWord ? <span className={styles.stream} data-down={streamWord !== "Live" || undefined}>{streamWord}</span> : null}</span>
    </div>
    <div className={styles.lanes} onScroll={onPagerScroll} ref={pager}>
      {APP_HOME_COLUMNS.map((column) => {
        const rows = shown.lanes[column];
        const holding = held?.column === column;
        const hot = board ? hotKeys(board[column]) : new Set<string>();
        // The whole lane holds, its "+N" included, so that button can be reached and pressed.
        return <section
          aria-labelledby={`${ids}-h-${column}`} className={styles.lane} data-lane={column} data-picked={lane === column || undefined} id={`${ids}-${column}`} key={column}
          onPointerLeave={(event) => { if (mouse(event)) release(); }}
          onPointerMove={(event) => { if (mouse(event)) hold(column, IDLE_RELEASE_MS); }}
          onTouchCancel={releaseSoon} onTouchEnd={releaseSoon} onTouchStart={() => hold(column)}
        >
          <header className={styles.laneHead}>
            <h2 className={styles.laneTitle} data-lane={column} id={`${ids}-h-${column}`}>
              <span className={styles.titleWord} data-glow={glow.lanes.has(column) || undefined} key={glow.lanes.has(column) ? glow.seq : 0}>{LANE_WORD[column]}</span>
            </h2>
            {holding && shown.queued ? <Button className={styles.queued} onClick={release} size="xs" variant="ghost">+{shown.queued}<span className="sr-only"> new, show</span></Button> : null}
            <ColumnFilterMenu column={column} filters={filtersFor(column)} onChange={(next) => setFilters(column, next)} />
          </header>
          <LaneBody
            error={read.isError} filtered={activeFilters(filtersFor(column)) > 0} onReset={() => setFilters(column, NO_FILTERS)} onRetry={() => void read.refetch()}
            column={column}
            pending={read.isPlaceholderData} rows={rows} view={prefs.view}
            render={(coin) => {
              const key = homeCoinKey(coin);
              const props = {
                coin, column, figures: figuresOf(coin), hot: hot.has(key), solid: cues.get(key) ?? null, nowMs, quick, trading,
                glow: glow.rows.has(statKey(coin.coin_type)) ? glow.seq : null,
                trail: live.trails.get(statKey(coin.coin_type)), observe: laneless ? observe : undefined,
              } as const;
              return prefs.view === "grid" ? <AppHomeCard key={key} {...props} /> : <AppHomeRow key={key} {...props} />;
            }}
          />
        </section>;
      })}
    </div>
    <QuickBuyFooter onChange={setQuick} quick={quick} />
  </div>;
}

/** A mouse or pen: a finger holds by touch events instead. */
const mouse = (event: PointerEvent) => event.pointerType !== "touch";

type HeldLane = Readonly<{ column: AppHomeColumn; rows: readonly AppHomeCoin[] }>;

/**
 * The lane held still under the reader's pointer or finger. A hold ends when the mouse leaves, when it
 * rests `IDLE_RELEASE_MS` (so a parked mouse never freezes a lane), on `release` (the "+N" button), or
 * `TOUCH_RELEASE_MS` after a finger lifts (so the tap's click lands before the lane reorders).
 */
function useLaneHold(lanes: Readonly<Record<AppHomeColumn, readonly AppHomeCoin[] | null>>) {
  const [held, setHeld] = useState<HeldLane | null>(null);
  const timer = useRef<number | null>(null);
  const stop = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const release = () => {
    stop();
    setHeld(null);
  };
  /** Holds `column`; with `after`, the hold ends that long from now unless held again. */
  const hold = (column: AppHomeColumn, after?: number) => {
    stop();
    const rows = lanes[column];
    if (rows && held?.column !== column) setHeld({ column, rows });
    if (after !== undefined) timer.current = window.setTimeout(release, after);
  };
  const releaseSoon = () => {
    stop();
    timer.current = window.setTimeout(release, TOUCH_RELEASE_MS);
  };
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  return { held, hold, release, releaseSoon };
}

/**
 * The latest batch of arrivals a reader can see: coins in a column's rows after its filters.
 * One sound per batch with any; rank churn and filtered-out coins never glow or sound. An arrival
 * into a held lane waits and glows when that lane's hold ends, whichever lane is held next.
 */
function useVisibleArrivals(arrivals: Readonly<{ items: readonly Arrival[]; seq: number }>, lanes: Readonly<Record<AppHomeColumn, readonly AppHomeCoin[] | null>>, held: AppHomeColumn | null) {
  const [seen, setSeen] = useState(0);
  const [waiting, setWaiting] = useState<readonly Arrival[]>([]);
  const [glow, setGlow] = useState<Readonly<{ rows: ReadonlySet<string>; lanes: ReadonlySet<AppHomeColumn>; seq: number }>>({ rows: new Set(), lanes: new Set(), seq: 0 });
  const fresh = arrivals.seq !== seen ? arrivals.items : [];
  const released = waiting.filter((item) => item.column !== held);
  if (arrivals.seq !== seen || released.length) {
    setSeen(arrivals.seq);
    const visible = visibleArrivals([...released, ...fresh], lanes);
    const kept = waiting.filter((item) => item.column === held);
    const wait = [...kept, ...fresh.filter((item) => item.column === held && !visible.rows.has(item.key))];
    if (wait.length !== waiting.length || released.length) setWaiting(wait);
    if (visible.rows.size) setGlow({ ...visible, seq: glow.seq + 1 });
  }
  const { play } = useFeelSound();
  const chime = useEffectEvent(() => play({ kind: "notification" }));
  useEffect(() => { if (glow.seq > 0) chime(); }, [glow.seq]);
  return glow;
}

type LaneBodyProps = Readonly<{
  column: AppHomeColumn;
  rows: readonly AppHomeCoin[] | null;
  view: AppHomePrefs["view"];
  error: boolean;
  filtered: boolean;
  pending: boolean;
  onRetry: () => void;
  onReset: () => void;
  render: (coin: AppHomeCoin) => ReactNode;
}>;

/** A column's body: loading, failed, empty (with Reset when filters hide everything), or its coins. */
function LaneBody({ column, rows, view, error, filtered, pending, onRetry, onReset, render }: LaneBodyProps) {
  // A reorder slides (list only: the motion is vertical); a new view or lane starts still.
  const motion = useRankMotion(rows?.map(homeCoinKey).join(",") ?? "", { group: `${column}:${view}` });
  if (rows === null) return error ? <EmptyState action={<Button onClick={onRetry} size="sm">Retry</Button>} listEmpty role="alert" title="Home did not load" /> : <LaneSkeleton />;
  if (rows.length === 0) return <EmptyState action={filtered ? <Button onClick={onReset} size="sm">Reset filters</Button> : undefined} listEmpty role="status" title={filtered ? "No match" : "Nothing yet"} />;
  return <ol aria-busy={pending || undefined} className={view === "grid" ? styles.grid : styles.list} ref={view === "list" ? motion : undefined}>{rows.map(render)}</ol>;
}

function LaneSkeleton() {
  return <SkeletonRows count={8} label="Loading coins" rowClassName={styles.skeletonRow}>
    <SkeletonBox round className={styles.skeletonMark} /><SkeletonBox className={styles.skeletonLine} />
  </SkeletonRows>;
}

function ColumnFilterMenu({ column, filters, onChange }: Readonly<{ column: AppHomeColumn; filters: ColumnFilters; onChange: (filters: ColumnFilters) => void }>) {
  const fields = COLUMN_FILTER_FIELDS[column];
  const count = activeFilters(filters);
  const set = <K extends keyof ColumnFilters>(key: K, value: ColumnFilters[K]) => onChange({ ...filters, [key]: value });
  const select = (key: "minMarketCap" | "minVolume" | "minHolders" | "minProgress", label: string, choices: readonly number[], word: (value: number) => string): ReactNode =>
    <label key={key}>{label}<SelectField aria-label={label} onChange={(event) => set(key, Number(event.target.value))} value={filters[key]}>
      {choices.map((value) => <option key={value} value={value}>{word(value)}</option>)}
    </SelectField></label>;
  const field: Readonly<Record<keyof ColumnFilters, () => ReactNode>> = {
    within: () => <label key="within">{column === "new" ? "Launched" : "Traded"}<SelectField aria-label={column === "new" ? "Launched" : "Traded"} onChange={(event) => set("within", event.target.value as ColumnFilters["within"])} value={filters.within}>
      {WITHIN_CHOICES.map((value) => <option key={value} value={value}>{WITHIN_WORD[value]}</option>)}
    </SelectField></label>,
    minMarketCap: () => select("minMarketCap", "Market cap", MARKET_CAP_CHOICES, usdFloor),
    minVolume: () => select("minVolume", "Volume", VOLUME_CHOICES, usdFloor),
    minHolders: () => select("minHolders", "Holders", HOLDER_CHOICES, (value) => value ? `${value}+` : "Any"),
    minProgress: () => select("minProgress", "Bonded", PROGRESS_CHOICES, (value) => value ? `${value}%+` : "Any"),
    knownDeployer: () => <label key="knownDeployer"><Checkbox checked={filters.knownDeployer} onChange={(event) => set("knownDeployer", event.target.checked)} />Known creator</label>,
  };
  return <FilterMenu active={count > 0} label={`${LANE_WORD[column]} filters`}>
    {fields.map((key) => field[key]())}
    {count ? <Button onClick={() => onChange(NO_FILTERS)} size="sm">Reset filters</Button> : null}
  </FilterMenu>;
}

