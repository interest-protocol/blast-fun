"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { APP_HOME_COLUMNS, type AppHome as AppHomeRead, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_WINDOWS, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import type { DiscoveryMetrics } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { Checkbox } from "#web/components/blast-ui/Checkbox.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { FilterMenu } from "#web/components/blast-ui/FilterMenu.tsx";
import { GridIcon } from "#web/components/blast-ui/Icons.tsx";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { SkeletonBox, SkeletonRows } from "#web/components/blast-ui/Skeleton.tsx";
import { SelectField } from "#web/components/blast-ui/TextField.tsx";
import { useFeelSound } from "#web/components/blast-feel/FeelProvider.tsx";
import { useLiveDiscovery } from "#web/components/launchpad/discovery/discovery-live.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readableUsd } from "#web/lib/market-format.ts";

import { homeCoinKey } from "../coin-home/home-model";
import { newerHomePrice, useHomePrices } from "../coin-home/use-home-prices";
import { useHomeSolid } from "../coin-home/use-home-solid.ts";
import type { HomeListCoin } from "../coin-home/use-home-rank";
import { appHomeQuery } from "./app-home-client";
import {
  activeFilters, appHomePrefsCookieLine, arrivals, columnKeys, COLUMN_FILTER_FIELDS, filterColumn, hotKeys, HOLDER_CHOICES, liveFigures,
  MARKET_CAP_CHOICES, NO_FILTERS, PROGRESS_CHOICES, VOLUME_CHOICES, WITHIN_CHOICES,
  type AppHomePrefs, type ColumnFilters, type ColumnKeys, type LiveInputs,
} from "./app-home-model";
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

/** Live figures per launch from the bonding views' stream pages. */
function useCurveLive(): ReadonlyMap<string, LiveInputs> {
  const { pages } = useLiveDiscovery(true);
  return useMemo(() => {
    const map = new Map<string, { metric?: DiscoveryMetrics; progressBps?: number | null }>();
    for (const page of [pages.new, pages.near_graduation]) {
      if (!page || page.section.state !== "available") continue;
      for (const row of page.section.data.rows) map.set(row.launchId, { metric: page.metrics?.[row.launchId], progressBps: row.progressBps });
    }
    return map;
  }, [pages]);
}

