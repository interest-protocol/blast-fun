"use client";

import clsx from "clsx";
import { IntentLink, RouteLink as Link } from "../../../NavigationLink.tsx";
import { useEffect, useEffectEvent, useReducer, useRef, useState, type FocusEvent, type TouchEvent } from "react";

import { ago } from "@blast/core/web/format.ts";

import { tickerAmount } from "#web/lib/market-format.ts";

import type { OpeningCoin } from "../../../opening-coin.ts";
import { SkeletonBox } from "../../../Skeleton.tsx";
import type { PersonTone } from "../../../kit/AvatarBall.tsx";
import { kitSlots } from "../../../kit/board-slots.ts";
import { Delta, type Move } from "../../../kit/Delta.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import type { SellReturn as Result } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { SellReturn } from "../../../SellReturn.tsx";
import { sellReturnLabel } from "../../../sell-return.ts";
import { useReducedMotion } from "../../../use-shell-prefs.ts";
import { BuyLifetime, useFocusedBuy } from "../BuyLifetime.tsx";
import { PaidMark, usePaidCoin } from "../PaidMark.tsx";
import { hintSentence, type TickerHintView } from "../ticker-hint.ts";
import { TickerHintLine } from "../TickerHintLine.tsx";
import { useRankLoop } from "../use-rank-loop.ts";
import { StripLine } from "./StripLine.tsx";
import styles from "./PhoneTicker.module.css";

/** The latest trade or presale commitment. A new `id` rolls the pill to it. */
export type PhoneTickerBuy = Readonly<{
  /** The trade's id: the pill rolls only when it changes. */
  id: string;
  expiresAt?: number;
  /** When the trade happened: a kept trade's label reads its age. */
  atMs?: number;
  who: Readonly<{ name: string; avatar: string | null; tone?: PersonTone }>;
  verb: "bought" | "sold" | "backed";
  /** The trade's quote, in `pay` units. */
  amount: number;
  /** The quote currency, e.g. "SUI", "USDC". */
  pay: string;
  /** Over 100 SUI's worth: the pill flashes gold instead of green. */
  big: boolean;
  details?: string;
  fee?: string;
  sellReturn?: Result;
  coin: Readonly<{ symbol: string; name: string; href: string; logo: string | null; toneKey?: string; tone?: TileTone; kind?: OpeningCoin["kind"] }>;
}>;

