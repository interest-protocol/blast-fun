"use client";

import clsx from "clsx";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { SkeletonRows } from "../../../kit/KitSkeleton.tsx";
import { EmptyState } from "../../../EmptyState.tsx";
import type { ColumnPart } from "../launch-columns.ts";
import styles from "./PhoneListCard.module.css";

/** One list on the screen: a tab's list, or one of Launches' lanes. */
export type PhoneListPage = Readonly<{
  key: string;
  /** The panel's name, e.g. "New" or "Following". */
  label: string;
  /** The rows (`PhoneCoinRow`) or, in the grid, the cards (`PhoneCoinCard`). */
  rows: ReactNode;
  empty?: ReactNode;
  /** Over the rows, and over a skeleton or an empty list: the filters that are on. */
  top?: ReactNode;
  /** What its rows leave out (`ColumnParts`). */
  hidden?: readonly ColumnPart[];
}>;

export type PhoneListCardProps = Readonly<{
  /** The list's name for screen readers, the shown tab's name ("Launches"). */
  heading: string;
  /** Rows straight on the page, or the two-column grid of coin cards (Launches only). */
  view: "list" | "grid";
  /**
   * One page for a plain list, or Launches' three lanes side by side: the card then swipes
   * between them like pages, and `page`/`onPage` follow the lane picked by swipe or by the lane pill.
   */
  pages: readonly PhoneListPage[];
  page?: number;
  /** A swipe came to rest on another page. */
  onPage?: (page: number) => void;
  /** The pager's live position while swiping, 0 to pages − 1, for the lane pill's thumb. */
  onSwipe?: (position: number) => void;
  /** More rows are on the way: the spinner row under the list. */
  loading?: boolean;
  /** A failed read above the list. Settled empty results belong to the active page. */
  empty?: ReactNode;
  /** No gap above the list (Trending, whose bar sits right above it). */
  flush?: boolean;
  /** Under the list's last row: Trending's `ListEnd`, or Launches' Retry. */
  more?: ReactNode;
}>;

/** Pages that the user switched to fade in; the first render does not. */
function useSwapped(page: number) {
  const [first] = useState(page);
  const [swapped, setSwapped] = useState(false);
  if (!swapped && page !== first) setSwapped(true);
  return swapped;
}

const hideText = (page: PhoneListPage | undefined) => page?.hidden?.length ? page.hidden.join(" ") : undefined;

function reducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Home's list on the phone: the rows (or the grid of cards), the "loading more" spinner under
 * them, and one empty state inside the active page. It is the only list on the screen, so it has
 * no card of its own. On Launches it holds the three lanes as swipeable pages, and in a column that has
 * room to spare the pager takes it, so a short lane swipes from the empty space under it as well.
 */
export function PhoneListCard({ heading, view, pages, page = 0, onPage, onSwipe, loading = false, empty, flush = false, more }: PhoneListCardProps) {
  const pager = useRef<HTMLDivElement>(null);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const placed = useRef(false);
  // The pager is on its way to a lane the pill picked, and no finger or wheel has taken over.
  const travelling = useRef(false);
  // The page the pager last came to rest on and reported itself: following it is no trip.
  const rested = useRef<number>(undefined);
  const swapped = useSwapped(page);
  const swipeable = pages.length > 1;
  // The page the server painted: shown by a CSS shift (`.pager[data-start]`, Launches' three lanes)
  // until the first layout effect scrolls to it, so a lane other than the first is already the
  // first frame (a scroll position is not in HTML).
  const [start] = useState(page);

  // Shows the chosen page: at once on the first render, smoothly when the lane pill picks another.
  useLayoutEffect(() => {
    const el = pager.current;
    if (!el || !el.clientWidth) return;
    // A rest noted before this pick is about the lane before it.
    clearTimeout(settle.current);
    // The shift goes first, so the scroll below is not clamped to the shifted pages' width.
    delete el.dataset.start;
    const x = page * el.clientWidth;
    const away = Math.abs(el.scrollLeft - x) >= 1;
    if (away && placed.current && !reducedMotion()) {
      travelling.current = page !== rested.current;
      el.scrollTo({ left: x, behavior: "smooth" });
    } else if (away || travelling.current) {
      // Also when it stands there already: that stops a trip to another lane before its first step.
      travelling.current = false;
      el.scrollLeft = x;
    }
    rested.current = undefined;
    placed.current = true;
  }, [page]);
  useEffect(() => () => clearTimeout(settle.current), []);

  const onScroll = () => {
    const el = pager.current;
    if (!el || !el.clientWidth) return;
    const position = Math.max(0, Math.min(pages.length - 1, el.scrollLeft / el.clientWidth));
    onSwipe?.(position);
    clearTimeout(settle.current);
    // Once the pager rests on a page, that page is chosen. On a slow phone it can also seem to rest
    // on a page it is only leaving or passing: then the picked lane stands, and the pager goes there at once.
    settle.current = setTimeout(() => {
      const near = Math.round(position);
      if (Math.abs(position - near) > 0.02) return;
      if (near === page) travelling.current = false;
      else if (travelling.current) el.scrollLeft = page * el.clientWidth;
      else {
        rested.current = near;
        onPage?.(near);
      }
    }, 120);
  };
  const takeOver = () => { travelling.current = false; };

  const skeleton = loading ? <SkeletonRows count={2} label="Loading more coins" /> : null;
  const panels = pages.map((one, index) => {
    const message = !loading && index === page ? one.empty : null;
    const grid = view === "grid" && !message;
    const panel = [swipeable || grid ? "ln-page" : "", swapped && "swap", grid && "lg-on"].filter(Boolean).join(" ");
    return (
      <div aria-label={one.label} className={panel || undefined} data-hide={hideText(one)} inert={swipeable && index !== page} key={one.key} role="tabpanel">
        {one.top}
        {message || one.rows}
        {swipeable && (index === page || !one.rows) ? <div className={styles.under}>{skeleton}{index === page ? more : null}</div> : null}
      </div>
    );
  });

  return (
    <>
      <h2 className="vh">{heading}</h2>
      <div className={clsx(view === "grid" ? "lg-list" : styles.rows, flush ? styles.flush : styles.list, swipeable && styles.fill)} data-hide={swipeable ? undefined : hideText(pages[0])}>
      {empty && !loading ? <EmptyState compact role="alert" title={empty} /> : null}
      {swipeable ? (
        <div className={clsx("ln-pg nosb", styles.pager)} data-start={start > 0 ? start : undefined} onPointerDown={takeOver} onScroll={onScroll} onWheel={takeOver} ref={pager}>
          {panels}
        </div>
      ) : panels}
      {swipeable ? null : skeleton}
      </div>
      {swipeable ? null : more}
    </>
  );
}
