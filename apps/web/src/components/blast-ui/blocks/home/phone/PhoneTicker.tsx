"use client";

import clsx from "clsx";
import { IntentLink, RouteLink as Link } from "../../../NavigationLink.tsx";
import { useState, type FocusEvent } from "react";

import { ago } from "@blast/core/web/format.ts";

import { COMPACT_TICKER_MIN, tickerAmount } from "#web/lib/market-format.ts";

import { InfoIcon } from "../../../Icons.tsx";
import { AvatarBall, type AvatarTone } from "../../../kit/AvatarBall.tsx";
import { kitSlots } from "../../../kit/board-slots.ts";
import { IconButton } from "../../../kit/IconButton.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import type { SellReturn as Result } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { SellReturn } from "../../../SellReturn.tsx";
import { sellReturnLabel } from "../../../sell-return.ts";
import { BuyLifetime, useFocusedBuy } from "../BuyLifetime.tsx";
import styles from "./PhoneTicker.module.css";

/** The latest trade or presale commitment. A new `id` rolls the pill to it. */
export type PhoneTickerBuy = Readonly<{
  /** The trade's id: the pill rolls only when it changes. */
  id: string;
  expiresAt?: number;
  /** When the trade happened: a kept trade's label reads its age. */
  atMs?: number;
  who: Readonly<{ name: string; avatar: string | null; tone?: AvatarTone }>;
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
  coin: Readonly<{ symbol: string; name: string; href: string; logo: string | null; toneKey?: string; tone?: TileTone }>;
}>;

/** A coin the slot names while no trade has landed: the board's order, its own move. */
export type PhoneTickerMover = Readonly<{
  key: string;
  symbol: string;
  href: string;
  logo: string | null;
  tone?: TileTone;
  change: Readonly<{ text: string; dir: "up" | "down" | "flat" }> | null;
}>;

export type PhoneTickerProps = Readonly<{
  /** The newest trade, kept after its timer runs out; null before the first one. */
  buy: PhoneTickerBuy | null;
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
  /**
   * With no trade to show, the coins moving now instead. The slot never reports its own
   * emptiness: a board with trades shows them, a quiet board shows what is moving.
   */
  movers?: readonly PhoneTickerMover[];
  /**
   * With no trade and no mover, where "Launch a coin" goes. Left out until the board has
   * answered, so a late read keeps the empty slot instead of asking for a coin that exists.
   */
  startHref?: string;
  /** The window those moves are measured over, named on the row ("24h") so no figure reads as "now". */
  moversWindow?: string;
}>;

type Seen = Readonly<{ id: string | null; current: PhoneTickerBuy | null; previous: PhoneTickerBuy | null; count: number }>;

/** The trade on show, the one it replaced and how many times it changed. */
function useRoll(buy: PhoneTickerBuy | null, names?: unknown): Seen {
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
  if (seen.current?.who.name !== buy?.who.name || seen.current?.amount !== buy?.amount ||
      seen.current?.sellReturn !== buy?.sellReturn || seen.current?.pay !== buy?.pay || seen.current?.details !== buy?.details || seen.current?.verb !== buy?.verb) {
    const next = { ...seen, current: buy };
    setSeen(next);
    return next;
  }
  return seen;
}

/**
 * The phone Home ticker links to the traded coin. Each new trade slides in,
 * and buys flash green or gold. kit.css respects reduced motion. With no trade
 * to show, the same slot carries the coins moving now, or the one thing to do on
 * an empty board (`Quiet`); it keeps the pill's height either way, so the tabs
 * never move.
 */
export function PhoneTicker({ buy: latest, fresh: latestFresh = true, nowMs, movers, startHref, moversWindow = "24h", names }: PhoneTickerProps) {
  const { current: buy, onFocus, onBlur } = useFocusedBuy(latest, names);
  // A trade landing must not pull a link out from under a finger or a keyboard: while the quiet row
  // holds focus or a press, it stays, and the trade takes the slot once the trader lets go.
  const [held, setHeld] = useState(false);
  // A focused older trade stays on screen while a newer one arrives: the freshness belongs to `latest` only.
  const fresh = latestFresh && buy?.id === latest?.id;
  const roll = useRoll(buy, names);
  const age = keptAge(buy, fresh, nowMs);
  const action = buy ? tradeAction(buy) : null;
  const result = buy?.verb === "sold" && sellReturnLabel(buy.sellReturn);
  const trade = buy && action && (buy.details || buy.amount >= COMPACT_TICKER_MIN)
    ? { action, details: buy.details, fee: buy.fee } : null;
  return (
    <div className={clsx(styles.wrap, styles.live)} data-home-live-trade="">
      {buy && roll.current && !held ? (
        <IntentLink
          aria-description={[result && `Return on tokens sold ${result}`, buy.details, buy.fee].filter(Boolean).join(". ") || undefined}
          aria-label={[action, age && `${age} ago`].filter(Boolean).join(", ") + `. Open ${buy.coin.symbol}`}
          className={kitSlots.tickerHit}
          href={buy.coin.href}
          onBlur={onBlur}
          onFocus={onFocus}
        >
          <Pill buy={buy} fresh={fresh} roll={roll} />
        </IntentLink>
      ) : <Quiet movers={movers} onHold={setHeld} startHref={startHref} window={moversWindow} />}
      <TradeDetails trade={trade} />
    </div>
  );
}

/**
 * The slot with no trade in it: the coins moving now, else the one thing to do on a board
 * with nothing on it, else the empty slot at the pill's height (the board has not answered
 * yet). It never says that nothing happened.
 */