/** One coin of Home's Top 10, as the strip names it while no trade shows. */
export type PhoneTickerLeader = Readonly<{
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

/** What the pill can hold: a trade, or a market event (`TickerHintLine`). */
type Shown = PhoneTickerBuy | TickerHintView;

function isHint(item: Shown): item is TickerHintView {
  return "kind" in item;
}

export type PhoneTickerProps = Readonly<{
  /** The newest trade, kept after its timer runs out; null before the first one. */
  buy: PhoneTickerBuy | null;
  /** A market event on its timer: it takes the pill over the trade until it runs out. */
  hint?: TickerHintView | null;
  /**
   * Whether the device's "Show trader names" switch is on. The focused pill is a pinned snapshot, so
   * a name in it has to be let go when the naming changes at all -- another tab can flip the switch,
   * and a trader can go private, while this pill holds focus. Pass the tape's whole naming state:
   * any value that stays the same object while the names do. Undefined pins until blur, which is
   * right for a buy whose name cannot change under it.
   */
  names?: unknown;

  /** Whether `buy` is still on its timer. Once it runs out the bar goes and the pill dims. */
  fresh?: boolean;
  /** The clock for that age. */
  nowMs?: number;
  /** With no trade to show, Home's Top 10 instead: the slot never reports its own emptiness. */
  leaders?: readonly PhoneTickerLeader[];
  pending?: boolean;
  /** The Top 10 did not load: reads it again. */
  onRetry?: () => void;
  /** That read is on its way, or the server asked for a pause first. */
  retrying?: boolean;
  /**
   * With no trade and no Top 10, where "Launch a coin" goes. Left out until the read has
   * answered, so a late one keeps the empty slot instead of asking for a coin that exists.
   */
  startHref?: string;
  /** A finger, the keyboard or a swipe came on the Top 10 or left it: its order must hold meanwhile. */
  onHold?: (held: boolean) => void;
}>;

type Seen = Readonly<{ id: string | null; current: Shown | null; previous: Shown | null; count: number }>;

/** A trade the feed refined in place (a later name, amount or return), so the same line updates without a roll. */
function refined(seen: Shown | null, buy: Shown | null): boolean {
  if (!seen || !buy || isHint(seen) || isHint(buy)) return false;
  return seen.who.name !== buy.who.name || seen.amount !== buy.amount ||
    seen.sellReturn !== buy.sellReturn || seen.pay !== buy.pay || seen.details !== buy.details || seen.verb !== buy.verb;
}

/** The trade or event on show, the one it replaced and how many times it changed. */
function useRoll(buy: Shown | null, names?: unknown): Seen {
  const [seen, setSeen] = useState<Seen>({ id: buy?.id ?? null, current: buy, previous: null, count: 0 });
  const id = buy?.id ?? null;
  // The outgoing line is a snapshot as much as the pinned one, and it rolls out over about 0.22 s. So
  // a name has to be let go here too: releasing a named pill because names went off made the released
  // trade the outgoing line, and it faded out still wearing the callsign and picture. There is no
  // roll for that one change -- the new line simply appears -- which is the right way round, because
  // the alternative is showing a name the trader has just asked not to see.
  const [namesFor, setNamesFor] = useState(names);
  if (namesFor !== names) {
    setNamesFor(names);
    const next = { id, current: buy, previous: null, count: seen.count };
    setSeen(next);
    return next;
  }
  if (seen.id !== id) {
    const next = { id, current: buy, previous: seen.current, count: seen.count + 1 };
    setSeen(next);
    return next;
  }
  // Another source can refine the wallet or amount while the same trade stays on screen.
  if (refined(seen.current, buy)) {
    const next = { ...seen, current: buy };
    setSeen(next);
    return next;
  }
  return seen;
}

/**
 * The phone Home ticker links to the traded coin. Each new trade slides in,
 * and buys flash green or gold. kit.css respects reduced motion. With no trade
 * to show, the same slot carries Home's Top 10, or the one thing to do on an
 * empty board (`Quiet`); it keeps the pill's height either way, so the tabs
 * never move. The Top 10 waits under a trade and goes on from where it was.
 */
export function PhoneTicker({ buy: latestTrade, hint = null, fresh: tradeFresh = true, nowMs, names, onHold, ...quiet }: PhoneTickerProps) {
  // A live event holds the pill over the trade; the trade (kept or fresh) comes back when it runs out.
  const latest: Shown | null = hint ?? latestTrade;
  const latestFresh = hint !== null || tradeFresh;
  const { current: buy, onFocus, onBlur } = useFocusedBuy(latest, names);
  // A trade landing must not pull a link out from under a finger or a keyboard: while the quiet row
  // holds focus or a press, it stays, and the trade takes the slot once the trader lets go.
  const [held, setHeld] = useState(false);
  const hold = (on: boolean) => {
    setHeld(on);
    onHold?.(on);
  };
  // A focused older trade stays on screen while a newer one arrives: the freshness belongs to `latest` only.
  const fresh = latestFresh && buy?.id === latest?.id;
  const roll = useRoll(buy, names);
  const trade = held ? null : roll.current && buy;
  return (
    <div className={styles.wrap} data-home-live-trade="">
      {trade && (
        <IntentLink
          {...pillLabels(trade, fresh, nowMs)}
          className={kitSlots.tickerHit}
          destinationCoin={{ ...trade.coin, address: trade.coin.toneKey }}
          href={trade.coin.href}
          onBlur={onBlur}
          onFocus={onFocus}
        >
          <Pill buy={trade} fresh={fresh} roll={roll} />
        </IntentLink>
      )}
      <Quiet {...quiet} covered={!!trade} held={held} onHold={hold} />
    </div>
  );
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
 * The slot with no trade in it: Home's Top 10, else the one thing to do on a board with nothing
 * on it, else the empty slot at the pill's height (the read has not answered yet). It never says
 * that nothing happened. `covered`: a trade has the slot.
 */
function Quiet({ leaders, pending, startHref, onRetry, retrying, covered, held, onHold }: Pick<PhoneTickerProps, "leaders" | "pending" | "startHref" | "onRetry" | "retrying"> & Readonly<{
  covered: boolean;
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
        <span className={styles.quietLabel}>Top 10</span>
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
        {onRetry ? <><span className={styles.quietLabel}>Top 10</span><KitButton size="sm" aria-label="Try again: Top 10" disabled={retrying} onClick={onRetry}>Try again</KitButton></>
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
function Leader({ coin, again = false, covered, onNote }: Readonly<{ coin: PhoneTickerLeader; again?: boolean; covered: boolean; onNote: (by: 1 | -1) => void }>) {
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

/** The pill: the trade's timer bar, its line rolling in, and the line it replaced rolling out. */
function Pill({ buy, fresh, roll: { current, previous, count } }: Readonly<{ buy: Shown; fresh: boolean; roll: Seen }>) {
  const live = count > 0;
  const ab = count % 2 ? "a" : "b";
  return (
    <span className={pillClass(live ? buy : null, ab, fresh)}>
      <BuyLifetime expiresAt={fresh ? buy.expiresAt : undefined} />
      {current ? <Item buy={current} roll={live ? ab : null} /> : null}
      {/* The roll out is long over once the trade is kept, so its line goes rather than sit under the dim. */}
      {fresh && live && previous ? <Item buy={previous} key={previous.id} leaving roll={ab} /> : null}
    </span>
  );
}

/** One line of the pill: a trade, or an event. */
function Item({ buy, roll, leaving = false }: Readonly<{ buy: Shown; roll: "a" | "b" | null; leaving?: boolean }>) {
  if (isHint(buy)) return <TickerHintLine hint={buy} leaving={leaving} place="phone" roll={roll} />;
  return <TradeLine buy={buy} leaving={leaving} roll={roll} />;
}

/** A rolled-in buy or event flashes green, or gold when big; a sell and the first frame stay plain. */
function pillClass(rolled: Shown | null, ab: "a" | "b", fresh: boolean): string {
  const gold = rolled && (isHint(rolled) ? rolled.gold : rolled.big);
  const flash = rolled && (isHint(rolled) || rolled.verb !== "sold") ? `tk ${gold ? "au" : "g"}-${ab}` : "tk";
  return fresh ? flash : `${flash} ${styles.kept}`;
}

/** The pill link's accessible name (what happened, how long ago for a kept trade) and its details. */
function pillLabels(buy: Shown, fresh: boolean, nowMs: number | undefined) {
  if (isHint(buy)) return { "aria-label": `${hintSentence(buy)}. Open ${buy.coin.symbol}` };
  const age = keptAge(buy, fresh, nowMs);
  const result = buy.verb === "sold" && sellReturnLabel(buy.sellReturn);
  return {
    "aria-description": [result && `Return on tokens sold ${result}`, buy.details, buy.fee].filter(Boolean).join(". ") || undefined,
    "aria-label": [tradeAction(buy), age && `${age} ago`].filter(Boolean).join(", ") + `. Open ${buy.coin.symbol}`,
  };
}

/** A kept trade's age ("3m"), or null while it is fresh or under a minute old. */
function keptAge(buy: PhoneTickerBuy | null, fresh: boolean, nowMs: number | undefined): string | null {
  if (fresh || buy?.atMs === undefined || nowMs === undefined) return null;
  const age = ago(buy.atMs, nowMs);
  return age === "now" ? null : age;
}

function tradeAction(buy: PhoneTickerBuy) {
  const amount = tickerAmount(buy.amount, buy.pay, "detail");
  if (buy.verb === "sold") return `${buy.who.name} sold ${buy.coin.name} for ${amount}`;
  return `${buy.who.name} ${buy.verb} ${amount} of ${buy.coin.name}`;
}

/** Who bought or sold which coin, and at the right end for how much, with a sale's result under it. */
function TradeLine({ buy, roll, leaving }: Readonly<{ buy: PhoneTickerBuy; roll: "a" | "b" | null; leaving: boolean }>) {
  const sell = buy.verb === "sold";
  return <StripLine
    // Keyed by the name so a wallet named mid-fill fades in rather than snapping (`PhoneTicker.module.css`).
    before={<span className={styles.lead}><span className={clsx("tk-who", styles.who)} dir="auto" key={buy.who.name}>{buy.who.name}</span><span className={styles.verb}>{buy.verb}</span></span>}
    coin={buy.coin}
    data-sale={sell || undefined}
    end={<>
      <b className={clsx("num", styles.amount)}>{tickerAmount(buy.amount, buy.pay, "compact")}</b>
      {sell ? <SellReturn value={buy.sellReturn} /> : null}
    </>}
    leaving={leaving}
    roll={roll}
  />;
}
