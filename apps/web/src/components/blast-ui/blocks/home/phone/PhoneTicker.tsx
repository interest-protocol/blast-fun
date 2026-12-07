"use client";

import Link from "next/link";
import { useState } from "react";

import { tickerAmount } from "#web/lib/market-format.ts";

import { BoltIcon } from "../../../Icons.tsx";
import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import { BuyLifetime, useFocusedBuy } from "../BuyLifetime.tsx";
import styles from "./PhoneTicker.module.css";

/** One real buy, the latest on Blast. A new `id` rolls the pill to it. */
export type PhoneTickerBuy = Readonly<{
  /** The trade's id: the pill rolls only when it changes. */
  id: string;
  expiresAt?: number;
  who: Readonly<{ name: string; avatar: string | null; tone?: TileTone }>;
  /** "bought" on a curve, "backed" for a presale commit. */
  verb: "bought" | "backed";
  /** What they paid, in `pay` units. */
  amount: number;
  /** The coin they paid with, e.g. "SUI", "USDC". */
  pay: string;
  /** Over 100 SUI's worth: the pill flashes gold instead of green. */
  big: boolean;
  coin: Readonly<{ symbol: string; name: string; href: string; logo: string | null; tone?: TileTone }>;
}>;

export type PhoneTickerProps = Readonly<{
  /** The latest buy; null keeps the empty slot, so the first buy never pushes the tabs down. */
  buy: PhoneTickerBuy | null;
}>;

type Seen = Readonly<{ id: string | null; current: PhoneTickerBuy | null; previous: PhoneTickerBuy | null; count: number }>;

/** The buy on show, the one it replaced and how many times it changed, derived during render. */
function useRoll(buy: PhoneTickerBuy | null): Seen {
  const [seen, setSeen] = useState<Seen>({ id: buy?.id ?? null, current: buy, previous: null, count: 0 });
  const id = buy?.id ?? null;
  if (seen.id !== id) {
    const next = { id, current: buy, previous: seen.current, count: seen.count + 1 };
    setSeen(next);
    return next;
  }
  // Another source can refine the wallet or amount while the same trade stays on screen.
  if (seen.current?.who.name !== buy?.who.name || seen.current?.amount !== buy?.amount || seen.current?.pay !== buy?.pay) {
    const next = { ...seen, current: buy };
    setSeen(next);
    return next;
  }
  return seen;
}

/**
 * The phone Home's live buy pill (`tk`): who bought how much of which coin, linking to the coin.
 * Each new buy slides in over the last one and flashes the pill green (gold for a big buy);
 * the first one shown sits still. kit.css drops the motion under reduced motion.
 */
export function PhoneTicker({ buy: latest }: PhoneTickerProps) {
  const { current: buy, onFocus, onBlur } = useFocusedBuy(latest);
  const { current, previous, count } = useRoll(buy);
  // Before the first buy the slot is still drawn at the pill's height (kit's `.tk-hit` min-height),
  // so the buy lands in place instead of pushing the tabs and list down. It says what the slot
  // is for rather than sitting blank: an empty 44px band under the header reads as a broken page.
  if (!buy || !current) {
    return (
      <div className={styles.wrap}>
        <div className="tk-hit">
          <span className={`tk ${styles.rest}`}>
            <span className="tk-in">
              <BoltIcon className={styles.bolt} />
              <span>Live buys land here</span>
            </span>
          </span>
        </div>
      </div>
    );
  }
  const live = count > 0;
  const ab = count % 2 ? "a" : "b";
  const pill = live ? `tk ${buy.big ? "au" : "g"}-${ab}` : "tk";
  return (
    <div className={styles.wrap}>
      <Link aria-label={`${buy.who.name} ${buy.verb} ${tickerAmount(buy.amount, buy.pay)} of ${buy.coin.name}. Open ${buy.coin.symbol}`} className="tk-hit press" href={buy.coin.href} onBlur={onBlur} onFocus={onFocus}>
        <span className={pill}>
          <BuyLifetime expiresAt={buy.expiresAt} />
          <Line buy={current} className={live ? `tk-in tk-${ab}` : "tk-in"} />
          {live && previous ? <Line buy={previous} className={`tk-in tk-out tk-${ab}`} key={previous.id} /> : null}
        </span>
      </Link>
    </div>
  );
}

function Line({ buy, className }: Readonly<{ buy: PhoneTickerBuy; className: string }>) {
  return (
    <span aria-hidden="true" className={className}>
      <AvatarBall name={buy.who.name} size="xs" src={buy.who.avatar} tone={buy.who.tone} />
      <span className="tk-who">{buy.who.name}</span>
      <span>{buy.verb}</span>
      <b className="num tk-amt">{`+${tickerAmount(buy.amount, buy.pay)}`}</b>
      <Tile size="xs" src={buy.coin.logo} symbol={buy.coin.symbol} tone={buy.coin.tone} />
      <b>{buy.coin.symbol}</b>
    </span>
  );
}
