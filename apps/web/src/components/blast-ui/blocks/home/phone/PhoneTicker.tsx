"use client";

import clsx from "clsx";
import { IntentLink } from "../../../NavigationLink.tsx";
import { useState } from "react";

import { ago } from "@blast/core/web/format.ts";


import type { OpeningCoin } from "../../../opening-coin.ts";
import type { AvatarTone } from "../../../kit/AvatarBall.tsx";
import { kitSlots } from "../../../kit/board-slots.ts";
import type { TileTone } from "../../../kit/Tile.tsx";
import type { SellReturn as Result } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { SellReturn } from "../../../SellReturn.tsx";
import { sellReturnLabel } from "../../../sell-return.ts";
import { BuyLifetime, useFocusedBuy } from "../BuyLifetime.tsx";
import { hintSentence, type TickerHintView } from "../ticker-hint.ts";
import { TickerHintLine } from "../TickerHintLine.tsx";
import { type PhoneTopTenProps, TopTenRow } from "./PhoneTopTen.tsx";
import { StripLine } from "./StripLine.tsx";
import { tradeAmount } from "./trade-amount.ts";
import styles from "./PhoneTicker.module.css";

/** The latest trade or presale commitment. A new `id` rolls the pill to it. */
export type PhoneTickerBuy = Readonly<{
  /** The trade's id: the pill rolls only when it changes. */
  id: string;
  /** The trade's id in the server's list of trades, which knows the amount it settled at. */
  trade?: string;
  expiresAt?: number;
  /** When the trade happened: a kept trade's label reads its age. */
  atMs?: number;
  who: Readonly<{ name: string; avatar: string | null; tone?: AvatarTone }>;
  verb: "bought" | "sold" | "backed";
  /** The trade's quote, in `pay` units. Left out of an older trade, which has only its `worth`. */
  amount?: number;
  /** The quote currency, e.g. "SUI", "USDC". */
  pay?: string;
  /** What it was worth in dollars, as shown ("$42"). The line shows it in place of the quote. */
  worth?: string;
  /** Over 100 SUI's worth: the pill flashes gold instead of green. */
  big: boolean;
  details?: string;
  fee?: string;
  sellReturn?: Result;
  coin: Readonly<{ symbol: string; name: string; href: string; logo: string | null; toneKey?: string; tone?: TileTone; kind?: OpeningCoin["kind"] }>;
}>;

/** What the pill can hold: a trade, or a market event (`TickerHintLine`). */
type Shown = PhoneTickerBuy | TickerHintView;

function isHint(item: Shown): item is TickerHintView {
  return "kind" in item;
}

/** Without a trade to show the slot carries Home's Top 10 (`TopTenRow`), so it never reports its own emptiness. */
export type PhoneTickerProps = Omit<PhoneTopTenProps, "onOpen"> & Readonly<{
  /** The newest trade, kept after its timer runs out; null before the first one. */
  buy: PhoneTickerBuy | null;
  /** A market event on its timer: it takes the pill over the trade until it runs out. */
  hint?: TickerHintView | null;
  /**
   * What the focused pill was drawn for: the tape's names, whether amounts hide and who is looking. That pill is a pinned
   * copy, so it has to go when any of them changes: another tab can flip a switch, and a trader can go private, while it
   * holds focus. Pass a value that stays the same object until then (`use-pinned-for.ts`). Undefined pins until blur, which
   * is right for a buy that cannot change under it.
   */
  pinnedFor?: unknown;
  /** The trade with the amount it settled at, for a pinned pill that a newer trade has replaced. */
  settle?: (pinned: PhoneTickerBuy) => PhoneTickerBuy;

  /** Whether `buy` is still on its timer. Once it runs out the bar goes and the pill dims. */
  fresh?: boolean;
  /** The clock for that age. */
  nowMs?: number;
}>;

type Seen = Readonly<{ id: string | null; fresh: boolean; current: Shown | null; previous: Shown | null; count: number }>;

/** A trade the feed refined in place (a later name, amount or return), so the same line updates without a roll. */
function refined(seen: Shown | null, buy: Shown | null): boolean {
  if (!seen || !buy || isHint(seen) || isHint(buy)) return false;
  return seen.who.name !== buy.who.name || seen.amount !== buy.amount ||
    seen.worth !== buy.worth || seen.sellReturn !== buy.sellReturn || seen.pay !== buy.pay || seen.details !== buy.details || seen.verb !== buy.verb;
}

/** The trade or event on show, the one it replaced and how many times it changed. */
function useRoll(buy: Shown | null, fresh: boolean, pinnedFor?: unknown): Seen {
  const [seen, setSeen] = useState<Seen>({ id: buy?.id ?? null, fresh, current: buy, previous: null, count: 0 });
  const id = buy?.id ?? null;
  // The outgoing line is a snapshot as much as the pinned one, and it rolls out over about 0.22 s. So
  // a name has to be let go here too: releasing a named pill because names went off made the released
  // trade the outgoing line, and it faded out still wearing the callsign and picture. There is no
  // roll for that one change -- the new line simply appears -- which is the right way round, because
  // the alternative is showing a name the trader has just asked not to see.
  const [drawnFor, setDrawnFor] = useState(pinnedFor);
  if (drawnFor !== pinnedFor) {
    setDrawnFor(pinnedFor);
    const next = { id, fresh, current: buy, previous: null, count: seen.count };
    setSeen(next);
    return next;
  }
  if (seen.id !== id) {
    // An older trade the page read, or a better read of it, is no news: it stands there without a roll.
    const news = fresh || seen.fresh;
    const next = { id, fresh, current: buy, previous: news ? seen.current : null, count: seen.count + Number(news) };
    setSeen(next);
    return next;
  }
  // Another source can refine the wallet or amount while the same trade stays on screen.
  if (seen.fresh !== fresh || refined(seen.current, buy)) {
    const next = { ...seen, fresh, current: buy };
    setSeen(next);
    return next;
  }
  return seen;
}

