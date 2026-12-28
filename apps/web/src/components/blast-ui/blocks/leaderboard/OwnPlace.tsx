"use client";
import clsx from "clsx";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { HomeTradersPage } from "@blast/core/modules/social/contracts/home.ts";
import { PUBLIC_STALE_MS } from "#web/lib/query/client.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton";
import { Face } from "./Face";
import type { BoardQuery, traders } from "./feed";
import styles from "./OwnPlace.module.css";
import { isDisproved, isIdle, isOwn, placeBeside, readOwnPlace, type LoadFigure, type OwnPlace } from "./own-place";
import { accountOf, compactPnl, money } from "./scores";
import { tone } from "./tone.ts";

/** Who reads the board: a signed-in account, or a guest with their way to sign in. Undefined until that is known. */
export type BoardViewer = Readonly<{ callsign: string }> | Readonly<{ signIn: ReactNode }>;
const callsignOf = (viewer: BoardViewer | undefined) => viewer && "callsign" in viewer ? viewer.callsign : undefined;

/** Marks the reader's own name on the podium and in the list. */
export function YouTag() {
  return <span className={styles.you}>You</span>;
}

/** How long a place read by its handle serves while the board refreshes around it. Its own row on screen always wins. */
const PLACE_REUSE_MS = 5 * 60_000;

/** A place as it was read. `page`: the one its row stood on. `beside`: the page on screen then. */
type Known = Readonly<{ place: OwnPlace; page?: number; beside?: HomeTradersPage }>;

/**
 * Whether the page on screen shows a place to be wrong: its row is gone from where it stood, or is missing where its
 * rank belongs. A page older than the place says nothing against it, and neither does the one it was read beside, unless
 * the place came from an older read.
 */
const isWrong = ({ place, page, beside }: Known, data: HomeTradersPage) =>
  (beside === data ? place.clockMs < data.clock_ms : place.clockMs <= data.clock_ms) && !data.traders.some((t) => isOwn(t, place.callsign)) && (page === data.page || isDisproved(place.trader.rank!, data));

/** After this a kept read is made anew. */
const READ_AGAIN_MS = PUBLIC_STALE_MS + 500;

/** The reader's place, and the way to read it again now. A place that can't be read again when due is taken down. */
function usePlace(callsign: string | undefined, data: HomeTradersPage | undefined, load: typeof traders, figure: LoadFigure) {
  /** A place shown to be wrong is dropped and read again. */
  const [known, set] = useState<Known | null>(null);
  /** The page beside which a kept read was refused: it is read again once nothing is kept. */
  const [waiting, wait] = useState<Readonly<{ callsign: string; data: HomeTradersPage }> | null>(null);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => wait(null), READ_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  const read = useRef<Readonly<{ callsign: string; at: number; known: Known | null }>>(undefined);
  /** The last read a page spoke against. While it is kept, a page that cannot tell does not bring it back. */
  const refused = useRef<OwnPlace>(undefined);
  if (known && data && !data.search && isWrong(known, data)) set(null);
  useEffect(() => {
    // A search shows a part of the board. The bar waits behind it.
    if (!callsign || !data || data.search || (waiting?.data === data && waiting.callsign === callsign)) return;
    if (read.current?.known && isWrong(read.current.known, data)) {
      refused.current = read.current.known.place;
      read.current = undefined;
    }
    const age = read.current?.callsign === callsign ? Date.now() - read.current.at : Infinity;
    const here = data.traders.some((t) => isOwn(t, callsign));
    if (age < PLACE_REUSE_MS && !here) return;
    // The row on screen is the newest word. Leaving the page before it is read through must not leave an older one in use.
    if (here) read.current = undefined;
    const ctrl = new AbortController();
    readOwnPlace(callsign, data, load, figure, ctrl.signal).then((place) => {
      if (ctrl.signal.aborted) return;
      const next = place && { place, page: here ? data.page : undefined, beside: data };
      // A kept read can still give the place this page speaks against.
      const isRefused = !here && place?.trader === refused.current?.trader && place?.clockMs === refused.current?.clockMs;
      if (next && (isRefused || isWrong(next, data))) {
        refused.current = next.place;
        wait({ callsign, data });
        return set(null);
      }
      read.current = { callsign, at: Date.now(), known: next };
      set(next);
    }, () => {
      if (!ctrl.signal.aborted) set(null);
    });
    return () => ctrl.abort();
  }, [callsign, data, load, figure, waiting]);
  const reread = (own: string, signal: AbortSignal) => readOwnPlace(own, null, load, figure, signal);
  const keep = (own: string, place: OwnPlace | null) => {
    const next = place && { place, beside: data };
    read.current = { callsign: own, at: Date.now(), known: next };
    set(next);
  };
  const place = known?.place.callsign === callsign ? known?.place : undefined;
  return { place: place ? data && !data.search ? placeBeside(place, data) : place : null, reread, keep };
}

/** How long a press on the bar waits for a moved row to be found. */
const SEEK_MS = 10_000;

/** All of a name, but for a rounded pixel. */
const WHOLE = 0.99;

