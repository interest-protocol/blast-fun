"use client";

import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";

import { APP_HOME_COLUMNS, type AppHome as AppHomeRead, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { SkeletonBox, SkeletonRows } from "#web/components/blast-ui/Skeleton.tsx";
import { ShowMore } from "#web/components/blast-ui/blocks/list/ShowMore.tsx";
import { useNow } from "#web/components/presale-pages/presales-client.ts";

import { homeCoinKey } from "../coin-home/home-model";
import { useRankMotion } from "../coin-home/use-rank-motion";
import { heldLane, statKey } from "./app-home-live";
import { activeFilters, filterColumn, hotKeys, LANE_WORD, NO_FILTERS, type AppHomePrefs, type ColumnFilters } from "./app-home-model";
import { useHomeBoard, useLaneHold, useOnPhone, useVisibleArrivals } from "./use-home-board";
import { AppHomeCard, AppHomeRow } from "./AppHomeRow";
import { LaneFilter } from "./LaneFilter";
import styles from "./AppHome.module.css";

/** Rows a lane shows at first, and how many more each "Show more" adds (the board's first screen). */
const LANE_ROWS = 9;
/** An empty lane's one line: where its coins come from (no box, no zero). */
const EMPTY_WORD: Readonly<Record<AppHomeColumn, string>> = {
  new: "New launches land here live",
  graduating: "Coins past 40% land here live",
  graduated: "Graduations land here live",
};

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

/** A mouse that stops moving over a lane lets it go after this long (ours). */
const IDLE_RELEASE_MS = 3_000;

/**
 * The app Home: New, Graduating and Graduated side by side (a pager on phones). Each lane, its order
 * and its coins' numbers come live from the relay's shared lane feed (or, on a relay without it, the
 * rows in view stream on their pools); new launches join New, a curve past 40 % joins
 * Graduating and a migration joins Graduated as they happen. Only such an arrival into a coin a
 * reader can see (after filters) glows its row and its column's title and plays one sound.
 */
export function AppHome({ initial, initialAt, prefs, onPrefs: save, nowMs: serverNowMs, trading }: AppHomeProps) {
  const nowMs = useNow(serverNowMs, 30_000);
  const lane = prefs.lane;

  // A phone follows the lane it shows; a wider screen shows and follows all three.
  const onPhone = useOnPhone();
  const followed = useMemo(() => onPhone === null ? [] : onPhone ? [lane] : APP_HOME_COLUMNS, [onPhone, lane]);
  const { read, board, live, cues, announcement, figuresOf, streamWord, observe } = useHomeBoard({ initial, initialAt, followed });
  const lanes = useMemo(() => Object.fromEntries(APP_HOME_COLUMNS.map((column) => [column,
    board ? filterColumn(board[column], column, prefs.filters[column], nowMs, figuresOf) : null])) as Record<AppHomeColumn, readonly AppHomeCoin[] | null>,
  [board, prefs.filters, nowMs, figuresOf]);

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

  // Nine rows a lane, nine more per press; one button serves every lane shown (the picked one alone on a phone or in the grid).
  const [limit, setLimit] = useState(LANE_ROWS);
  const more = (onPhone || prefs.view === "grid" ? [lane] : APP_HOME_COLUMNS).some((column) => (shown.lanes[column]?.length ?? 0) > limit);

  const pager = useRef<HTMLDivElement>(null);
  const ids = useId();
  const pickLane = (next: AppHomeColumn) => {
    if (next !== prefs.lane || !prefs.laneChosen) save({ ...prefs, lane: next, laneChosen: true });
    const node = pager.current;
    if (node && node.scrollWidth > node.clientWidth) node.scrollTo({ left: APP_HOME_COLUMNS.indexOf(next) * node.clientWidth, behavior: "smooth" });
  };
  // The nearest page picks the lane, so the menu's thumb follows the finger.
  const onPagerScroll = () => {
    const node = pager.current;
    if (!node || node.scrollWidth <= node.clientWidth) return;
    const nearest = APP_HOME_COLUMNS[Math.round(node.scrollLeft / node.clientWidth)];
    if (nearest && nearest !== lane) save({ ...prefs, lane: nearest, laneChosen: true });
  };
  // A phone opens on the saved lane, and stays on it when the layout changes (the pager's pages are rebuilt).
  const restoreLane = useEffectEvent(() => {
    const node = pager.current;
    if (node && node.scrollWidth > node.clientWidth) node.scrollTo({ left: APP_HOME_COLUMNS.indexOf(lane) * node.clientWidth });
  });
  useEffect(() => restoreLane(), [prefs.view]);

  const quick = { amount: prefs.amount, pay: prefs.pay, slippageBps: prefs.slippageBps };
  const filtersFor = (column: AppHomeColumn) => prefs.filters[column];
  const setFilters = (column: AppHomeColumn, filters: ColumnFilters) => save({ ...prefs, filters: { ...prefs.filters, [column]: filters } });

  return <div className={styles.home} data-view={prefs.view}>
    <span className="sr-only" role="status" ref={announcement} />
    {/* The lane menu: floats above the phone's tab bar; heads the grid (one lane at a time) on a wider screen. */}
    <div className={styles.laneMenu}>
      <Segmented
        label="Launch stage" onChange={pickLane} stretch tabs value={lane} variant="float"
        options={APP_HOME_COLUMNS.map((column) => [column, <span className={styles.laneWord} data-glow={glow.lanes.has(column) || undefined} data-lane={column} key={`${column}:${glow.lanes.has(column) ? glow.seq : 0}`}>
          <span aria-hidden="true" className={styles.laneDot} />{LANE_WORD[column]}
        </span>] as const)}
        panelId={(column) => `${ids}-${column}`} tabId={(column) => `${ids}-tab-${column}`}
      />
    </div>
    <div className={styles.board}>
      {/* Clear of every row: over the board's top edge (fixed over the pager on phones). */}
      <span className={styles.streamSlot} role="status">{streamWord ? <span className={styles.stream} data-down={streamWord !== "Live" || undefined}>{streamWord}</span> : null}</span>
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
              <LaneFilter column={column} filters={filtersFor(column)} onChange={(next) => setFilters(column, next)} size="sm" />
            </header>
            <LaneBody
              error={read.isError} filtered={activeFilters(filtersFor(column)) > 0} onReset={() => setFilters(column, NO_FILTERS)} onRetry={() => void read.refetch()}
              column={column} limit={limit}
              pending={read.isPlaceholderData} rows={rows} view={prefs.view}
              render={(coin) => {
                const key = homeCoinKey(coin);
                const props = {
                  coin, column, figures: figuresOf(coin), hot: hot.has(key), solid: cues.get(key) ?? null, nowMs, quick, trading,
                  glow: glow.rows.has(statKey(coin.coin_type)) ? glow.seq : null,
                  trail: live.trails.get(statKey(coin.coin_type)), observe,
                } as const;
                return prefs.view === "grid" ? <AppHomeCard key={key} {...props} /> : <AppHomeRow key={key} {...props} />;
              }}
            />
          </section>;
        })}
      </div>
      {more ? <ShowMore onClick={() => setLimit((rows) => rows + LANE_ROWS)} /> : null}
    </div>
  </div>;
}