/**
 * The phone Home ticker links to the traded coin. Each new trade slides in,
 * and buys flash green or gold. kit.css respects reduced motion. With no trade
 * to show, the same slot carries Home's Top 10, or the one thing to do on an
 * empty board (`TopTenRow`); it keeps the pill's height either way, so the tabs
 * never move. The Top 10 waits under a trade and goes on from where it was.
 */
export function PhoneTicker({ buy: latestTrade, hint = null, fresh: tradeFresh = true, nowMs, pinnedFor, settle, onHold, ...quiet }: PhoneTickerProps) {
  // A live event holds the pill over the trade; the trade (kept or fresh) comes back when it runs out.
  const latest: Shown | null = hint ?? latestTrade;
  const latestFresh = hint !== null || tradeFresh;
  const { current: buy, onFocus, onBlur } = useFocusedBuy(latest, pinnedFor, settle && ((pinned) => isHint(pinned) ? pinned : settle(pinned)));
  // A trade landing must not pull a link out from under a finger or a keyboard: while the quiet row
  // holds focus or a press, it stays, and the trade takes the slot once the trader lets go.
  const [held, setHeld] = useState(false);
  const hold = (on: boolean) => {
    setHeld(on);
    onHold?.(on);
  };
  // A focused older trade stays on screen while a newer one arrives: the freshness belongs to `latest` only.
  const fresh = latestFresh && buy?.id === latest?.id;
  const roll = useRoll(buy, fresh, pinnedFor);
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
          <Pill buy={trade} fresh={fresh} nowMs={nowMs} roll={roll} />
        </IntentLink>
      )}
      <TopTenRow {...quiet} covered={!!trade} held={held} onHold={hold} />
    </div>
  );
}

/** The pill: the trade's timer bar, its line rolling in, and the line it replaced rolling out. */
function Pill({ buy, fresh, nowMs, roll: { current, previous, count } }: Readonly<{ buy: Shown; fresh: boolean; nowMs: number | undefined; roll: Seen }>) {
  const live = count > 0;
  const ab = count % 2 ? "a" : "b";
  return (
    <span className={pillClass(live ? buy : null, ab, fresh)}>
      <BuyLifetime expiresAt={fresh ? buy.expiresAt : undefined} />
      {current ? <Item buy={current} nowMs={nowMs} roll={live ? ab : null} /> : null}
      {/* The roll out is long over once the trade is kept, so its line goes rather than sit under the dim. */}
      {fresh && live && previous ? <Item buy={previous} key={previous.id} leaving nowMs={nowMs} roll={ab} /> : null}
    </span>
  );
}

/** One line of the pill: a trade, or an event. */
function Item({ buy, nowMs, roll, leaving = false }: Readonly<{ buy: Shown; nowMs: number | undefined; roll: "a" | "b" | null; leaving?: boolean }>) {
  if (isHint(buy)) return <TickerHintLine hint={buy} leaving={leaving} place="phone" roll={roll} />;
  return <TradeLine age={buy.atMs === undefined || nowMs === undefined ? null : ago(buy.atMs, nowMs)} buy={buy} leaving={leaving} roll={roll} />;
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
  const amount = tradeAmount(buy, "detail");
  if (buy.verb === "sold") return `${buy.who.name} sold ${buy.coin.name}${amount ? ` for ${amount}` : ""}`;
  return `${buy.who.name} ${buy.verb}${amount ? ` ${amount} of` : ""} ${buy.coin.name}`;
}

/** Who bought or sold which coin, and at the right end for how much and how long ago, with a sale's result under it. */
function TradeLine({ age, buy, roll, leaving }: Readonly<{ age: string | null; buy: PhoneTickerBuy; roll: "a" | "b" | null; leaving: boolean }>) {
  const sell = buy.verb === "sold";
  return <StripLine
    // Keyed by the name so a wallet named mid-fill fades in rather than snapping (`PhoneTicker.module.css`).
    before={<span className={styles.lead}><span className={clsx("tk-who", styles.who)} dir="auto" key={buy.who.name}>{buy.who.name}</span><span className={styles.verb}>{buy.verb}</span></span>}
    coin={buy.coin}
    data-sale={sell || undefined}
    end={<span className={styles.end}>
      <span className={styles.paid}>
        <b className={clsx("num", styles.amount)}>{tradeAmount(buy, "compact")}</b>
        {sell ? <SellReturn value={buy.sellReturn} /> : null}
      </span>
      {age && <span className={styles.age}>{age}</span>}
    </span>}
    leaving={leaving}
    roll={roll}
  />;
}
