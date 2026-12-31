"use client";

import { useContext, useState } from "react";

import { NO_VALUE, qty, shortQty } from "@blast/core/lib/format.ts";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { MetricButton } from "../../kit/MetricButton.tsx";
import { SkeletonText } from "../../Skeleton.tsx";
import { CoinPageRanges } from "./coin-returns.ts";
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

/** Buys' share of the window: of its dollars when both sides have them, of its trades otherwise. Null with nothing to weigh. */
function buyShare({ dollars, trades }: FlowReading): number | null {
  const [buy, sell] = dollars?.net ? [dollars.net.bought, dollars.net.sold] : [trades?.buys ?? 0, trades?.sells ?? 0];
  return buy + sell > 0 ? (buy / (buy + sell)) * 100 : null;
}

/** The two sides mirror each other: each label at its own edge with its trades, and their dollars under them. A dash is the side that lacks them beside one that does not. */
function Side({ label, trades, dollars, side }: Readonly<{ label: string; trades: number | null | undefined; dollars?: string | null; side: "up" | "down" }>) {
  return <span className={styles.side} data-side={side}>
    <span>{label} {trades === undefined ? <SkeletonText>000</SkeletonText> : <b>{trades === null ? NO_VALUE : count(trades)}</b>}</span>
    <span>{dollars === null ? NO_VALUE : dollars}</span>
  </span>;
}

const PARTIAL = "Some trades have no price";

/** The two sides as they are counted: by trades, or by wallets where an answer has the dollars and only those. */
function sidesOf({ trades, dollars }: FlowReading) {
  const byWallet = trades === null && Boolean(dollars);
  return {
    up: byWallet ? { label: "Buyers", count: dollars!.buyers } : { label: "Buys", count: trades && trades.buys },
    down: byWallet ? { label: "Sellers", count: dollars!.sellers } : { label: "Sells", count: trades && trades.sells },
  };
}

const countedTo = (tracked: boolean) => `the time Blast counted to${tracked ? ", in the pools Blast tracks" : ""}`;

/** The same for a day known in dollars and traders alone, as Home counts them. */
function walletNote(window: FlowWindow, { partial, asOf }: FlowReading, { net }: FlowDollars, tracked: boolean): readonly string[] {
  return [
    `Dollars bought and sold over the ${WINDOW_WORDS[window]} up to ${asOf}, ${countedTo(tracked)}.`,
    partial ? `${PARTIAL}, so their dollars are left out and no net is shown.` : "",
    net?.text ?? "",
    "Wallets linked to one account count as one buyer or seller. Trades under a cent add dollars, not buyers or sellers.",
  ].filter(Boolean);
}

const missingNote = (window: FlowWindow, asOf: string | undefined): readonly string[] =>
  [`Blast has no count of the last ${WINDOW_WORDS[window]} right now, so buys and sells are not shown.${asOf ? ` It last counted at ${asOf}.` : ""}`];

/** What the line counts and how the bar weighs it, in a sentence each. */
function flowNote(window: FlowWindow, reading: FlowReading, tracked: boolean): readonly string[] {
  const { trades, dollars, unpriced, asOf } = reading;
  if (trades === undefined) return ["Reading buys and sells."];
  if (!trades) return dollars ? walletNote(window, reading, dollars, tracked) : missingNote(window, asOf);
  const over = `Buys and sells over the ${WINDOW_WORDS[window]} up to ${asOf}, ${countedTo(tracked)}.`;
  if (!trades.buys && !trades.sells) return [over, "There were none."];
  return [
    over,
    dollars?.net ? "The bar compares dollars bought with dollars sold."
      : `${unpriced ? `${qty(unpriced)} ${unpriced === 1 ? "trade has" : "trades have"} no price` : "Blast does not have the dollars of both sides"}, so the bar compares the number of trades.`,
    ...dollars ? dollarFacts(dollars, asOf) : [],
  ];
}

const wallets = (count: number, did: string) => `${qty(count)} ${count === 1 ? "wallet" : "wallets"} ${did}`;

