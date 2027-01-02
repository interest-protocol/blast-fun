"use client";

import { useContext, useState, type ReactNode } from "react";

import { NO_VALUE, qty, shortQty } from "@blast/core/lib/format.ts";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { MetricButton } from "../../kit/MetricButton.tsx";
import { SkeletonText } from "../../Skeleton.tsx";
import { CoinPageRanges, PhoneFlowWindow } from "./coin-returns.ts";
import { FLOW_WINDOWS, type CoinFlowModel, type FlowDollars, type FlowReading, type FlowWindow } from "./flow-windows.ts";
import { priceDirection, shortChange } from "./price-change.ts";
import styles from "./CoinFlow.module.css";

/** Five digits and more would push the two sides into each other. */
const count = (trades: number) => trades < 10_000 ? qty(trades) : shortQty(trades);

const WINDOW_WORDS: Readonly<Record<FlowWindow, string>> = { "5m": "5 minutes", "1h": "hour", "6h": "6 hours", "24h": "24 hours" };

function Move({ move }: Pick<FlowReading, "move">) {
  if (move === undefined) return <SkeletonText>+0.0%</SkeletonText>;
  return <span className={styles.move} data-direction={move === null ? undefined : priceDirection(move)}>{move === null ? NO_VALUE : shortChange(move)}</span>;
}

/** Dollars that some trades are missing from: nobody knows how far. */
const isShort = ({ dollars }: FlowReading) => Boolean(dollars && !dollars.net);

/** Buys' share of the window: of its dollars when both sides have them, of its trades otherwise. Null with nothing to weigh. The day is about its dollars, so with some of them missing it has no bar. */
function buyShare(window: FlowWindow, reading: FlowReading): number | null {
  const { dollars, trades } = reading;
  if (window === "24h" && isShort(reading)) return null;
  const [buy, sell] = dollars?.net ? [dollars.net.bought, dollars.net.sold] : [trades?.buys ?? 0, trades?.sells ?? 0];
  return buy + sell > 0 ? (buy / (buy + sell)) * 100 : null;
}

/** The two sides mirror each other: each name at its own edge, and its figure under it. */
function Side({ children, under, side }: Readonly<{ children: ReactNode; under: ReactNode; side: "up" | "down" }>) {
  return <span className={styles.side} data-side={side}><span>{children}</span><span>{under}</span></span>;
}

/** How many trades a side has. A dash beside dollars is the side that lacks them. */
const tradesOf = (trades: number | null | undefined) => trades === undefined ? <SkeletonText>000</SkeletonText> : <b>{trades === null ? NO_VALUE : count(trades)}</b>;
const dollarText = (dollars: string | null | undefined) => dollars === null ? NO_VALUE : dollars;

/** What a side of the day comes to: its dollars, or its trades where the whole day has none. */
function dayAmount(trades: number | null | undefined, dollars: string | null | undefined) {
  if (dollars !== undefined) return <b>{dollarText(dollars)}</b>;
  return trades === undefined ? <SkeletonText>$00.0K</SkeletonText> : <b>{trades === null ? NO_VALUE : tradeCount(trades, count)}</b>;
}
const tradeCount = (trades: number, written: (trades: number) => string = qty) => `${written(trades)} ${trades === 1 ? "trade" : "trades"}`;

/**
 * One side of the picked window. The day comes from Home's count and from the coin's own message in turn, whichever is
 * later, and only the dollars are in both. So its names never change, and it says no count that the next answer may lack.
 */
function sideOf(window: FlowWindow, { trades, dollars }: FlowReading, side: "up" | "down") {
  const [name, dayName, traded, amount] = side === "up"
    ? ["Buys", "Bought", trades && trades.buys, dollars?.boughtText] as const
    : ["Sells", "Sold", trades && trades.sells, dollars?.soldText] as const;
  if (window === "24h") return <Side side={side} under={dayAmount(traded, amount)}>{dayName}</Side>;
  return <Side side={side} under={dollarText(amount)}>{name} {tradesOf(traded)}</Side>;
}

const countedTo = (tracked: boolean) => `the time Blast counted to${tracked ? ", in the pools Blast tracks" : ""}`;

/** The day in dollars, the same for each answer it can come from. */
function dayNote(reading: FlowReading, dollars: FlowDollars, tracked: boolean): readonly string[] {
  return [
    `Dollars bought and sold over the ${WINDOW_WORDS["24h"]} up to ${reading.asOf}, ${countedTo(tracked)}.`,
    isShort(reading) ? "Some trades have no price, so their dollars are left out and no net is shown." : "The bar compares dollars bought with dollars sold.",
    ...dollarFacts({ ...dollars, buyers: null, sellers: null }, reading.asOf),
  ];
}

const missingNote = (window: FlowWindow, asOf: string | undefined): readonly string[] =>
  [`Blast has no count of the last ${WINDOW_WORDS[window]} right now, so buys and sells are not shown.${asOf ? ` It last counted at ${asOf}.` : ""}`];

/** What the line counts and how the bar weighs it, in a sentence each. */
function flowNote(window: FlowWindow, reading: FlowReading, tracked: boolean): readonly string[] {
  const { trades, dollars, unpriced, asOf } = reading;
  if (trades === undefined) return ["Reading buys and sells."];
  if (!trades && !dollars) return missingNote(window, asOf);
  const over = `Buys and sells over the ${WINDOW_WORDS[window]} up to ${asOf}, ${countedTo(tracked)}.`;
  if (trades?.buys === 0 && trades.sells === 0) return [over, "There were none."];
  if (window === "24h" && dollars) return dayNote(reading, dollars, tracked);
  return [
    over,
    dollars?.net ? "The bar compares dollars bought with dollars sold."
      : `${unpriced ? `${qty(unpriced)} ${unpriced === 1 ? "trade has" : "trades have"} no price` : "Blast does not have the dollars of both sides"}, so the bar compares the number of trades.`,
    ...dollars ? dollarFacts(dollars, asOf) : [],
  ];
}