/** Whether the reader's own name shows between the header and the bar. */
function useInView(node: HTMLElement | null) {
  const [seen, set] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!node) return;
    // The header and the bars under the list are set in rem, so they grow with the reader's text.
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const observer = new IntersectionObserver(([entry]) => set(entry!.intersectionRatio >= WHOLE ? node : null), {
      rootMargin: `${-4 * rem}px 0px ${-6 * rem}px 0px`,
      threshold: WHOLE,
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return node !== null && seen === node;
}

/**
 * The reader's own place on the board: its bar, the ref of its name on the page, and the way there. The way turns to the
 * page of its rank, then on while ties push the row to a later one. A row that moved meanwhile is looked up once more.
 */
export function useOwnPlace({ viewer, data, load, figure, ask }: {
  viewer: BoardViewer | undefined;
  data: HomeTradersPage | undefined;
  load: typeof traders;
  figure: LoadFigure;
  ask: (query: BoardQuery) => void;
}) {
  const callsign = callsignOf(viewer);
  const { place, reread, keep } = usePlace(callsign, data, load, figure);
  const [name, setName] = useState<HTMLElement | null>(null);
  const seen = useInView(name);
  const seeking = useRef<{ callsign: string; rank: number; again?: AbortController }>(undefined);
  /** Ends the way there, and the look for a moved row with it. */
  const stop = useCallback(() => {
    seeking.current?.again?.abort();
    seeking.current = undefined;
  }, []);
  // Another account never lands where the last one was going, and nobody who left goes anywhere.
  useEffect(() => stop, [callsign, stop]);
  const arrive = useCallback((node: HTMLElement) => {
    stop();
    node.scrollIntoView({ block: "center" });
    node.closest("li")?.querySelector("button")?.focus({ preventScroll: true });
  }, [stop]);
  const nameRef = useCallback((node: HTMLElement | null) => {
    setName(node);
    if (node && callsign && seeking.current?.callsign === callsign) arrive(node);
  }, [arrive, callsign]);
  const turnTo = (rank: number, limit: number) => ask({ search: "", page: Math.ceil(rank / limit) });
  const go = () => {
    if (name) return arrive(name);
    if (!place || !data) return;
    stop();
    seeking.current = { callsign: place.callsign, rank: place.trader.rank! };
    turnTo(place.trader.rank!, data.limit);
  };
  /** Called with each page as it comes. */
  const passed = (page: HomeTradersPage) => {
    const seek = seeking.current;
    if (!seek) return;
    // The place itself may be gone by now: this very page can show it to be wrong.
    if (page.search || seek.callsign !== callsign) return stop();
    if (page.traders.some((t) => isOwn(t, callsign))) return;
    const last = page.traders.at(-1)?.rank;
    if (last != null && last <= seek.rank && page.page * page.limit < page.total) return ask({ search: "", page: page.page + 1 });
    if (seek.again) return stop();
    const look = seek.again = new AbortController();
    const late = setTimeout(() => look.abort(), SEEK_MS);
    reread(seek.callsign, look.signal).finally(() => clearTimeout(late)).then((next) => {
      if (seeking.current !== seek) return;
      keep(seek.callsign, next);
      if (!next) return stop();
      seek.rank = next.trader.rank!;
      turnTo(seek.rank, page.limit);
    }, () => {
      if (seeking.current === seek) stop();
    });
  };
  const guest = viewer && "signIn" in viewer ? viewer.signIn : undefined;
  return { callsign, nameRef, passed, stop, bar: { place, guest, hidden: seen, go } };
}

/** Pinned over the foot of the board, so a reader always sees where they stand. It leaves while their own name shows. */
export function OwnPlaceBar({ place, guest, hidden, go }: {
  place: OwnPlace | null;
  guest: ReactNode;
  hidden: boolean;
  go: () => void;
}) {
  if (guest) {
    return (
      <section className={clsx(styles.bar, styles.ask)} aria-label="Your place" data-toast-clear="">
        <span className={styles.rank} aria-hidden="true">#?</span>
        <b className={styles.name}>Your place</b>
        {guest}
      </section>
    );
  }
  if (!place) return null;
  const { trader, goal, asOf } = place;
  const { name, callsign, avatarUrl } = accountOf(trader);
  const idle = isIdle(trader);
  const pnl = trader.portfolio.pnl_usd!;
  const who = (note: string | null) => (
    <span className={styles.who}>
      <Face name={name} callsign={callsign} avatarUrl={avatarUrl} />
      <span className={styles.words}>
        <b className={styles.name}>You</b>
        {note && <span className={styles.note}>{note}</span>}
      </span>
    </span>
  );
  return (
    <section className={clsx(styles.bar, idle && styles.ask)} aria-label="Your place" data-hidden={hidden || undefined} data-toast-clear={hidden ? undefined : ""} inert={hidden}>
      {idle ? (
        <>
          <span className={styles.rank} aria-hidden="true">–</span>
          {who("No coins")}
          <KitButtonLink href="/" variant="primary">Find a coin</KitButtonLink>
        </>
      ) : (
        <BoardAction surface="plain" className={styles.open} onClick={go}>
          <span className={styles.rank}><span className="sr-only">Rank </span>{trader.rank}</span>
          {who(asOf ? `as of ${asOf.day ? `${asOf.day}, ` : ""}${asOf.time}` : goal)}
          <strong className={clsx(styles.pnl, tone(pnl))} title={money(pnl)}>
            <span className="sr-only">All-time PnL </span>{compactPnl(pnl)}
          </strong>
          <span className="sr-only">Go to your row</span>
        </BoardAction>
      )}
    </section>
  );
}
