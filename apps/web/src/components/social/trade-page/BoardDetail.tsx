"use client";

import clsx from "clsx";
import { useContext, type ComponentType } from "react";

import { WalletTabs } from "#web/components/blast-ui/blocks/home/wallet/wallet-tab.ts";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { ArrowDownIcon, ArrowUpIcon, BridgeIcon, ClockIcon, SwapIcon, TrendIcon } from "#web/components/blast-ui/Icons.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { CancelOrder } from "#web/components/launchpad/trade/orders/OrderDetail.tsx";

import { openWallet } from "../app-home/wallet";
import { type Fact, factsOf } from "./board-facts.tsx";
import { type BoardItem, dcaDone, placeOf, remainingText } from "./board-model.ts";
import { OrderLine, type Telling } from "./board-rows.tsx";
import styles from "./board.module.css";
import type { OrderType } from "./trade-page-model.ts";

export function Facts({ facts }: Readonly<{ facts: readonly Fact[] }>) {
  return <dl className={clsx("num", styles.facts)}>{facts.map(({ key, label, value }) => <div key={key}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export type NewActions = Readonly<{ onSwap: () => void; onOrder: (type: OrderType) => void; held: boolean }>;

const ACTIONS: readonly Readonly<{ id: "swap" | OrderType | "bridge"; name: string; icon: ComponentType }>[] = [
  { id: "swap", name: "Swap", icon: SwapIcon }, { id: "limit", name: "Limit", icon: TrendIcon }, { id: "dca", name: "DCA", icon: ClockIcon }, { id: "bridge", name: "Bridge", icon: BridgeIcon },
];

/** The four ways to put money to work. Swap is the page's one pink button. */
export function NewButtons({ onSwap, onOrder, held }: NewActions) {
  const bridge = useContext(WalletTabs).includes("bridge");
  const run = { swap: onSwap, limit: () => onOrder("limit"), dca: () => onOrder("dca"), bridge: () => openWallet("bridge") };
  return <div className={styles.new} role="group" aria-label="Trade">
    {ACTIONS.filter(({ id }) => bridge || id !== "bridge").map(({ id, name, icon: Icon }) => <KitButton disabled={held} icon={<Icon />} key={id} onClick={run[id]}
      variant={id === "swap" ? "primary" : "default"}>{name}</KitButton>)}
  </div>;
}

/** Ends an order after a second press, or opens the window that sells the coin. */
export function ItemAction({ item, telling, address, held, onSell }: Readonly<{ item: BoardItem; telling: Telling; address: string | undefined; held: boolean; onSell: () => void }>) {
  const { order } = item;
  if (!order) return <KitButton block disabled={held} onClick={onSell}>Sell</KitButton>;
  if (!address) return null;
  return <CancelOrder address={address} key={order.id} order={order} reserved={remainingText(order, telling.board.orderUnits(order), telling.hidden)} word={order.dca ? "Stop DCA" : "Cancel limit"} />;
}

export type DetailProps = NewActions & Readonly<{
  item: BoardItem | null; coinType: string | null; telling: Telling; address: string | undefined;
  onStep: (by: 1 | -1) => void; onSell: () => void;
}>;

/** The chosen DCA, limit or coin beside its chart, and the way to the next one. */
export function BoardDetail({ item, coinType, telling, address, onStep, onSell, ...actions }: DetailProps) {
  const { board } = telling;
  const symbol = coinType === null ? null : board.coinOf(coinType).symbol;
  const some = board.lists.dca.length + board.lists.limit.length + board.lists.coin.length > 0;
  return <section aria-label="Selected" className={clsx("k-card m", fade.surface, styles.detail)} data-board-keys="">
    {some ? <div className={styles.place}>
      <span className="num">{item ? placeOf(board.lists, item) : "Not in your wallet"}</span>
      <IconButton aria-label="Previous" disabled={actions.held} onClick={() => onStep(-1)} size="sm" title="Up arrow key" tone="muted"><ArrowUpIcon size={18} /></IconButton>
      <IconButton aria-label="Next" disabled={actions.held} onClick={() => onStep(1)} size="sm" title="Down arrow key" tone="muted"><ArrowDownIcon size={18} /></IconButton>
    </div> : null}
    <h2 className={clsx("num", styles.what)}>{item?.order ? <OrderLine board={board} hidden={telling.hidden} item={item} /> : (item && telling.positions.get(item.coinType)?.amount) || (symbol && `Trade ${symbol}`)}</h2>
    {item?.order?.dca ? <progress aria-label="Trades done" className={clsx(styles.bar, styles.wide)} max={item.order.dca.overview.totalTrades} value={dcaDone(item.order.dca.overview)} /> : null}
    {item ? <Facts facts={factsOf(item, telling)} /> : null}
    <div className={styles.acts}>
      {item ? <ItemAction address={address} held={actions.held} item={item} onSell={onSell} telling={telling} /> : null}
      {item ? <h3>New on {symbol}</h3> : null}
      <NewButtons {...actions} />
    </div>
  </section>;
}