/** A mouse or pen: a finger holds by touch events instead. */
const mouse = (event: PointerEvent) => event.pointerType !== "touch";

type LaneBodyProps = Readonly<{
  column: AppHomeColumn;
  rows: readonly AppHomeCoin[] | null;
  /** How many rows show. */
  limit: number;
  view: AppHomePrefs["view"];
  error: boolean;
  filtered: boolean;
  pending: boolean;
  onRetry: () => void;
  onReset: () => void;
  render: (coin: AppHomeCoin) => ReactNode;
}>;

/** A lane's body: loading (rows the size of the real ones), failed, one quiet line when empty (Reset when filters hide everything), or its coins. */
function LaneBody({ column, rows, limit, view, error, filtered, pending, onRetry, onReset, render }: LaneBodyProps) {
  const visible = useMemo(() => rows?.slice(0, limit) ?? null, [rows, limit]);
  // A reorder slides (list only: the motion is vertical); a new view or lane starts still.
  const motion = useRankMotion(visible?.map(homeCoinKey).join(",") ?? "", { group: `${column}:${view}` });
  if (visible === null) return error ? <EmptyState action={<Button onClick={onRetry} size="sm">Retry</Button>} listEmpty role="alert" title="Home did not load" /> : <LaneSkeleton />;
  if (visible.length === 0) return <p className={styles.empty} role="status">
    {filtered ? <>No match<Button onClick={onReset} size="xs" variant="ghost">Reset</Button></> : EMPTY_WORD[column]}
  </p>;
  return <ol aria-busy={pending || undefined} className={view === "grid" ? styles.grid : styles.list} ref={view === "list" ? motion : undefined}>{visible.map(render)}</ol>;
}

function LaneSkeleton() {
  return <SkeletonRows count={LANE_ROWS} label="Loading coins" rowClassName={styles.skeletonRow}>
    <SkeletonBox className={styles.skeletonMark} /><span className={styles.skeletonLines}><SkeletonBox className={styles.skeletonLine} /><SkeletonBox className={styles.skeletonLine} /></span>
  </SkeletonRows>;
}
