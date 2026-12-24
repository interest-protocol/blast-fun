"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";

import { prefersReducedMotion } from "#web/components/ui-libraries/browser-prefs.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { EASE_IN_OUT, EASE_OUT } from "../../../motion-tokens.ts";
import { SkeletonBox, SkeletonRegion } from "../../../Skeleton.tsx";
import { usePhoneLayout } from "../../../use-shell-prefs.ts";
import { boardPlaces, boardSeats, type BoardPlace, type BoardRoom } from "./board-layout.ts";
import type { BoardFilter, BoardRankCoin } from "./board-seats.ts";
import styles from "./BoardSquares.module.css";
import { useBoardArrangement } from "./use-board-arrangement.ts";

/** A hand that moved or let go keeps every square where it is this long. */
const REST_MS = 2_000;
/** A press is held no longer than this. */
const HOLD_MS = 12_000;

export type BoardSquaresProps = Readonly<{
  filter: BoardFilter;
  /** Every coin the filter picks from, in Home's own order. Null until they are known. */
  coins: readonly BoardRankCoin[] | null;
  nowMs: number;
  /** Coins that keep their square whatever happens, such as one with a trade on its way. */
  keep?: ReadonlySet<string>;
  /** What the list is called, for a screen reader. */
  label: string;
  /** Shown while the filter has no coin. */
  empty: ReactNode;
  /** One coin's square, in its size. Null once the coin left the lists. */
  square: (key: string, w: number, h: number) => ReactNode;
}>;

/** The room one board has for its squares, the size of `stop`, and how far below it the next one starts. Null until it is measured, which is before the first paint. */
function useRoom(stop: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState<Readonly<{ w: number; h: number; next: number }> | null>(null);
  useLayoutEffect(() => {
    const element = stop.current;
    if (!element) return;
    const measure = () => {
      const { offsetWidth: w, offsetHeight: h } = element;
      // Two paddings lie between two boards, as `.stop + .stop` has it.
      const next = Number.parseFloat(getComputedStyle(element).height) + 2 * Number.parseFloat(getComputedStyle(element.parentElement!).paddingTop);
      if (w > 0 && h > 0) setSize((before) => before?.w === w && before.h === h && before.next === next ? before : { w, h, next });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [stop]);
  return size;
}

const LIFT_AFTER_MS = 1_600;
const LIFT_EVERY_MS = 5_000;
const MOST_LIFTS = 3;
/** For as long as the page is open. */
const taught = { lifts: 0, swiped: false };

/** There is more below: the squares lift a little and come back, a few times, until the first swipe. */
function useLift(list: RefObject<HTMLElement | null>, more: boolean, busyUntil: RefObject<number>) {
  const next = useRef(0);
  const lift = useEffectEvent(() => {
    const now = performance.now();
    if (!more || taught.swiped || taught.lifts >= MOST_LIFTS || now < next.current || now < busyUntil.current - REST_MS + LIFT_AFTER_MS || prefersReducedMotion()) return;
    taught.lifts += 1;
    next.current = now + LIFT_EVERY_MS * (taught.lifts + 1);
    list.current?.animate([
      { translate: "0", easing: EASE_OUT }, { translate: "0 -3.5rem", offset: .34 },
      { translate: "0 -3.5rem", offset: .5, easing: EASE_IN_OUT }, { translate: "0" },
    ], 1_150);
  });
  useEffect(() => {
    next.current = performance.now() + LIFT_AFTER_MS;
    const timer = window.setInterval(lift, 500);
    return () => window.clearInterval(timer);
  }, []);
}

const seatStyle = ({ x, y, w, h }: BoardPlace, top: number): CSSProperties => ({ transform: `translate(${x}px, ${top + y}px)`, inlineSize: w, blockSize: h });

/** The board before its coins are known: gray squares where the coins will stand, the biggest first. */
function PendingSquares({ room, label }: Readonly<{ room: BoardRoom; label: string }>) {
  const hydrated = useHydrated();
  const places = boardPlaces(Array.from({ length: boardSeats(room) }, (_, at) => ({ weight: 1 / (at + 2), was: null })), room);
  return (
    <SkeletonRegion className={styles.squares} label={label}>
      {places.map((place) => <span className={styles.seat} key={`${place.x},${place.y}`} style={hydrated ? seatStyle(place, 0) : undefined}><SkeletonBox className={styles.pending} /></span>)}
    </SkeletonRegion>
  );
}

/** The board itself: every square in its place. On a phone the next coins are one swipe up, a whole board at a time. */
export function BoardSquares({ filter, coins, nowMs, keep, label, empty, square }: BoardSquaresProps) {
  const hydrated = useHydrated();
  const phone = usePhoneLayout();
  const scroller = useRef<HTMLDivElement>(null);
  const stop = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const size = useRoom(stop);
  const busyUntil = useRef(0);
  const room = size && { ...size, phone };
  const arranged = useBoardArrangement(room && coins && { coins, filter, nowMs, keep, room }, busyUntil);
  const [shown, setShown] = useState(0);
  const boards = arranged?.groups ?? [];
  useLift(list, boards.length > 1 && shown === 0, busyUntil);
  // Another filter starts at its best coins. In braces, because the newest Chrome returns a promise here and React would take it for a cleanup.
  useLayoutEffect(() => { scroller.current?.scrollTo({ top: 0, behavior: "instant" }); }, [filter]);

  const busy = (ms: number) => { busyUntil.current = performance.now() + ms; };
  const scrolled = () => {
    busy(REST_MS);
    const at = size ? Math.round(scroller.current!.scrollTop / size.next) : 0;
    if (at > 0) taught.swiped = true;
    setShown(at);
  };
  return (
    <div className={styles.area} onPointerCancel={() => busy(REST_MS)} onPointerDown={() => busy(HOLD_MS)} onPointerMove={(event) => { if (event.buttons === 0) busy(REST_MS); }} onPointerUp={() => busy(REST_MS)}>
      <div className={styles.scroller} data-more={boards.length > 1 || undefined} onScroll={scrolled} ref={scroller}>
        <span aria-hidden="true" className={styles.stop} ref={stop} />
        {Array.from({ length: Math.max(0, boards.length - 1) }, (_, board) => <span aria-hidden="true" className={styles.stop} key={board} />)}
        {/* Safari drops the role of a list without bullets. */}
        <ul aria-label={label} className={styles.squares} ref={list} role="list">
          {size && arranged?.seated.map((key) => {
            const board = boards.findIndex((places) => places.has(key));
            const place = boards[board]!.get(key)!;
            return <li className={styles.seat} key={key} style={hydrated ? seatStyle(place, board * size.next) : undefined}>{square(key, place.w, place.h)}</li>;
          })}
        </ul>
      </div>
      {room && !coins && <PendingSquares label={`Loading ${label.toLowerCase()}`} room={room} />}
      {coins && arranged?.seated.length === 0 && <div className={styles.empty}>{empty}</div>}
      {boards.length > 1 && <span aria-hidden="true" className={styles.dots}>
        {Array.from({ length: boards.length }, (_, board) => <i data-on={board === shown || undefined} key={board} />)}
      </span>}
    </div>
  );
}