const wallets = (count: number, did: string) => `${qty(count)} ${count === 1 ? "wallet" : "wallets"} ${did}`;

/** When it was counted. Dollars all at one price say which, with that time; the day leaves that to its note. */
function counted(window: FlowWindow, { asOf, dollars }: FlowReading) {
  return asOf && (window !== "24h" && dollars?.pricedIn ? `at the ${asOf} ${dollars.pricedIn} price` : `as of ${asOf}`);
}

/** What stands behind the dollars: their net, the price they use, and the wallets on each side. */
function dollarFacts({ net, buyers, sellers, pricedIn }: FlowDollars, asOf = ""): readonly string[] {
  return [
    net?.text ?? "",
    pricedIn ? `Every trade is in dollars at the ${asOf} ${pricedIn} price, not at the price when it was made.` : "",
    [buyers !== null && wallets(buyers, "bought"), sellers !== null && wallets(sellers, "sold")].filter(Boolean).join(", "),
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

const spokenDollars = (text: string | null | undefined) => text === null ? "dollars not known" : text;

/** Both sides of the day in words. */
const spokenDay = ({ boughtText, soldText, net }: FlowDollars) =>
  [`bought ${spokenDollars(boughtText)}`, `sold ${spokenDollars(soldText)}`, net ? net.text : "some trades have no price"].filter(Boolean).join(", ");

/** The line as it is read out. */
function spoken(window: FlowWindow, reading: FlowReading): string {
  const { trades, dollars } = reading;
  const isDay = window === "24h";
  const time = reading.asOf && `as of ${reading.asOf}${!isDay && dollars?.pricedIn ? `, in dollars ${counted(window, reading)}` : ""}`;
  const last = `Last ${WINDOW_WORDS[window]}${time ? `, ${time}` : ""}: `;
  if (isDay && dollars) return last + spokenDay(dollars);
  if (!trades) return trades === undefined ? "Reading buys and sells" : `Buys and sells not known${time ? `, ${time}` : ""}`;
  const sides = [`${qty(trades.buys)} buys`, spokenDollars(dollars?.boughtText), `${qty(trades.sells)} sells`, spokenDollars(dollars?.soldText), dollars?.net ? dollars.net.text : buyShare(window, reading) !== null && "by trades"];
  return last + sides.filter(Boolean).join(", ");
}

/**
 * How the coin moved over 5 minutes, an hour, 6 and 24 hours, and the picked window's buys against its sells. Every
 * figure keeps its place while it is read and shows a dash when it is not known, so nothing around the block moves. A coin
 * with a count of its day alone has the day's name where the buttons stand, at their height. One nobody counts has no block.
 * On a coin's page each window has the page's own move (`CoinPageRanges`), so the header, the tiles and the block say one figure.
 * On a phone the row of changes over it has the buttons (`PhoneFlowWindow`), so it only says which time it shows.
 * `tracked`: the coin can trade in pools Blast does not follow, so the counts are of the ones it does.
 */
export function CoinFlow({ model, tracked = false }: Readonly<{ model: CoinFlowModel; tracked?: boolean }>) {
  const [own, pick] = useState<FlowWindow>("24h");
  const page = useContext(CoinPageRanges);
  const phone = useContext(PhoneFlowWindow);
  const chosen = phone?.window ?? own;
  const windows = FLOW_WINDOWS.filter((window) => model[window]);
  const picked = model[chosen] ? chosen : windows.at(-1);
  const reading = picked && model[picked];
  if (!reading) return null;
  const { dollars } = reading;
  const time = counted(picked, reading);
  const share = buyShare(picked, reading);
  const note = flowNote(picked, reading, tracked);
  return <section className={styles.flow} aria-label="Price change and trades" data-coin-surface="" data-coin-flow="">
    {windows.length > 1 && !phone ? <div className={styles.windows} role="group" aria-label="Window">
      {windows.map((window) => <MetricButton key={window} label={window} aria-pressed={window === picked} onClick={() => pick(window)}><Move move={page ? page[window] : model[window]!.move} /></MetricButton>)}
    </div> : <p className={phone ? styles.line : styles.only}><b>Last {WINDOW_WORDS[picked]}</b><span>{time}</span></p>}
    <KitPopover>
      <KitPopoverTrigger className={styles.sides} openOnHover aria-label={spoken(picked, reading)}>
        {sideOf(picked, reading, "up")}
        <span className={styles.middle}>
          <span>{dollars?.net ? dollars.net.text : share !== null ? "By trades" : isShort(reading) && "Some unpriced"}</span>
          <span>{windows.length > 1 && !phone && time}</span>
        </span>
        {sideOf(picked, reading, "down")}
        <Bar share={share} />
      </KitPopoverTrigger>
      <KitPopoverNote side="bottom" label={note[0]!}>
        <div className={styles.note}>{note.map((line) => <p key={line}>{line}</p>)}</div>
      </KitPopoverNote>
    </KitPopover>
  </section>;
}

const WAITING: FlowReading = { trades: undefined };
const NOTHING_YET: CoinFlowModel = { "5m": WAITING, "1h": WAITING, "6h": WAITING, "24h": WAITING };

/** The block's own place while the page wakes: nothing in it can be pressed or read out. */
export function CoinFlowSkeleton() {
  return <div aria-hidden="true" inert><CoinFlow model={NOTHING_YET} /></div>;
}