/** When it was counted. Dollars all at one price say which, with that time. */
function counted({ asOf }: FlowReading, dollars: FlowDollars | null | undefined) {
  return asOf && (dollars?.pricedIn ? `at the ${asOf} ${dollars.pricedIn} price` : `as of ${asOf}`);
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

const people = (count: number | null, one: string) => `${qty(count ?? 0)} ${one}${count === 1 ? "" : "s"}`;

const spokenWallets = ({ partial }: FlowReading, { buyers, sellers, boughtText, soldText, net }: FlowDollars) =>
  [people(buyers, "buyer"), spokenDollars(boughtText), people(sellers, "seller"), spokenDollars(soldText), net?.text, partial && "some trades have no price"].filter(Boolean).join(", ");

/** The line as it is read out. */
function spoken(window: FlowWindow, reading: FlowReading): string {
  const { trades, dollars } = reading;
  const time = reading.asOf && `as of ${reading.asOf}${dollars?.pricedIn ? `, in dollars ${counted(reading, dollars)}` : ""}`;
  if (!trades && dollars) return `Last ${WINDOW_WORDS[window]}, ${time}: ${spokenWallets(reading, dollars)}`;
  if (!trades) return trades === undefined ? "Reading buys and sells" : `Buys and sells not known${time ? `, ${time}` : ""}`;
  const sides = [`${qty(trades.buys)} buys`, spokenDollars(dollars?.boughtText), `${qty(trades.sells)} sells`, spokenDollars(dollars?.soldText), dollars?.net ? dollars.net.text : buyShare(reading) !== null && "by trades"];
  return `Last ${WINDOW_WORDS[window]}${time ? `, ${time}` : ""}: ${sides.filter(Boolean).join(", ")}`;
}

/**
 * How the coin moved over 5 minutes, an hour, 6 and 24 hours, and the picked window's buys against its sells. Every
 * figure keeps its place while it is read and shows a dash when it is not known, so nothing around the block moves. A coin
 * with a count of its day alone has the day's name where the buttons stand, at their height. One nobody counts has no block.
 * A move is the page's own for that period where it has one (`CoinPageRanges`), so the header, the tiles and the block say one figure.
 * `tracked`: the coin can trade in pools Blast does not follow, so the counts are of the ones it does.
 */
export function CoinFlow({ model, tracked = false }: Readonly<{ model: CoinFlowModel; tracked?: boolean }>) {
  const [chosen, pick] = useState<FlowWindow>("24h");
  const page = useContext(CoinPageRanges);
  const windows = FLOW_WINDOWS.filter((window) => model[window]);
  const picked = model[chosen] ? chosen : windows.at(-1);
  const reading = picked && model[picked];
  if (!reading) return null;
  const { dollars } = reading;
  const { up, down } = sidesOf(reading);
  const time = counted(reading, dollars);
  const share = buyShare(reading);
  const note = flowNote(picked, reading, tracked);
  return <section className={styles.flow} aria-label="Price change and trades" data-coin-surface="" data-coin-flow="">
    {windows.length > 1 ? <div className={styles.windows} role="group" aria-label="Window">
      {windows.map((window) => <MetricButton key={window} label={window} aria-pressed={window === picked} onClick={() => pick(window)}><Move move={(window === "5m" ? undefined : page?.[window]) ?? model[window]!.move} /></MetricButton>)}
    </div> : <p className={styles.only}><b>Last {WINDOW_WORDS[picked]}</b><span>{time}</span></p>}
    <KitPopover>
      <KitPopoverTrigger className={styles.sides} openOnHover aria-label={spoken(picked, reading)}>
        <Side label={up.label} side="up" trades={up.count} dollars={dollars?.boughtText} />
        <span className={styles.middle}>
          <span>{dollars?.net ? dollars.net.text : share !== null && "By trades"}</span>
          <span>{windows.length > 1 ? time : reading.partial && "Some unpriced"}</span>
        </span>
        <Side label={down.label} side="down" trades={down.count} dollars={dollars?.soldText} />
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
