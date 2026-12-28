"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { NO_VALUE } from "@blast/core/web/format.ts";
import type { Position } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { AlertCircleIcon, CoinsIcon } from "#web/components/blast-ui/Icons.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { deltaDir } from "#web/components/blast-ui/kit/Delta.tsx";
import { Sparkline } from "#web/components/blast-ui/kit/Sparkline.tsx";
import { hasSpark } from "#web/components/blast-ui/kit/sparkline-data.ts";
import { Tag } from "#web/components/blast-ui/kit/Tag.tsx";
import type { Order } from "#web/components/launchpad/trade/orders/order-history.ts";

import { changeView } from "../app-home/home-coin-view.ts";
import {
  amountText, awayText, type BoardItem, canOpen, dcaDone, dcaFailed, dcaResult, dcaWaits, endOf, KIND_NAMES, limitAway, nextText, type OrderUnits, orderWords,
} from "./board-model.ts";
import styles from "./board.module.css";
import { type CoinSum, ordersText, worthText } from "./money-map.ts";
import { sumText } from "./trade-money.ts";
import type { Board } from "./use-board.ts";

/** What the rows and the side card tell an item from. */
export type Telling = Readonly<{ board: Board; positions: ReadonlyMap<string, Position>; now: number; hidden: boolean }>;

/** Amber always comes with its sign. */
export function Caution({ children }: Readonly<{ children: ReactNode }>) {
  return <span className={styles.caution}><AlertCircleIcon size={14} />{children}</span>;
}

/** How far a limit's price has to go. An old price can't tell. */
export function Away({ order, units }: Readonly<{ order: Order; units: OrderUnits }>) {
  return units.old && units.price ? <Caution>Old price</Caution> : awayText(limitAway(order, units));
}

/** "Buy 40 USDC every day", its first word in the colour of its side. `named`: the ticker stands beside it. */
export function OrderLine({ order, board, hidden, named }: Pick<Telling, "board" | "hidden"> & Readonly<{ order: Order; named?: boolean }>) {
  const { verb, rest } = orderWords(order, board.orderUnits(order), hidden, named);
  return <><b data-side={verb}>{verb}</b> {rest}</>;
}

const SIGN = { up: "+", down: "−", flat: "" } as const;

/** What a held coin made, or the word for why that is not known. */
export function Gain({ position, amount = false }: Readonly<{ position: Position | undefined; amount?: boolean }>) {
  const gain = position?.gain;
  if (!gain) return <span title={position?.gainMissing?.note}>{position?.gainMissing?.text ?? NO_VALUE}</span>;
  const [usd, pct] = [SIGN[gain.dir] + gain.amount, gain.pct];
  return <span data-tone={gain.dir}>{amount ? [usd, pct].filter(Boolean).join(" · ") : pct ?? usd}</span>;
}

/** An amount won or lost, in the coin it was paid with. */
function Made({ made, unit, hidden }: Readonly<{ made: number; unit: NonNullable<OrderUnits["quote"]>; hidden: boolean }>) {
  return <span data-tone={hidden ? "flat" : deltaDir(made)}>{hidden ? "" : made < 0 ? "−" : "+"}{amountText(made, unit, hidden)}</span>;
}

/** What a buying DCA made so far, in the coin it pays with. An old price can't tell. */
export function DcaResult({ order, board, hidden }: Pick<Telling, "board" | "hidden"> & Readonly<{ order: Order }>) {
  if (!order.buy || !order.received) return NO_VALUE;
  const units = board.orderUnits(order);
  const result = dcaResult(order, units);
  if (result && units.quote) return <Made hidden={hidden} made={result.made} unit={units.quote} />;
  return units.old && units.price ? <Caution>Old price</Caution> : NO_VALUE;
}

