"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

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
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readableUsd } from "#web/lib/market-format.ts";

import { homeCoinKey } from "../coin-home/home-model";
import { newerHomePrice, useHomePrices } from "../coin-home/use-home-prices";
import { useHomeSolid } from "../coin-home/use-home-solid.ts";
import type { HomeListCoin } from "../coin-home/use-home-rank";
import { appHomeQuery } from "./app-home-client";
import { liveBoard, shownPools, statKey, visibleArrivals, type Board } from "./app-home-live";
import {
  activeFilters, appHomePrefsCookieLine, COLUMN_FILTER_FIELDS, filterColumn, hotKeys, HOLDER_CHOICES, liveFigures,
  MARKET_CAP_CHOICES, NO_FILTERS, PROGRESS_CHOICES, VOLUME_CHOICES, WITHIN_CHOICES,
  type AppHomePrefs, type ColumnFilters, type LiveFigures,
} from "./app-home-model";
import { useHomeLive, type Arrival } from "./use-home-live";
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
  initialPrefs: AppHomePrefs;
  nowMs: number;
  trading: boolean;
}>;

function writePrefs(prefs: AppHomePrefs) {
  try {
    document.cookie = appHomePrefsCookieLine(prefs, window.location.protocol === "https:");
  } catch {
    // A refused cookie: the choice still holds for this visit.
  }
}

const EMPTY_BOARD: Board = { new: [], graduating: [], graduated: [] };

/**
 * The app Home: New, Graduating and Graduated side by side (a pager on phones). The shown rows'
 * numbers come live from their pools' `coin_stats`; new launches join New, a curve past 40 % joins
 * Graduating and a migration joins Graduated as they happen. Only such an arrival into a coin a
 * reader can see (after filters) glows its row and its column's title and plays one sound.
 */
