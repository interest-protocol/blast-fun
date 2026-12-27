"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { NO_VALUE } from "@blast/core/web/format.ts";
import type { Position } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { AlertCircleIcon } from "#web/components/blast-ui/Icons.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { Sparkline } from "#web/components/blast-ui/kit/Sparkline.tsx";
import { hasSpark } from "#web/components/blast-ui/kit/sparkline-data.ts";

import { awayText, type BoardItem, dcaDone, dcaWaits, endOf, limitAway, nextText, orderWords } from "./board-model.ts";
import styles from "./board.module.css";
import type { Board } from "./use-board.ts";

/** What the rows and the side card tell an item from. */
export type Telling = Readonly<{ board: Board; positions: ReadonlyMap<string, Position>; now: number; hidden: boolean }>;

/** Amber always comes with its sign. */
export function Caution({ children }: Readonly<{ children: ReactNode }>) {
  return <span className={styles.caution}><AlertCircleIcon size={14} />{children}</span>;
}

/** "Buy 40 USDC every day", its first word in the colour of its side. */
export function OrderLine({ item, board, hidden }: Pick<Telling, "board" | "hidden"> & Readonly<{ item: BoardItem }>) {
  if (!item.order) return null;
  const { verb, rest } = orderWords(item.order, board.orderUnits(item.order), hidden);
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

type Told = Readonly<{ sub: ReactNode; middle?: ReactNode; value: ReactNode; note: ReactNode }>;

function told(item: BoardItem, telling: Telling): Told {
  const { board, positions, now, hidden } = telling;
  const { order } = item;
  if (order?.dca) {
    const { overview } = order.dca;
    return {
      sub: <OrderLine {...telling} item={item} />,
      middle: <progress aria-hidden="true" className={styles.bar} max={overview.totalTrades} value={dcaDone(overview)} />,
      value: `${dcaDone(overview)}/${overview.totalTrades}`,
      note: dcaWaits(order, board.orderUnits(order)) ? <Caution>Waiting</Caution> : nextText(overview, now),
    };
  }
  if (order?.limit) {
    const { text, soon } = endOf(order.limit.expiryTimestamp, now);
    const left = text ? `${text} left` : soon ? "Ending" : "No end";
    return {
      sub: <OrderLine {...telling} item={item} />,
      value: awayText(limitAway(order, board.orderUnits(order))),
      note: soon ? <Caution>{left}</Caution> : left,
    };
  }
  const position = positions.get(item.coinType);
  const spark = board.market(item.coinType)?.spark.map(([, usd]) => Number(usd));
  return {
    sub: hidden ? null : position?.amount?.split(" ")[0],
    middle: hasSpark(spark) ? <Sparkline form="row" values={spark} /> : null,
    value: position?.value || "Unpriced",
    note: <Gain position={position} />,
  };
}

type RowProps = Telling & Readonly<{ item: BoardItem; chosen: boolean; onPick: (item: BoardItem) => void }>;

/** One DCA, limit or coin. A press takes it to the chart; nothing is ever sent from a row. */
export function BoardRow({ item, chosen, onPick, ...telling }: RowProps) {
  const { symbol, icon, iconPending, type } = telling.board.coinOf(item.coinType);
  const { sub, middle, value, note } = told(item, telling);
  return <BoardAction aria-pressed={chosen} className={styles.row} data-board-item={item.id} onClick={() => onPick(item)} surface="plain">
    <CoinMark coin={{ key: type, coinType: type, iconUrl: icon, iconPending, symbol }} lazy size={32} />
    <span className={styles.said}>
      <span className={styles.name}>{symbol}</span>
      <span className={clsx("num", styles.sub)}>{sub}</span>
    </span>
    {middle ? <span className={styles.middle}>{middle}</span> : null}
    <span className={clsx("num", styles.figure)}>
      <span className={styles.value}>{value}</span>
      <span className={styles.sub}>{note}</span>
    </span>
  </BoardAction>;
}