/** The coin's day: its line and its move. */
function Day({ coinType, board }: Pick<Telling, "board"> & Readonly<{ coinType: string }>) {
  const market = board.market(coinType);
  const move = changeView(market?.change_24h_bps ?? null);
  const spark = market?.spark.map(([, usd]) => Number(usd));
  return <>{hasSpark(spark) ? <Sparkline form="row" values={spark} /> : null}{move ? <span data-tone={move.dir}>{move.text}</span> : null}</>;
}

type Told = Readonly<{
  /** How much, or what the order does. */
  what: ReactNode;
  gain: ReactNode;
  /** Where it stands: how far, how long, when next. */
  state: ReactNode;
  /** The one of those a phone has room for. */
  short: ReactNode;
}>;

function dcaTold(order: Order, { board, now, hidden }: Telling): Told {
  const { overview } = order.dca!;
  const waits = dcaWaits(order, board.orderUnits(order));
  const next = nextText(overview, now);
  const trouble = dcaFailed(order) ? `Last ${order.buy ? "buy" : "sell"} failed` : waits && `Waits ${waits}`;
  return {
    what: <OrderLine board={board} hidden={hidden} named order={order} />,
    gain: <DcaResult board={board} hidden={hidden} order={order} />,
    state: trouble ? <Caution>{trouble}</Caution> : <><span>{dcaDone(overview)} of {overview.totalTrades}</span><span>Next {next}</span></>,
    short: trouble ? <Caution>{waits ? "Waiting" : "Failed"}</Caution> : `Next ${next}`,
  };
}

function limitTold(order: Order, { board, now, hidden }: Telling): Told {
  const { text, soon } = endOf(order.limit!.expiryTimestamp, now);
  const left = text ? `${text} left` : soon ? "Ending" : "No end";
  const away = <Away order={order} units={board.orderUnits(order)} />;
  return {
    what: <OrderLine board={board} hidden={hidden} named order={order} />,
    gain: NO_VALUE,
    state: <><span>{away}</span>{soon ? <Caution>{left}</Caution> : <span>{left}</span>}</>,
    short: soon ? <Caution>{left}</Caution> : away,
  };
}

function told({ kind, coinType, order }: BoardItem, telling: Telling): Told {
  if (order) return kind === "dca" ? dcaTold(order, telling) : limitTold(order, telling);
  const { board, positions, hidden } = telling;
  if (kind === "presale") return { what: "Waiting in presales", gain: null, state: null, short: null };
  if (kind === "cash") return { what: hidden ? null : board.cashOf(coinType)?.split(" ")[0], gain: null, state: null, short: "Ready to use" };
  const position = positions.get(coinType);
  return {
    what: hidden ? null : position?.amount?.split(" ")[0],
    gain: <Gain amount position={position} />, state: <Day board={board} coinType={coinType} />, short: <Gain position={position} />,
  };
}

/** The coin's mark at the head of a row. The presales are of many coins. */
function Mark({ item: { kind, coinType }, board, size }: Pick<Telling, "board"> & Readonly<{ item: BoardItem; size: 28 | 34 }>) {
  if (kind === "presale") return <span aria-hidden="true" className={styles.many}><CoinsIcon size={16} /></span>;
  const { symbol, icon, iconPending, type } = board.coinOf(coinType);
  return <CoinMark coin={{ key: type, coinType: type, iconUrl: icon, iconPending, symbol }} lazy size={size} />;
}

type RowProps = Telling & Readonly<{ item: BoardItem; chosen: boolean; phone: boolean; onPick: (item: BoardItem) => void }>;