/**
 * The app Home: New, Graduating and Graduated side by side (a pager on phones), each
 * row's numbers live, the order as of the last read. A coin new to a column since the
 * previous read of the same window glows the column's title once and plays one sound.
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
  const glow = useArrivals(data);

  const all = useMemo(() => data ? APP_HOME_COLUMNS.flatMap((column) => data.columns[column]) : [], [data]);
  const graduated = useMemo(() => data?.columns.graduated ?? [], [data]);
  const { cues, onTradeCue, announcement } = useHomeSolid(all as unknown as readonly HomeListCoin[], data !== undefined);
  const prices = useHomePrices(graduated as unknown as Parameters<typeof useHomePrices>[0], data !== undefined, onTradeCue);
  const curves = useCurveLive();
  const figuresOf = (coin: AppHomeCoin) => liveFigures(coin, {
    price: newerHomePrice(prices, coin as unknown as Parameters<typeof newerHomePrice>[1], coin.live_inputs?.price_checkpoint ?? 0),
    ...(coin.launch_id ? curves.get(coin.launch_id) : undefined),
  });

  const [lane, setLane] = useState<AppHomeColumn>("new");
  const pager = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const ids = useId();
  const pickLane = (next: AppHomeColumn) => {
    setLane(next);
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
    if (nearest && nearest !== lane) setLane(nearest);
  };

  const quick = { amount: prefs.amount, pay: prefs.pay };
  const filtersFor = (column: AppHomeColumn) => prefs.filters[column];
  const setFilters = (column: AppHomeColumn, filters: ColumnFilters) => save({ ...prefs, filters: { ...prefs.filters, [column]: filters } });

  return <div className={styles.home} data-view={prefs.view}>
    <span className="sr-only" role="status" ref={announcement} />
    <div className={styles.toolbar}>
      <Segmented label="Window" onChange={(window: HomeWindow) => save({ ...prefs, window })} options={WINDOW_OPTIONS} size="sm" value={prefs.window} />
      <Segmented label="Layout" onChange={(view) => save({ ...prefs, view })} options={[["list", <><ListIcon />List</>], ["grid", <><GridIcon />Grid</>]] as const} size="sm" value={prefs.view} className={styles.viewPick} />
      <span className={styles.phoneOnly}>
        <QuickBuyMenu onChange={(next) => save({ ...prefs, ...next })} quick={quick} />
      </span>
    </div>
    <div className={styles.laneTabs} ref={tabs} style={{ "--pager": APP_HOME_COLUMNS.indexOf(lane) } as CSSProperties}>
      <Segmented
        label="Columns" onChange={pickLane} stretch tabs value={lane}
        options={APP_HOME_COLUMNS.map((column) => [column, <span className={styles.laneWord} data-lane={column} key={column}>{LANE_WORD[column]}</span>] as const)}
        panelId={(column) => `${ids}-${column}`} tabId={(column) => `${ids}-tab-${column}`}
      />
      <span aria-hidden="true" className={styles.underline} />
    </div>
    <div className={styles.lanes} onScroll={onPagerScroll} ref={pager}>
      {APP_HOME_COLUMNS.map((column) => {
        const rows = data ? filterColumn(data.columns[column], column, filtersFor(column), nowMs) : null;
        const hot = data ? hotKeys(data.columns[column]) : new Set<string>();
        return <section aria-labelledby={`${ids}-h-${column}`} className={styles.lane} data-lane={column} data-picked={lane === column || undefined} id={`${ids}-${column}`} key={column}>
          <header className={styles.laneHead}>
            <h2 className={styles.laneTitle} data-lane={column} id={`${ids}-h-${column}`}>
              <span className={styles.titleWord} data-glow={glow.columns.includes(column) || undefined} key={glow.columns.includes(column) ? glow.seq : 0}>{LANE_WORD[column]}</span>
            </h2>
            <ColumnFilterMenu column={column} filters={filtersFor(column)} onChange={(next) => setFilters(column, next)} />
          </header>
          <LaneBody
            error={read.isError} filtered={activeFilters(filtersFor(column)) > 0} onReset={() => setFilters(column, NO_FILTERS)} onRetry={() => void read.refetch()}
            pending={read.isPlaceholderData} rows={rows} view={prefs.view}
            render={(coin) => {
              const key = homeCoinKey(coin);
              const props = { coin, column, figures: figuresOf(coin), hot: hot.has(key), solid: cues.get(key) ?? null, nowMs, quick, trading } as const;
              return prefs.view === "grid" ? <AppHomeCard key={key} {...props} /> : <AppHomeRow key={key} {...props} />;
            }}
          />
        </section>;
      })}
    </div>
    <QuickBuyFooter onChange={(next) => save({ ...prefs, ...next })} quick={quick} />
  </div>;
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

/**
 * The columns a fresh read of the same window brought a new coin into, with a counter that
 * restarts the glow. One sound per read that brought any, never on the first read or a window switch.
 */
function useArrivals(data: AppHomeRead | undefined): Readonly<{ columns: readonly AppHomeColumn[]; seq: number }> {
  // The previous read, compared while rendering (React's "information from previous renders").
  const [seen, setSeen] = useState<{ read: AppHomeRead; keys: ColumnKeys } | null>(null);
  const [glow, setGlow] = useState<{ columns: readonly AppHomeColumn[]; seq: number }>({ columns: [], seq: 0 });
  if (data && data !== seen?.read) {
    const keys = columnKeys(data.columns);
    const fresh = arrivals(seen?.read.window === data.window ? seen.keys : null, keys);
    setSeen({ read: data, keys });
    if (fresh.length) setGlow({ columns: fresh, seq: glow.seq + 1 });
  }
  const { play } = useFeelSound();
  const chime = useEffectEvent(() => play({ kind: "notification" }));
  useEffect(() => { if (glow.seq > 0) chime(); }, [glow.seq]);
  return glow;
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

