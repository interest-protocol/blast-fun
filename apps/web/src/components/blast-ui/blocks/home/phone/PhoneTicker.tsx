"use client";

import Link from "next/link";
import { useRef, useState, type RefObject } from "react";

import { tickerAmount } from "#web/lib/market-format.ts";

import { BoltIcon, InfoIcon } from "../../../Icons.tsx";
import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import { BuyLifetime, useFocusedBuy } from "../BuyLifetime.tsx";
import styles from "./PhoneTicker.module.css";

/** The latest trade or presale commitment. A new `id` rolls the pill to it. */
export type PhoneTickerBuy = Readonly<{
  /** The trade's id: the pill rolls only when it changes. */
  id: string;
  expiresAt?: number;
  who: Readonly<{ name: string; avatar: string | null; tone?: TileTone }>;
  verb: "bought" | "sold" | "backed";
  /** The trade's quote, in `pay` units. */
  amount: number;
  /** The quote currency, e.g. "SUI", "USDC". */
  pay: string;
  /** Over 100 SUI's worth: the pill flashes gold instead of green. */
  big: boolean;
  details?: string;
  fee?: string;
  coin: Readonly<{ symbol: string; name: string; href: string; logo: string | null; tone?: TileTone }>;
}>;

export type PhoneTickerProps = Readonly<{
  /** The latest trade. The reserved slot keeps the tabs in place. */
  buy: PhoneTickerBuy | null;
}>;

type Seen = Readonly<{ id: string | null; current: PhoneTickerBuy | null; previous: PhoneTickerBuy | null; count: number }>;

/** The trade on show, the one it replaced and how many times it changed. */
function useRoll(buy: PhoneTickerBuy | null): Seen {
  const [seen, setSeen] = useState<Seen>({ id: buy?.id ?? null, current: buy, previous: null, count: 0 });
  const id = buy?.id ?? null;
  if (seen.id !== id) {
    const next = { id, current: buy, previous: seen.current, count: seen.count + 1 };
    setSeen(next);
    return next;
  }
  // Another source can refine the wallet or amount while the same trade stays on screen.
  if (seen.current?.who.name !== buy?.who.name || seen.current?.amount !== buy?.amount ||
      seen.current?.pay !== buy?.pay || seen.current?.details !== buy?.details || seen.current?.verb !== buy?.verb) {
    const next = { ...seen, current: buy };
    setSeen(next);
    return next;
  }
  return seen;
}

/**
 * The phone Home ticker links to the traded coin. Each new trade slides in,
 * and buys flash green or gold. kit.css respects reduced motion.
 */
export function PhoneTicker({ buy: latest }: PhoneTickerProps) {
  const { current: buy, onFocus, onBlur } = useFocusedBuy(latest);
  const { current, previous, count } = useRoll(buy);
  const ticker = useRef<HTMLDivElement>(null);
  const live = count > 0;
  const ab = count % 2 ? "a" : "b";
  const action = buy ? tradeAction(buy) : null;
  const trade = buy?.details && action ? { action, details: buy.details, fee: buy.fee } : null;
  const incomingClass = live ? `tk-in tk-${ab}` : "tk-in";
  const leaving = live && previous ? <Line buy={previous} className={`tk-in tk-out tk-${ab}`} key={previous.id} /> : null;
  const pill = live && buy && buy.verb !== "sold" ? `tk ${buy.big ? "au" : "g"}-${ab}` : "tk";
  return (
    <div className={`${styles.wrap} ${styles.live}`} data-home-live-trade="" ref={ticker} tabIndex={-1}>
      {buy && current ? (
        <Link
          aria-description={[buy.details, buy.fee].filter(Boolean).join(". ") || undefined}
          aria-label={`${action}. Open ${buy.coin.symbol}`}
          className={`tk-hit press ${styles.trade}`}
          href={buy.coin.href}
          onBlur={onBlur}
          onFocus={onFocus}
        >
          <span className={pill}>
            <BuyLifetime expiresAt={buy.expiresAt} />
            <Line buy={current} className={incomingClass} />
            {leaving}
          </span>
        </Link>
      ) : (
        <div className="tk-hit">
          <span className={`tk ${styles.rest}`}>
            <span className="tk-in">
              <BoltIcon className={styles.bolt} />
              <span>Live trades land here</span>
            </span>
          </span>
        </div>
      )}
      <TradeDetails trade={trade} ticker={ticker} />
    </div>
  );
}

function tradeAction(buy: PhoneTickerBuy) {
  const amount = tickerAmount(buy.amount, buy.pay);
  if (buy.verb === "sold") return `${buy.who.name} sold ${buy.coin.name} for ${amount}`;
  return `${buy.who.name} ${buy.verb} ${amount} of ${buy.coin.name}`;
}

type TickerDetails = Readonly<{ action: string; details: string; fee?: string }>;

function TradeDetails({ trade, ticker }: Readonly<{ trade: TickerDetails | null; ticker: RefObject<HTMLDivElement | null> }>) {
  const [selected, setSelected] = useState<TickerDetails | null>(null);
  if (!trade && !selected) return null;
  return <KitPopover
    onOpenChange={(open) => { if (open) setSelected(trade); }}
    onOpenChangeComplete={(open) => { if (!open) setSelected(null); }}
  >
    <KitPopoverTrigger render={<IconButton className={styles.info} aria-label="Trade details" size="lg"><InfoIcon /></IconButton>} />
    <KitPopoverPopup className={styles.detail} aria-label="Trade details" finalFocus={trade ? undefined : (closeType) => closeType === "keyboard" ? ticker.current : false} solid>
      <strong>{selected?.action}</strong>
      <span>{selected?.details}</span>
      {selected?.fee ? <span>{selected.fee}</span> : null}
    </KitPopoverPopup>
  </KitPopover>;
}

function Line({ buy, className }: Readonly<{ buy: PhoneTickerBuy; className: string }>) {
  const sell = buy.verb === "sold";
  const token = <>
    <Tile size="xs" src={buy.coin.logo} symbol={buy.coin.symbol} tone={buy.coin.tone} />
    <b>{buy.coin.symbol}</b>
  </>;
  return (
    <span aria-hidden="true" className={className}>
      <AvatarBall name={buy.who.name} size="xs" src={buy.who.avatar} tone={buy.who.tone} />
      <span className="tk-who">{buy.who.name}</span>
      <span>{buy.verb}</span>
      {sell ? <>{token}<span>for</span></> : null}
      <b className={sell ? `num ${styles.sellAmount}` : "num tk-amt"}>{sell ? "" : "+"}{tickerAmount(buy.amount, buy.pay)}</b>
      {sell ? null : token}
    </span>
  );
}