export function AppHome({ initial, initialPrefs, nowMs: serverNowMs, trading }: AppHomeProps) {
  const client = useAppQueryClient();
  const [prefs, setPrefs] = useState(initialPrefs);
  const save = (next: AppHomePrefs) => { setPrefs(next); writePrefs(next); };
  const read = useQuery({
    ...appHomeQuery(prefs.window),
    initialData: initial?.window === prefs.window ? initial : undefined,
    initialDataUpdatedAt: serverNowMs,
  }, client);
  const data = read.data;
  const nowMs = useNow(serverNowMs, 30_000);
  const phone = usePhoneLayout();
  const lane = prefs.lane;

  const [shownBoard, setShownBoard] = useState<Board | null>(null);
  const pools = useMemo(() => shownPools(shownBoard ?? EMPTY_BOARD, phone || prefs.view === "grid" ? lane : null), [shownBoard, phone, prefs.view, lane]);
  const live = useHomeLive(data !== undefined, pools, shownBoard, prefs.window);
  const board = useMemo(() => data ? liveBoard(data.columns, live.launches, live.stats) : null, [data, live.launches, live.stats]);
  if (board !== shownBoard) setShownBoard(board);

  const all = useMemo(() => board ? APP_HOME_COLUMNS.flatMap((column) => board[column]) : [], [board]);
  const graduated = useMemo(() => board?.graduated ?? [], [board]);
  const { cues, onTradeCue, announcement } = useHomeSolid(all as unknown as readonly HomeListCoin[], data !== undefined);
  const prices = useHomePrices(graduated as unknown as Parameters<typeof useHomePrices>[0], data !== undefined, onTradeCue);
  const figuresOf = (coin: AppHomeCoin): LiveFigures => liveFigures(coin, {
    price: newerHomePrice(prices, coin as unknown as Parameters<typeof newerHomePrice>[1], coin.live_inputs?.price_checkpoint ?? 0),
    ...(coin.launch_id ? live.curves.get(coin.launch_id) : undefined),
    stat: live.stats.get(statKey(coin.coin_type)),
    window: prefs.window,
  });
  const lanes = useMemo(() => Object.fromEntries(APP_HOME_COLUMNS.map((column) => [column,
    board ? filterColumn(board[column], column, prefs.filters[column], nowMs, figuresOf) : null])) as Record<AppHomeColumn, readonly AppHomeCoin[] | null>,
  // `figuresOf` reads the same live inputs listed here.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [board, prefs.filters, nowMs, prices, live.curves, live.stats, prefs.window]);
  const glow = useVisibleArrivals(live.arrivals, lanes);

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
  // A phone opens on the saved lane.
  const restoreLane = useEffectEvent(() => {
    const node = pager.current;
    if (node && node.scrollWidth > node.clientWidth) node.scrollTo({ left: APP_HOME_COLUMNS.indexOf(lane) * node.clientWidth });
  });
  useEffect(() => restoreLane(), []);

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
    </div>
    <div className={styles.lanes} onScroll={onPagerScroll} ref={pager}>
      {APP_HOME_COLUMNS.map((column) => {
        const rows = lanes[column];
        const hot = board ? hotKeys(board[column]) : new Set<string>();
        return <section aria-labelledby={`${ids}-h-${column}`} className={styles.lane} data-lane={column} data-picked={lane === column || undefined} id={`${ids}-${column}`} key={column}>
          <header className={styles.laneHead}>
            <h2 className={styles.laneTitle} data-lane={column} id={`${ids}-h-${column}`}>
              <span className={styles.titleWord} data-glow={glow.lanes.has(column) || undefined} key={glow.lanes.has(column) ? glow.seq : 0}>{LANE_WORD[column]}</span>
            </h2>
            <ColumnFilterMenu column={column} filters={filtersFor(column)} onChange={(next) => setFilters(column, next)} />
          </header>
          <LaneBody
            error={read.isError} filtered={activeFilters(filtersFor(column)) > 0} onReset={() => setFilters(column, NO_FILTERS)} onRetry={() => void read.refetch()}
            pending={read.isPlaceholderData} rows={rows} view={prefs.view}
            render={(coin) => {
              const key = homeCoinKey(coin);
              const props = {
                coin, column, figures: figuresOf(coin), hot: hot.has(key), solid: cues.get(key) ?? null, nowMs, quick, trading,
                glow: glow.rows.has(statKey(coin.coin_type)) ? glow.seq : null,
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

/**
 * The latest batch of arrivals a reader can see: coins in a column's rows after its filters.
 * One sound per batch with any; rank churn and filtered-out coins never glow or sound.
 */
function useVisibleArrivals(arrivals: Readonly<{ items: readonly Arrival[]; seq: number }>, lanes: Readonly<Record<AppHomeColumn, readonly AppHomeCoin[] | null>>) {
  const [seen, setSeen] = useState(0);
  const [glow, setGlow] = useState<Readonly<{ rows: ReadonlySet<string>; lanes: ReadonlySet<AppHomeColumn>; seq: number }>>({ rows: new Set(), lanes: new Set(), seq: 0 });
  if (arrivals.seq !== seen) {
    setSeen(arrivals.seq);
    const visible = visibleArrivals(arrivals.items, lanes);
    if (visible.rows.size) setGlow({ ...visible, seq: glow.seq + 1 });
  }
  const { play } = useFeelSound();
  const chime = useEffectEvent(() => play({ kind: "notification" }));
  useEffect(() => { if (glow.seq > 0) chime(); }, [glow.seq]);
  return glow;
}

type LaneBodyProps = Readonly<{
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
function LaneBody({ rows, view, error, filtered, pending, onRetry, onReset, render }: LaneBodyProps) {
  if (rows === null) return error ? <EmptyState action={<Button onClick={onRetry} size="sm">Retry</Button>} listEmpty role="alert" title="Home did not load" /> : <LaneSkeleton />;
  if (rows.length === 0) return <EmptyState action={filtered ? <Button onClick={onReset} size="sm">Reset filters</Button> : undefined} listEmpty role="status" title={filtered ? "No match" : "Nothing yet"} />;
  return <ol aria-busy={pending || undefined} className={view === "grid" ? styles.grid : styles.list}>{rows.map(render)}</ol>;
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

