"use client";

import clsx from "clsx";
import { useEffect, useEffectEvent, useReducer, useRef, useState, type FocusEvent, type TouchEvent } from "react";

import { kitSlots } from "../../../kit/board-slots.ts";
import { Delta, type Move } from "../../../kit/Delta.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import { IntentLink, RouteLink as Link } from "../../../NavigationLink.tsx";
import type { OpeningCoin } from "../../../opening-coin.ts";
import { SkeletonBox } from "../../../Skeleton.tsx";
import { useReducedMotion } from "../../../use-shell-prefs.ts";
import { PaidMark, usePaidCoin } from "../PaidMark.tsx";
import { useRankLoop } from "../use-rank-loop.ts";
import styles from "./PhoneTopTen.module.css";

/** One coin of Home's Top 10, as the strip names it. */
export type TopTenLeader = Readonly<{
  key: string;
  rank: number;
  symbol: string;
  name: string;
  href: string;
  logo: string | null;
  toneKey?: string;
  tone?: TileTone;
  /** The day's move, or the shorter time the coin is recorded for. */
  change: Move | null;
  /** What Home knows of it: its page's frame draws this the moment the name is pressed. */
  opening?: OpeningCoin;
}>;

export type PhoneTopTenProps = Readonly<{
  leaders?: readonly TopTenLeader[];
  pending?: boolean;
  /** The Top 10 did not load: reads it again. */
  onRetry?: () => void;
  /** That read is on its way, or the server asked for a pause first. */
  retrying?: boolean;
  /**
   * With no Top 10, where "Launch a coin" goes. Left out until the read has
   * answered, so a late one keeps the empty slot instead of asking for a coin that exists.
   */
  startHref?: string;
  /** A finger, the keyboard or a swipe came on the Top 10 or left it: its order must hold meanwhile. */
  onHold?: (held: boolean) => void;
  /** Opens the whole list: "Top 10" is then its button. */
  onOpen?: () => void;
}>;

/** Home's Top 10 on a line of its own, under the live line. */
export function PhoneTopTen({ onHold, ...row }: PhoneTopTenProps) {
  const [held, setHeld] = useState(false);
  return <div className={styles.line} data-home-top-ten="">
    <TopTenRow {...row} held={held} onHold={(on) => {
      setHeld(on);
      onHold?.(on);
    }} />
  </div>;
}

/** How long the row stays held after the last finger or the last step of its swipe. */
const SETTLE_MS = 200;

/** Reports when a finger, the keyboard or a swipe that still glides is on the row, and when the last of them has left. */
function useRowHold(onHold: (held: boolean) => void) {
  const on = useRef(false);
  const touching = useRef(false);
  const timer = useRef<number>(undefined);
  // A row that leaves the screen lets go too: the order it held lives above it, and another tab's row shows that order.
  const leave = useEffectEvent(() => {
    window.clearTimeout(timer.current);
    if (on.current) onHold(false);
  });
  useEffect(() => leave, []);
  const report = (held: boolean) => {
    window.clearTimeout(timer.current);
    if (on.current === held) return;
    on.current = held;
    onHold(held);
  };
  // The browser takes the pointer away once a swipe scrolls the page, so a finger is over only when the touch says so.
  const settle = () => {
    window.clearTimeout(timer.current);
    if (!touching.current) timer.current = window.setTimeout(() => report(false), SETTLE_MS);
  };
  const lift = (event: TouchEvent) => {
    const row = event.currentTarget;
    touching.current = Array.from(event.touches).some(({ target }) => row.contains(target as Node));
    settle();
  };
  const glide = () => {
    report(true);
    settle();
  };
  const handlers = {
    onBlur: (event: FocusEvent<HTMLElement>) => { if (!event.currentTarget.contains(event.relatedTarget)) settle(); },
    onFocus: (event: FocusEvent<HTMLElement>) => { if (event.target.matches(":focus-visible")) report(true); },
    onPointerCancel: settle,
    onPointerDown: () => {
      report(true);
      // A mouse can leave the row and let go anywhere.
      window.addEventListener("pointerup", settle, { once: true });
    },
    onTouchCancel: lift,
    onTouchEnd: lift,
    onTouchStart: ({ target }: TouchEvent<HTMLElement>) => {
      touching.current = true;
      report(true);
      // What leaves the row under the finger, as Retry does once the Top 10 is there, still hears the finger go; the row does not.
      const lifted = new AbortController();
      const gone = () => {
        lifted.abort();
        if ((target as Node).isConnected) return;
        touching.current = false;
        settle();
      };
      target.addEventListener("touchend", gone, { signal: lifted.signal });
      target.addEventListener("touchcancel", gone, { signal: lifted.signal });
    },
  };
  return { handlers, glide };
}