/** One coin, limit or DCA, all in the same columns. A press takes it to the chart; nothing is ever sent from a row. */
export function BoardRow({ item, chosen, phone, onPick, ...telling }: RowProps) {
  const { board, hidden } = telling;
  const { what, gain, state, short } = told(item, telling);
  const name = item.kind === "presale" ? "Presales" : board.coinOf(item.coinType).symbol;
  const value = sumText({ usd: board.valueOf(item), more: board.hasMore(item) }, hidden);
  const cells = phone ? <>
    <Mark board={board} item={item} size={34} />
    <span className={styles.said}>
      <span className={styles.name}><span>{name}</span><Tag>{KIND_NAMES[item.kind]}</Tag></span>
      <span className={clsx("num", styles.sub)}>{what}</span>
    </span>
    <span className={clsx("num", styles.figure)}><span className={styles.value}>{value}</span><span className={styles.sub}>{short}</span></span>
  </> : <>
    <span className={styles.name}><Mark board={board} item={item} size={28} /><span>{name}</span></span>
    <span className={clsx("num", styles.sub)}>{what}</span>
    <span className={clsx("num", styles.value)}>{value}</span>
    <span className={clsx("num", styles.gain)}>{gain}</span>
    <span className={clsx("num", styles.state)}>{state}</span>
  </>;
  if (!canOpen(item)) return <div className={styles.row} data-board-row="">{cells}</div>;
  return <BoardAction aria-haspopup={phone ? "dialog" : undefined} aria-pressed={phone ? undefined : chosen} className={styles.row} data-board-item={item.id} data-board-row=""
    onClick={() => onPick(item)} surface="plain">{cells}</BoardAction>;
}

type CoinRowProps = Telling & Readonly<{ sum: CoinSum; chosen: boolean; phone: boolean; onPick: (item: BoardItem) => void }>;

type CoinTold = Readonly<{ name: string; value: string; amount: string | null | undefined; day: ReactNode; gain: ReactNode; orders: string }>;

/** What a coin's row says: what is held, its day, what all of it is worth and made, and what waits in its orders. */
function coinTold(sum: CoinSum, { board, positions, hidden }: Telling, phone: boolean): CoinTold {
  const { lead: { kind, order, coinType } } = sum;
  const about = { value: worthText(sum, board, hidden), orders: ordersText(sum) };
  if (kind === "presale") return { ...about, name: "Presales", amount: null, day: null, gain: null };
  const { symbol: name } = board.coinOf(coinType);
  if (order) return { ...about, name, amount: null, day: NO_VALUE, gain: NO_VALUE };
  if (kind === "cash") return { ...about, name, amount: hidden ? null : board.cashOf(coinType)?.split(" ")[0], day: null, gain: null };
  const position = positions.get(coinType);
  return { ...about, name, amount: hidden ? null : position?.amount?.split(" ")[0], day: <Day board={board} coinType={coinType} />, gain: <Gain amount={!phone} position={position} /> };
}

/** One coin with everything in it. */
export function CoinRow({ sum, chosen, phone, onPick, ...telling }: CoinRowProps) {
  const { board } = telling, { lead } = sum;
  const { name, value, amount, day, gain, orders } = coinTold(sum, telling, phone);
  const cells = phone ? <>
    <Mark board={board} item={lead} size={34} />
    <span className={styles.said}>
      <span className={styles.name}><span>{name}</span></span>
      <span className={clsx("num", styles.sub)}>{[amount, orders].filter(Boolean).join(" · ")}</span>
    </span>
    <span className={clsx("num", styles.figure)}><span className={styles.value}>{value}</span><span className={styles.sub}>{gain}</span></span>
  </> : <>
    <span className={styles.name}><Mark board={board} item={lead} size={28} /><span>{name}</span></span>
    <span className={clsx("num", styles.sub)}>{amount}</span>
    <span className={clsx("num", styles.state)}>{day}</span>
    <span className={clsx("num", styles.value)}>{value}</span>
    <span className={clsx("num", styles.gain)}>{gain}</span>
    <span className={clsx("num", styles.orders)}>{orders}</span>
  </>;
  if (!canOpen(lead)) return <div className={styles.row} data-board-row="">{cells}</div>;
  return <BoardAction aria-haspopup={phone ? "dialog" : undefined} aria-pressed={chosen || undefined} className={styles.row} data-board-item={lead.id} data-board-row=""
    onClick={() => onPick(lead)} surface="plain">{cells}</BoardAction>;
}