function Quiet({ movers, startHref, window: period, onHold }: Readonly<{
  movers: readonly PhoneTickerMover[] | undefined;
  startHref: string | undefined;
  window: string;
  onHold: (held: boolean) => void;
}>) {
  // The row is held while a link inside it has keyboard focus or a finger on it (`held` above).
  const hold = {
    onBlur: (event: FocusEvent<HTMLDivElement>) => { if (!event.currentTarget.contains(event.relatedTarget)) onHold(false); },
    onFocus: (event: FocusEvent<HTMLDivElement>) => { if (event.target instanceof HTMLElement && event.target.matches(":focus-visible")) onHold(true); },
    onPointerCancel: () => onHold(false),
    onPointerDown: () => onHold(true),
    onPointerUp: () => onHold(false),
  };
  if (movers && movers.length > 0) {
    const name = `Coins moving, last ${period}`;
    return (
      <div className={clsx("tk-hit", styles.quiet)} {...hold}>
        <span className={styles.quietLabel}>{period}</span>
        <ul aria-label={name} className={styles.movers} role="list">
          {movers.map((mover) => (
            <li key={mover.key}>
              <IntentLink aria-label={`${mover.symbol}${mover.change ? `, ${mover.change.text}` : ""}. Open ${mover.symbol}`} className={clsx(kitSlots.press, styles.mover)} href={mover.href}>
                <Tile size="xs" src={mover.logo} symbol={mover.symbol} tone={mover.tone} toneKey={mover.key} />
                <b className={clsx("ticker", styles.moverSymbol)} dir="auto">{mover.symbol}</b>
                {mover.change ? <span className={clsx("num", styles.move)} data-dir={mover.change.dir}>{mover.change.text}</span> : null}
              </IntentLink>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (startHref) {
    return (
      <div className={clsx("tk-hit", styles.quiet)} {...hold}>
        <Link className={clsx(kitSlots.press, styles.start)} href={startHref}>Launch a coin</Link>
      </div>
    );
  }
  // The same release handlers on the empty slot: content can run out while the row is held (the
  // movers went stale under a finger), and without them the hold would never end and the slot would
  // stay empty through every later trade.
  return <div aria-hidden="true" className="tk-hit" {...hold} />;
}

/** The pill: the trade's timer bar, its line rolling in, and the line it replaced rolling out. */
function Pill({ buy, fresh, roll: { current, previous, count } }: Readonly<{ buy: PhoneTickerBuy; fresh: boolean; roll: Seen }>) {
  const live = count > 0;
  const ab = count % 2 ? "a" : "b";
  return (
    <span className={pillClass(live ? buy : null, ab, fresh)}>
      <BuyLifetime expiresAt={fresh ? buy.expiresAt : undefined} />
      {current ? <Line buy={current} className={live ? `tk-in tk-${ab}` : "tk-in"} /> : null}
      {/* The roll out is long over once the trade is kept, so its line goes rather than sit under the dim. */}
      {fresh && live && previous ? <Line buy={previous} className={clsx("tk-in tk-out", ab === "a" ? "tk-a" : "tk-b")} key={previous.id} /> : null}
    </span>
  );
}

/** A rolled-in buy flashes green, or gold when big; a sell and the first frame stay plain. */
function pillClass(rolled: PhoneTickerBuy | null, ab: "a" | "b", fresh: boolean): string {
  const flash = rolled && rolled.verb !== "sold" ? `tk ${rolled.big ? "au" : "g"}-${ab}` : "tk";
  return fresh ? flash : `${flash} ${styles.kept}`;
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

type TickerDetails = Readonly<{ action: string; details?: string; fee?: string }>;

function TradeDetails({ trade }: Readonly<{ trade: TickerDetails | null }>) {
  const [selected, setSelected] = useState<TickerDetails | null>(null);
  if (!trade && !selected) return null;
  return <KitPopover
    onOpenChange={(open) => { if (open) setSelected(trade); }}
    onOpenChangeComplete={(open) => { if (!open) setSelected(null); }}
  >
    <KitPopoverTrigger render={<IconButton className={styles.info} aria-label="Trade details" size="lg"><InfoIcon /></IconButton>} />
    <KitPopoverPopup className={styles.detail} aria-label="Trade details">
      <strong>{selected?.action}</strong>
      {selected?.details ? <span>{selected.details}</span> : null}
      {selected?.fee ? <span>{selected.fee}</span> : null}
    </KitPopoverPopup>
  </KitPopover>;
}

function Line({ buy, className }: Readonly<{ buy: PhoneTickerBuy; className: string }>) {
  const sell = buy.verb === "sold";
  const token = <>
    <Tile size="xs" src={buy.coin.logo} symbol={buy.coin.symbol} tone={buy.coin.tone} toneKey={buy.coin.toneKey} />
    <b className={clsx("ticker", styles.symbol)} dir="auto">{buy.coin.symbol}</b>
  </>;
  return (
    <span aria-hidden="true" className={className} data-long-symbol={buy.coin.symbol.length > 16 || undefined} data-return={sell && buy.sellReturn ? "" : undefined}>
      {/* With no picture or tone the ball would only repeat a letter ("0", "A"), so it goes. */}
      {buy.who.avatar || buy.who.tone ? <AvatarBall name={buy.who.name} size="xs" src={buy.who.avatar} tone={buy.who.tone} /> : null}
      {/* Keyed by the name so a wallet named mid-fill fades in rather than snapping (`PhoneTicker.module.css`). */}
      <span className={clsx("tk-who", styles.who)} dir="auto" key={buy.who.name}>{buy.who.name}</span>
      <span>{buy.verb}</span>
      {sell ? <>{token}<span>for</span></> : null}
      <b className={sell ? `num ${styles.sellAmount}` : "num tk-amt"}>{sell ? "" : "+"}{tickerAmount(buy.amount, buy.pay, "compact")}</b>
      {sell ? <SellReturn value={buy.sellReturn} /> : token}
    </span>
  );
}
