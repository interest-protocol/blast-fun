"use client";

import { useState } from "react";

import { NO_VALUE, qty, shortQty } from "@blast/core/lib/format.ts";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { MetricButton } from "../../kit/MetricButton.tsx";
import { SkeletonText } from "../../Skeleton.tsx";
import { FLOW_WINDOWS, type CoinFlowModel, type FlowReading, type FlowWindow } from "./flow-windows.ts";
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
  if (!trades) return null;
  const [buy, sell] = dollars ? [dollars.bought, dollars.sold] : [trades.buys, trades.sells];
  return buy + sell > 0 ? (buy / (buy + sell)) * 100 : null;
}

/** The two sides mirror each other: each label stands at its own edge, and what is known of it is added toward the middle. */
function Side({ label, trades, dollars, side }: Readonly<{ label: string; trades: number | null | undefined; dollars?: string; side: "up" | "down" }>) {
  return <span className={styles.side} data-side={side}>
    <span>{label}</span>
    {trades === undefined ? <SkeletonText>000</SkeletonText> : <b>{trades === null ? NO_VALUE : count(trades)}</b>}
    {dollars && <span>{dollars}</span>}
  </span>;
}

/** What the line counts, in a sentence each. */
function flowNote(window: FlowWindow, { trades, dollars }: FlowReading, tracked: boolean): string {
  if (!trades) return `Buys and sells over the last ${WINDOW_WORDS[window]} are not known for this coin.`;
  const where = tracked ? " in the pools Blast tracks" : "";
  const share = dollars ? "The bar compares dollars bought with dollars sold." : "The bar compares the number of trades.";
  return `Buys and sells over the last ${WINDOW_WORDS[window]}${where}. ${share}${dollars?.partial ? " Trades without a price are left out of the dollars." : ""}`;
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
 * `tracked`: the coin trades in pools Blast does not follow, so the counts are of the ones it does.
 */
export function CoinFlow({ model, tracked = false }: Readonly<{ model: CoinFlowModel; tracked?: boolean }>) {
  const [picked, pick] = useState<FlowWindow>("24h");
  const reading = model[picked];
  const { trades, dollars } = reading;
  const share = buyShare(reading);
  const sides = trades && ["buys", "sells"].map((side) => {
    const own = side === "buys" ? [trades.buys, dollars?.boughtText] : [trades.sells, dollars?.soldText];
    return `${qty(own[0] as number)} ${side}${own[1] ? `, ${own[1]}` : ""}`;
  });
  return <section className={styles.flow} aria-label="Price change and trades" data-coin-surface="" data-coin-flow="">
    <div className={styles.windows} role="group" aria-label="Window">
      {FLOW_WINDOWS.map((window) => <MetricButton key={window} label={window} aria-pressed={window === picked} onClick={() => pick(window)}><Move move={model[window].move} /></MetricButton>)}
    </div>
    <KitPopover>
      <KitPopoverTrigger className={styles.sides} openOnHover aria-label={sides ? `Last ${WINDOW_WORDS[picked]}: ${sides.join(", ")}` : trades === undefined ? "Reading buys and sells" : "Buys and sells not known"}>
        <Side label="Buys" side="up" trades={trades && trades.buys} dollars={dollars?.boughtText} />
        <Side label="Sells" side="down" trades={trades && trades.sells} dollars={dollars?.soldText} />
        <Bar share={share} />
      </KitPopoverTrigger>
      <KitPopoverNote side="bottom">{flowNote(picked, reading, tracked)}</KitPopoverNote>
    </KitPopover>
  </section>;
}

const WAITING: FlowReading = { move: undefined, trades: undefined };
const NOTHING_YET: CoinFlowModel = { "5m": WAITING, "1h": WAITING, "6h": WAITING, "24h": WAITING };

/** The block's own place while the page wakes: nothing in it can be pressed or read out. */
export function CoinFlowSkeleton() {
  return <div aria-hidden="true" inert><CoinFlow model={NOTHING_YET} /></div>;
}
