"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { SpinnerRow } from "../../../kit/Spinner.tsx";
import { HomeGridEmpty } from "../BlastGirlDance.tsx";
import styles from "./PhoneListCard.module.css";

/** One list in the card: a tab's list, or one of Launches' lanes. */
export type PhoneListPage = Readonly<{
  key: string;
  /** The panel's name, e.g. "New" or "Following". */
  label: string;
  /** The rows (`PhoneCoinRow`) or, in the grid, the cards (`PhoneCoinCard`). */
  rows: ReactNode;
}>;

export type PhoneListCardProps = Readonly<{
  /** The list's name for screen readers, the shown tab's name ("Launches"). */
  heading: string;
  /** A rounded card of rows, or the two-column grid of coin cards (Launches only). */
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
  /** Shown above the list when the shown page has no rows, e.g. "Widen the filters". */
  empty?: string | null;
  /** The empty message comes from a successful read and can show the mascot in the grid. */
  showEmptyDance?: boolean;
  /** No gap above the card (Trending, whose bar sits right above it). */
  flush?: boolean;
  /** Under the card: Trending's `MoreButton` while the read holds more rows. */
  more?: ReactNode;
}>;

/** Pages that the user switched to fade in; the first render does not. */
function useSwapped(page: number) {
  const [first] = useState(page);
  const [swapped, setSwapped] = useState(false);
  if (!swapped && page !== first) setSwapped(true);
  return swapped;
}

function reducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Home's list on the phone: the rounded card holding the rows (or the grid of cards), the
 * "loading more" spinner under them, and a line of text when a list is empty. On Launches it
 * holds the three lanes as swipeable pages.
 */
export function PhoneListCard({ heading, view, pages, page = 0, onPage, onSwipe, loading = false, empty, showEmptyDance = false, flush = false, more }: PhoneListCardProps) {
  const pager = useRef<HTMLDivElement>(null);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const placed = useRef(false);
  const swapped = useSwapped(page);
  const panel = ["ln-page", swapped && "swap", view === "grid" && "lg-on"].filter(Boolean).join(" ");
  // A lone page has no pager; as a grid it still lays its cards out in two columns.
  const single = [swapped && "swap", view === "grid" && "ln-page lg-on"].filter(Boolean).join(" ");

  // Shows the chosen page: at once on the first render, smoothly when the lane pill picks another.
  useLayoutEffect(() => {
    const el = pager.current;
    if (!el || !el.clientWidth) return;
    const x = page * el.clientWidth;
    if (Math.abs(el.scrollLeft - x) < 1) return;
    if (!placed.current || reducedMotion()) el.scrollLeft = x;
    else el.scrollTo({ left: x, behavior: "smooth" });
    placed.current = true;
  }, [page]);
  useEffect(() => () => clearTimeout(settle.current), []);

  const onScroll = () => {
    const el = pager.current;
    if (!el || !el.clientWidth) return;
    const position = Math.max(0, Math.min(pages.length - 1, el.scrollLeft / el.clientWidth));
    onSwipe?.(position);
    clearTimeout(settle.current);
    // Once the pager rests on a page, that page is chosen.
    settle.current = setTimeout(() => {
      const near = Math.round(position);
      if (Math.abs(position - near) <= 0.02 && near !== page) onPage?.(near);
    }, 120);
  };

  return (
    <>
      <h2 className="vh">{heading}</h2>
      <div className={`${view === "grid" ? "lg-list" : "k-card m list"} ${flush ? styles.flush : styles.list}`}>
      {empty ? (
        view === "grid" && !loading && showEmptyDance
          ? <HomeGridEmpty title={empty} />
          : <p className={`k-row-sub ${styles.empty}`}>{empty}</p>
      ) : null}
      {pages.length > 1 ? (
        <div className="ln-pg nosb" onScroll={onScroll} ref={pager}>
          {pages.map((one) => (
            <div aria-label={one.label} className={panel} key={one.key} role="tabpanel">
              {one.rows}
            </div>
          ))}
        </div>
      ) : (
        pages.map((one) => (
          <div aria-label={one.label} className={single || undefined} key={one.key} role="tabpanel">
            {one.rows}
          </div>
        ))
      )}
      {loading ? <SpinnerRow label="Loading more" /> : null}
      </div>
      {more}
    </>
  );
}
