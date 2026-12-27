"use client";
import clsx from "clsx";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { HomeTradersPage } from "@blast/core/modules/social/contracts/home.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton";
import { NextIcon } from "../../Icons.tsx";
import { Face } from "./Face";
import type { BoardQuery, traders } from "./feed";
import styles from "./OwnPlace.module.css";
import { hasNoTrades, readOwnPlace, type LoadFigure, type OwnPlace } from "./own-place";
import { accountOf, compactPnl, money } from "./scores";
import { tone } from "./tone.ts";

/** Who reads the board: a signed-in account, or a guest with their way to sign in. Undefined until that is known. */
export type BoardViewer = Readonly<{ callsign: string }> | Readonly<{ signIn: ReactNode }>;
const callsignOf = (viewer: BoardViewer | undefined) => viewer && "callsign" in viewer ? viewer.callsign : undefined;

/** Marks the reader's own name on the podium and in the list. */
export function YouTag() {
  return <span className={styles.you}>You</span>;
}

/** The reader's place, read again with each refresh of the board. A failed read keeps the last one. */
function usePlace(callsign: string | undefined, data: HomeTradersPage | undefined, load: typeof traders, figure: LoadFigure) {
  const [place, set] = useState<OwnPlace | null>(null);
  useEffect(() => {
    // A search shows a part of the board. The bar waits behind it.
    if (!callsign || !data || data.search) return;
    const ctrl = new AbortController();
    readOwnPlace(callsign, data, load, figure, ctrl.signal).then((next) => {
      if (!ctrl.signal.aborted) set(next);
    }, () => {});
    return () => ctrl.abort();
  }, [callsign, data, load, figure]);
  return place?.callsign === callsign ? place : null;
}

/** Whether the reader's own name shows between the header and the bar. */
function useInView(node: HTMLElement | null) {
  const [seen, set] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => set(entry!.isIntersecting ? node : null), {
      rootMargin: "-64px 0px -96px 0px",
      threshold: 1,
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return node !== null && seen === node;
}

/**
 * The reader's own place on the board: its bar, the ref of its name on the page, and the way there. The way turns to the
 * page of its rank, then on while ties push the row to a later one.
 */
export function useOwnPlace({ viewer, data, load, figure, ask }: {
  viewer: BoardViewer | undefined;
  data: HomeTradersPage | undefined;
  load: typeof traders;
  figure: LoadFigure;
  ask: (query: BoardQuery) => void;
}) {
  const callsign = callsignOf(viewer);
  const place = usePlace(callsign, data, load, figure);
  const [name, setName] = useState<HTMLElement | null>(null);
  const seen = useInView(name);
  const seeking = useRef(false);
  const arrive = useCallback((node: HTMLElement) => {
    seeking.current = false;
    node.scrollIntoView({ block: "center" });
    node.closest("li")?.querySelector("button")?.focus({ preventScroll: true });
  }, []);
  const nameRef = useCallback((node: HTMLElement | null) => {
    setName(node);
    if (node && seeking.current) arrive(node);
  }, [arrive]);
  const go = () => {
    if (name) return arrive(name);
    if (!place || !data) return;
    seeking.current = true;
    ask({ search: "", page: Math.ceil(place.trader.rank! / data.limit) });
  };
  /** Called with each page as it comes. True when it asked for the next one. */
  const passed = (page: HomeTradersPage) => {
    if (!seeking.current || !place) return;
    if (page.traders.some((t) => accountOf(t).callsign === place.callsign)) return;
    const last = page.traders.at(-1)?.rank;
    if (last != null && last <= place.trader.rank! && page.page * page.limit < page.total) ask({ search: "", page: page.page + 1 });
    else seeking.current = false;
  };
  const stop = () => { seeking.current = false; };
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
      <section className={clsx(styles.bar, styles.ask)} aria-label="Your place">
        <span className={styles.rank} aria-hidden="true">#?</span>
        <b className={styles.name}>Your place</b>
        {guest}
      </section>
    );
  }
  if (!place) return null;
  const { trader, goal } = place;
  const { name, callsign, avatarUrl } = accountOf(trader);
  const idle = hasNoTrades(trader);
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
    <section className={clsx(styles.bar, idle && styles.ask)} aria-label="Your place" data-hidden={hidden || undefined} inert={hidden}>
      {idle ? (
        <>
          <span className={styles.rank} aria-hidden="true">–</span>
          {who("No trades yet")}
          <KitButtonLink href="/" variant="primary">Find a coin</KitButtonLink>
        </>
      ) : (
        <BoardAction surface="plain" className={styles.open} onClick={go}>
          <span className={styles.rank}><span className="sr-only">Rank </span>{trader.rank}</span>
          {who(goal)}
          <strong className={clsx(styles.pnl, tone(pnl))} title={money(pnl)}>{compactPnl(pnl)}</strong>
          <span className={styles.go} aria-hidden="true"><NextIcon /></span>
        </BoardAction>
      )}
    </section>
  );
}
