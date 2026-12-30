"use client";

import { useState, type ReactNode } from "react";

import { NO_VALUE, qty, shortQty } from "@blast/core/lib/format.ts";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { MetricButton } from "../../kit/MetricButton.tsx";
import { SkeletonText } from "../../Skeleton.tsx";
import { FLOW_WINDOWS, type CoinFlowModel, type FlowDollars, type FlowReading, type FlowWindow } from "./flow-windows.ts";
import { formatChange, priceDirection } from "./price-change.ts";
import styles from "./CoinFlow.module.css";

/** Five digits and more would push the bar out of the line. */
const count = (trades: number) => trades < 10_000 ? qty(trades) : shortQty(trades);

const WINDOW_WORDS: Readonly<Record<FlowWindow, string>> = { "5m": "5 minutes", "1h": "hour", "6h": "6 hours", "24h": "24 hours" };

function Move({ move }: Readonly<{ move: FlowReading["move"] }>) {
  if (move === undefined) return <SkeletonText>+0.0%</SkeletonText>;
  return <span className={styles.move} data-direction={move === null ? undefined : priceDirection(move)}>{move === null ? NO_VALUE : formatChange(move)}</span>;
}

/** Buys' share of the window: of its dollars when they are known, of its trades otherwise. Null with nothing to weigh. */
function buyShare({ trades, dollars }: FlowReading): number | null {
  const [buy, sell] = dollars ? [dollars.bought, dollars.sold] : [trades?.buys ?? 0, trades?.sells ?? 0];
  return buy + sell > 0 ? (buy / (buy + sell)) * 100 : null;
}

/** The two sides mirror each other: each label stands at its own edge, and what is known of it is added toward the middle: a dash when that is nothing. */
function Side({ label, trades, dollars, side }: Readonly<{ label: string; trades: number | null | undefined; dollars?: string; side: "up" | "down" }>) {
  return <span className={styles.side} data-side={side}>
    <span>{label}</span>
    {trades === undefined ? <SkeletonText>000</SkeletonText> : (trades !== null || !dollars) && <b>{trades === null ? NO_VALUE : count(trades)}</b>}
    {dollars && <span>{dollars}</span>}
  </span>;
}

const span = (window: FlowWindow, lastTrades?: number) => lastTrades === undefined ? `Last ${WINDOW_WORDS[window]}` : lastTrades === 1 ? "Last trade" : `Last ${qty(lastTrades)} trades`;

/** What the line counts, in a sentence each. */
function flowNote(window: FlowWindow, { trades, dollars, lastTrades, upTo }: FlowReading, tracked: boolean): string {
  if (trades === undefined && !dollars) return "Reading buys and sells.";
  if (!trades && !dollars) return `Blast does not have every trade of the last ${WINDOW_WORDS[window]} right now, so buys and sells are not shown.`;
  const share = dollars ? "The bar compares dollars bought with dollars sold." : "The bar compares the number of trades.";
  if (lastTrades !== undefined) return `${span(window, lastTrades)}. Nobody has counted this coin's last ${WINDOW_WORDS[window]}. ${share}`;
  const over = upTo === undefined ? `the last ${WINDOW_WORDS[window]}` : `the ${WINDOW_WORDS[window]} up to ${upTo}, as later trades may be missing`;
  return `Buys and sells over ${over}${tracked ? `${upTo === undefined ? "" : ","} in the pools Blast tracks` : ""}. ${share}${trades ? "" : " How many trades they were is not known right now."}`;
}

const wallets = (count: number, did: string) => `${qty(count)} ${count === 1 ? "wallet" : "wallets"} ${did}`;

/** What stands behind the dollars: their net, the wallets on each side, and the trades nobody priced. */
function dollarFacts({ netText, buyers, sellers, unpriced }: FlowDollars): readonly string[] {
  return [
    netText,
    [buyers !== null && wallets(buyers, "bought"), sellers !== null && wallets(sellers, "sold")].filter(Boolean).join(", "),
    unpriced === true ? "Some trades left out: no price" : unpriced ? `${qty(unpriced)} ${unpriced === 1 ? "trade" : "trades"} left out: no price` : "",
  ].filter(Boolean);
}

