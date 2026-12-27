"use client";

import clsx from "clsx";
import { useContext, type ReactNode } from "react";

import { WalletTabs } from "#web/components/blast-ui/blocks/home/wallet/wallet-tab.ts";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { ArrowDownIcon, ArrowUpIcon, NextIcon } from "#web/components/blast-ui/Icons.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { CancelOrder } from "#web/components/launchpad/trade/orders/OrderDetail.tsx";

import { type Fact, factsOf } from "./board-facts.tsx";
import { type BoardItem, type BoardItems, dcaDone, KIND_NAMES, placeOf, remainingText } from "./board-model.ts";
import { OrderLine, type Telling } from "./board-rows.tsx";
import styles from "./board.module.css";
import { moneyText } from "./trade-money.ts";
import type { OrderType } from "./trade-page-model.ts";

export function Facts({ facts }: Readonly<{ facts: readonly Fact[] }>) {
  return <dl className={clsx("num", styles.facts)}>{facts.map(({ key, label, value }) => <div key={key}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export type NewActions = Readonly<{ onSwap: () => void; onOrder: (type: OrderType) => void; onBridge: () => void; held: boolean }>;

/** The ways to start something new. `lead`: nothing on the page has an action of its own, so Swap is the main one. */
export function NewButtons({ onSwap, onOrder, onBridge, held, lead = false, swap = true }: NewActions & Readonly<{ lead?: boolean; /** Off where Buy already opens it. */ swap?: boolean }>) {
  const bridge = useContext(WalletTabs).includes("bridge");
  return <div aria-label="Something new" className={styles.new} role="group">
    {swap ? <KitButton disabled={held} onClick={onSwap} variant={lead ? "primary" : "default"}>Swap</KitButton> : null}
    <KitButton disabled={held} onClick={() => onOrder("limit")}>Limit</KitButton>
    <KitButton disabled={held} onClick={() => onOrder("dca")}>DCA</KitButton>
    {bridge ? <KitButton disabled={held} onClick={onBridge}>Bridge</KitButton> : null}
  </div>;
}

type ItemActionProps = Readonly<{ item: BoardItem; telling: Telling; address: string | undefined; held: boolean; onBuy: () => void; onSell: () => void }>;

/** What can be done with this very item: buy more or sell a coin, end an order after a second press. */
export function ItemAction({ item, telling, address, held, onBuy, onSell }: ItemActionProps) {
  const { order } = item;
  if (!order) return <div className={styles.pair}>
    <KitButton disabled={held} onClick={onBuy} variant="primary">Buy</KitButton>
    <KitButton disabled={held} onClick={onSell}>Sell</KitButton>
  </div>;
  if (!address) return null;
  return <CancelOrder address={address} key={order.id} onEnding={() => telling.board.onEnding(order)} order={order} reserved={remainingText(order, telling.board.orderUnits(order), telling.hidden)} word={order.dca ? "Stop DCA" : "Cancel limit"} />;
}

export type DetailProps = NewActions & Readonly<{
  item: BoardItem | null; coinType: string | null; telling: Telling; address: string | undefined;
  /** The row it stands in: its coin's, while the table has one row a coin. */
  row: BoardItem | null;
  onStep: (by: 1 | -1) => void; onBuy: () => void; onSell: () => void; onPick: (item: BoardItem) => void;
}>;

/** What the item is, in one line. */
function what(item: BoardItem | null, symbol: string | null, { board, positions, hidden }: Telling) {
  if (item?.order) return <OrderLine board={board} hidden={hidden} order={item.order} />;
  const amount = item && !hidden ? item.kind === "cash" ? board.cashOf(item.coinType) : positions.get(item.coinType)?.amount : null;
  return amount ?? symbol;
}

/** What else the wallet has in this coin: the coin itself, and its orders. */
function SameCoin({ item, telling, held, onPick }: Pick<DetailProps, "item" | "telling" | "held" | "onPick">) {
  const { board, hidden } = telling;
  const others = item ? board.items.filter(({ coinType, id }) => coinType === item.coinType && id !== item.id) : [];
  if (!others.length) return null;
  return <ul aria-label="Also in this coin" className={styles.also}>{others.map((other) => <li key={other.id}><BoardAction disabled={held} onClick={() => onPick(other)} surface="plain">
    <span>{other.order ? <><small>{KIND_NAMES[other.kind]}</small> <OrderLine board={board} hidden={hidden} named order={other.order} /></> : "Your coins"}</span>
    <b className="num">{moneyText(board.valueOf(other), hidden)}</b><NextIcon size={16} />
  </BoardAction></li>)}</ul>;
}

/** How the item is doing, and what can be done with it. The same on the card beside the chart and in a phone's sheet. */
export function ItemDetail({ item, coinType, telling, address, onBuy, onSell, onPick, steps, chart, ...actions }: Omit<DetailProps, "onStep" | "row"> & Readonly<{ /** The ways to its neighbours, beside its line. */ steps?: ReactNode; /** In a phone's sheet, between the item's figures and its action. */ chart?: ReactNode }>) {
  const symbol = coinType === null ? null : telling.board.coinOf(coinType).symbol;
  const dca = item?.order?.dca?.overview;
  return <>
    <div className={styles.what}><h2 className="num">{what(item, symbol, telling)}</h2>{steps}</div>
    {dca ? <progress aria-label="Trades done" className={styles.done} max={dca.totalTrades} value={dcaDone(dca)} /> : null}
    {item ? <Facts facts={factsOf(item, telling)} /> : null}
    {chart}
    <SameCoin held={actions.held} item={item} onPick={onPick} telling={telling} />
    <div className={styles.acts}>
      {item ? <ItemAction address={address} held={actions.held} item={item} onBuy={onBuy} onSell={onSell} telling={telling} /> : null}
      {chart && item?.order ? null : <NewButtons {...actions} lead={!item} swap={!item || item.order !== null} />}
    </div>
  </>;
}

/** The chosen item beside its chart, and the way to the next one in the table. */
export function BoardDetail({ shown, row, onStep, ...detail }: DetailProps & Readonly<{ shown: BoardItems }>) {
  const { item, held } = detail;
  return <section aria-label="Selected" className={clsx("k-card m", fade.surface, fade.solid, styles.detail)} data-board-keys="" tabIndex={-1}>
    {shown.length ? <div className={styles.place}>
      <span>{item ? KIND_NAMES[item.kind] : "Not in your wallet"}{item ? <small className="num">{row && placeOf(shown, row)}</small> : null}</span>
      <IconButton aria-label="Previous" disabled={held} onClick={() => onStep(-1)} size="sm" title="Up arrow key" tone="muted"><ArrowUpIcon size={18} /></IconButton>
      <IconButton aria-label="Next" disabled={held} onClick={() => onStep(1)} size="sm" title="Down arrow key" tone="muted"><ArrowDownIcon size={18} /></IconButton>
    </div> : null}
    <ItemDetail {...detail} />
  </section>;
}
