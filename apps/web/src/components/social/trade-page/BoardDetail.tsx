"use client";

import clsx from "clsx";
import { useContext, type ComponentType, type ReactNode } from "react";

import { atomsValue, HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { WalletTabs } from "#web/components/blast-ui/blocks/home/wallet/wallet-tab.ts";
import { rowFigure } from "#web/components/blast-ui/blocks/profile/pnl-model.ts";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { ArrowDownIcon, ArrowUpIcon, BridgeIcon, ClockIcon, SwapIcon, TrendIcon } from "#web/components/blast-ui/Icons.tsx";
import { deltaDir, formatPercentChange } from "#web/components/blast-ui/kit/Delta.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { CancelOrder } from "#web/components/launchpad/trade/orders/OrderDetail.tsx";
import { orderPrices, type Order } from "#web/components/launchpad/trade/orders/order-history.ts";
import { capText } from "#web/components/launchpad/trade/orders/order-math.ts";

import { worthDollars } from "../app-home/desktop/desktop-home-model.ts";
import { openWallet } from "../app-home/wallet";
import {
  awayText, type BoardItem, dcaDone, dcaResult, dcaWaits, endOf, limitAway, nextText, placeOf, priceText, remainingText,
} from "./board-model.ts";
import { Caution, Gain, OrderLine, type Telling } from "./board-rows.tsx";
import styles from "./board.module.css";
import type { OrderType } from "./trade-page-model.ts";

type Fact = Readonly<{ key: string; label: string; value: ReactNode; /** One of the few a phone has room for. */ first?: boolean }>;

const money = (usd: number | null, hidden: boolean) => hidden ? HIDDEN_AMOUNT : usd === null ? "Unpriced" : worthDollars(usd);
const Toned = ({ tone, children }: Readonly<{ tone: string | null | undefined; children: ReactNode }>) => <span data-tone={tone ?? "flat"}>{children}</span>;
const capped = (text: string | null) => text === null ? null : text.startsWith("$") ? `${text} cap` : text;

function dcaFacts(order: Order, { board, now, hidden }: Telling): readonly Fact[] {
  const { overview } = order.dca!;
  const units = board.orderUnits(order);
  const average = units.asset && units.quote ? orderPrices(order, units.asset.decimals, units.quote.decimals).average : null;
  const verb = order.buy ? "buy" : "sell";
  const received = order.received > 0n ? board.worthOf(order.received, order.buy ? order.asset : order.quote) : null;
  const result = dcaResult({ received, average, current: units.price });
  const waits = dcaWaits(order, units);
  const gain = result && result.usd !== null ? rowFigure(result.usd.toFixed(2), hidden) : null;
  return [
    { key: "done", label: order.buy ? "Buys done" : "Sells done", value: `${dcaDone(overview)} of ${overview.totalTrades}`, first: true },
    { key: "next", label: `Next ${verb}`, value: waits ? <Caution>Waits {waits}</Caution> : nextText(overview, now), first: true },
    ...(average ? [{ key: "average", label: `Average ${verb}`, value: capped(priceText(average, units)) }] : []),
    ...(result ? [{ key: "since", label: "Coin since then", value: <Toned tone={deltaDir(result.move * 100)}>{formatPercentChange(result.move * 100)}</Toned> }] : []),
    ...(order.buy && gain ? [{ key: "result", label: "Result so far", value: <Toned tone={gain.tone}>{gain.text}</Toned>, first: true }] : []),
    ...(!order.buy && received !== null ? [{ key: "result", label: "Sold for", value: money(received, hidden), first: true }] : []),
    { key: "inside", label: "Still inside", value: money(board.worthOf(order.remaining, order.buy ? order.quote : order.asset), hidden) },
  ];
}

function limitFacts(order: Order, { board, now, hidden }: Telling): readonly Fact[] {
  const units = board.orderUnits(order);
  const { text, soon } = endOf(order.limit!.expiryTimestamp, now);
  const end = text ?? (soon ? "now" : "Never");
  return [
    { key: "cap", label: units.cap ? "Market cap now" : "Price now", value: units.cap ? capText(units.cap) : priceText(units.price, units) ?? "No price" },
    { key: "away", label: "Distance", value: awayText(limitAway(order, units)), first: true },
    { key: "end", label: "Ends in", value: soon ? <Caution>{end}</Caution> : end, first: true },
    { key: "inside", label: "Inside this order", value: money(board.worthOf(order.remaining, order.buy ? order.quote : order.asset), hidden), first: true },
  ];
}

const count = (many: number, one: string, more: string) => many ? [`${many} ${many === 1 ? one : more}`] : [];

function coinFacts(coinType: string, { board, positions, hidden }: Telling): readonly Fact[] {
  const position = positions.get(coinType);
  const coin = board.holdingOf(coinType);
  const cap = board.capNow(coinType);
  const usd = board.usdOf(coinType);
  const units = coin && atomsValue(coin.balance, coin.decimals);
  const entry = coin?.basis_complete && units && usd && cap && Number(coin.basis_usd) > 0 ? Number(coin.basis_usd) / units / usd * cap : null;
  const on = (kind: "dca" | "limit") => board.lists[kind].filter((item) => item.coinType === coinType).length;
  const orders = [...count(on("dca"), "DCA", "DCAs"), ...count(on("limit"), "limit", "limits")].join(" · ");
  return [
    { key: "worth", label: "Worth now", value: position?.value || "Unpriced", first: true },
    ...(position?.cost ? [{ key: "paid", label: "Paid", value: position.cost, first: true }] : []),
    { key: "gain", label: "Gain", value: <Gain amount position={position} />, first: true },
    ...(entry && !hidden ? [{ key: "entry", label: "Your entry", value: `${capText(entry)} cap` }] : []),
    ...(orders ? [{ key: "orders", label: "Orders on it", value: orders }] : []),
  ];
}

export function factsOf({ kind, coinType, order }: BoardItem, telling: Telling): readonly Fact[] {
  if (kind === "coin" || !order) return coinFacts(coinType, telling);
  return kind === "dca" ? dcaFacts(order, telling) : limitFacts(order, telling);
}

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