/** Two rects on a 100-unit box, not a styled span: the server's CSP drops a style attribute, and a rect's width arrives with the first paint. */
function Bar({ share }: Readonly<{ share: number | null }>) {
  return <svg className={styles.bar} viewBox="0 0 100 1" preserveAspectRatio="none" aria-hidden="true" data-flow-bar="">
    {share !== null && <>
      <rect className={styles.buy} x="0" y="0" width={share} height="1" />
      <rect className={styles.sell} x={share} y="0" width={100 - share} height="1" />
    </>}
  </svg>;
}

/**
 * How the coin moved over 5 minutes, an hour, 6 and 24 hours, and the picked window's buys against its sells. Every
 * figure keeps its place while it is read and shows a dash when it is not known, so nothing around the block moves.
 * `tracked`: the coin trades in pools Blast does not follow, so the counts are of the ones it does. `lastTrade`: when the
 * newest of them was made, for figures that are of the last trades and not of a window.
 */
export function CoinFlow({ model, tracked = false, lastTrade }: Readonly<{ model: CoinFlowModel; tracked?: boolean; lastTrade?: ReactNode }>) {
  const [picked, pick] = useState<FlowWindow>("24h");
  const reading = model[picked];
  const { trades, dollars, lastTrades, upTo } = reading;
  const share = buyShare(reading);
  const named = upTo === undefined ? span(picked, lastTrades) : `${span(picked)} up to ${upTo}`;
  const said = (["buys", "sells"] as const).flatMap((side) => {
    const text = side === "buys" ? dollars?.boughtText : dollars?.soldText;
    const counted = trades ? `${qty(trades[side])} ${side}` : text && side;
    return counted ? [text ? `${counted}, ${text}` : counted] : [];
  });
  return <section className={styles.flow} aria-label="Price change and trades" data-coin-surface="" data-coin-flow="">
    <div className={styles.windows} role="group" aria-label="Window">
      {FLOW_WINDOWS.map((window) => <MetricButton key={window} label={model[window].moveIn ? `${window} in ${model[window].moveIn}` : window} aria-pressed={window === picked} onClick={() => pick(window)}><Move move={model[window].move} /></MetricButton>)}
    </div>
    <KitPopover>
      <KitPopoverTrigger className={styles.sides} openOnHover aria-label={said.length ? `${named}: ${[...said, ...dollars ? [dollars.netText] : []].join(", ")}` : trades === undefined ? "Reading buys and sells" : "Buys and sells not known"}>
        <Side label="Buys" side="up" trades={trades && trades.buys} dollars={dollars?.boughtText} />
        {lastTrades !== undefined ? <span className={styles.last}>{span(picked, lastTrades)}</span>
          : upTo !== undefined ? <span className={styles.last}>Up to {upTo}</span>
          : <span className={styles.net}>{dollars?.netText}</span>}
        <Side label="Sells" side="down" trades={trades && trades.sells} dollars={dollars?.soldText} />
        <Bar share={share} />
      </KitPopoverTrigger>
      <KitPopoverNote side="bottom" label={flowNote(picked, reading, tracked)}>
        <div className={styles.note}>
          <p>{flowNote(picked, reading, tracked)}</p>
          {dollars && dollarFacts(dollars).map((fact) => <p key={fact}>{fact}</p>)}
          {lastTrades !== undefined && lastTrade}
        </div>
      </KitPopoverNote>
    </KitPopover>
  </section>;
}

const WAITING: FlowReading = { move: undefined, trades: undefined };
const NOTHING_YET: CoinFlowModel = { "5m": WAITING, "1h": WAITING, "6h": WAITING, "24h": WAITING };

/** The block's own place while the page wakes: nothing in it can be pressed or read out. */
export function CoinFlowSkeleton() {
  return <div aria-hidden="true" inert><CoinFlow model={NOTHING_YET} /></div>;
}