/**
 * Home's Top 10, else the one thing to do on a board with nothing on it, else the empty slot at the same height
 * (the read has not answered yet). It never says that nothing happened. `covered`: a trade has the slot.
 */
export function TopTenRow({ leaders, pending, startHref, onRetry, retrying, onOpen, covered = false, held, onHold }: Omit<PhoneTopTenProps, "onHold"> & Readonly<{
  covered?: boolean;
  held: boolean;
  onHold: (held: boolean) => void;
}>) {
  // On every state of the slot: content can run out while the row is held, and without a release the
  // hold would never end and the slot would stay empty through every later trade.
  const { handlers, glide } = useRowHold(onHold);
  // An open Boosted note stands at its coin, so the strip waits for it.
  const [notes, note] = useReducer((open: number, by: 1 | -1) => open + by, 0);
  const { strip, again } = useRankLoop(useReducedMotion() || held || covered || notes > 0, false, glide);
  if (leaders && leaders.length > 0) {
    return (
      <div className={clsx("tk-hit", styles.quiet, covered && styles.covered)} inert={covered} {...handlers}>
        {onOpen
          ? <KitButton aria-label="Open the Top 10 in Trending" className={styles.open} onClick={onOpen} size="lg" variant="text">Top 10</KitButton>
          : <span className={styles.quietLabel}>Top 10</span>}
        <div className={styles.window} ref={strip} data-layout-cut>
          <ul aria-label="Top 10 trending coins" className={styles.leaders} role="list">
            {leaders.map((leader) => <Leader coin={leader} covered={covered} key={leader.rank} onNote={note} />)}
            {again && leaders.map((leader) => <Leader again coin={leader} covered={covered} key={`again:${leader.rank}`} onNote={note} />)}
          </ul>
        </div>
      </div>
    );
  }
  if (covered) return null;
  if (onRetry || startHref) {
    return (
      <div className={clsx("tk-hit", styles.quiet)} {...handlers}>
        {onRetry ? <KitButton disabled={retrying} onClick={onRetry} size="lg" variant="text">Retry Top 10</KitButton>
          : <Link className={clsx(kitSlots.press, styles.start)} href={startHref!}>Launch a coin</Link>}
      </div>
    );
  }
  return <div aria-hidden="true" className={clsx("tk-hit", styles.quiet, styles.pending)} {...handlers}>
    {pending && <>
      <SkeletonBox className={styles.mark} />
      <SkeletonBox className={styles.quote} />
      <SkeletonBox className={styles.mark} />
      <SkeletonBox className={styles.quote} />
    </>}
  </div>;
}

/**
 * One coin of the Top 10. The Boosted mark stands on the corner of its picture, beside the link and not in it.
 * The place stays and its coin changes, so a new order does not touch the strip. `again`: the same coin a second
 * time in a strip too short to go round, for the eye and the finger only. `covered`: a trade has the slot, so the
 * mark goes and takes its note with it.
 */
function Leader({ coin, again = false, covered, onNote }: Readonly<{ coin: TopTenLeader; again?: boolean; covered: boolean; onNote: (by: 1 | -1) => void }>) {
  const { key, rank, symbol, name, href, logo, tone, toneKey, change, opening } = coin;
  const paid = usePaidCoin(key);
  const move = change && [change.text, change.period].filter(Boolean).join(" ");
  return (
    <li aria-hidden={again || undefined} className={rank === 10 ? styles.tenth : undefined}>
      <IntentLink key={key} tabIndex={again ? -1 : undefined} aria-label={`#${rank} ${[symbol, move].filter(Boolean).join(", ")}. Open ${symbol}`} className={clsx(kitSlots.press, styles.leader)} destinationCoin={opening} href={href}>
        <span className={styles.rank}>#{rank}</span>
        <Tile className={styles.picture} size="xs" src={logo} symbol={symbol} tone={tone} toneKey={toneKey} />
        <b className={clsx("ticker", styles.leaderSymbol)} dir="auto">{symbol}</b>
        {change && <Delta {...change} num />}
      </IntentLink>
      {paid && !covered && <LeaderMark again={again} coin={name} onNote={onNote} />}
    </li>
  );
}

/** Its open note ends with it: by a press beside it, by a trade, or with the coin's paid time. */
function LeaderMark({ coin, again, onNote }: Readonly<{ coin: string; again: boolean; onNote: (by: 1 | -1) => void }>) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    onNote(1);
    return () => onNote(-1);
  }, [open, onNote]);
  return <PaidMark className={styles.paid} coin={coin} onOpenChange={setOpen} tabIndex={again ? -1 : undefined} />;
}
