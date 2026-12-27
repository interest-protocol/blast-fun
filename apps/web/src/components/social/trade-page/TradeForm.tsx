"use client";

import { useEffect, useState, type ComponentProps } from "react";

import { CoinTradeCard, TradeDock } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { MainAction, type ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import { OrderHost } from "#web/components/launchpad/trade/orders/OrderHost.tsx";
import { useHeldOrder } from "#web/components/launchpad/trade/orders/OrderModeTabs.tsx";
import { actionVerb } from "#web/components/launchpad/trade/orders/use-order-ticket.tsx";

import type { WalletCoinView } from "../coins/coin-model.ts";
import { openPresaleOf, presaleOf } from "../coins/pay-route.ts";
import { useHold } from "../trade/Hold.tsx";
import type { MarketView } from "./trade-market-view.ts";
import { ORDER_NAMES, type OrderType, type TradePageState, type TradeSide } from "./trade-page-model.ts";
import styles from "./trade-windows.module.css";

type FormProps = Readonly<{
  coin: WalletCoinView;
  type: OrderType;
  side: TradeSide;
  amounts: TradePageState["amounts"];
  /** Undefined while it is read, null for a coin in no pool Blast follows. */
  view: MarketView | null | undefined;
  /** The read of the coin or of its market failed. */
  retry: (() => unknown) | null;
  /** No order can be signed here. */
  closed: boolean;
  balances: ComponentProps<typeof OrderHost>["balances"];
  /** True from the press on the main button until its trade is over. */
  onHeld: (held: boolean) => void;
  onSide: (side: TradeSide) => void;
  /** To the Swap window, where a coin in presale has its form. */
  onSwap: () => void;
}>;

/** How long a market cap may take before the form says there is none. */
const CAP_WAIT_MS = 10_000;

/** A new limit or DCA, inside the window that has its title and holds its button at the foot. */
export function OrderForm({ type, side, amounts, coin, view, retry, closed, balances, onHeld, onSide, onSwap }: FormProps) {
  // A sale's pool has no price before it trades.
  const asset = view && !view.major && !presaleOf(coin) ? { coinType: view.coinType, symbol: coin.symbol, decimals: view.decimals, quote: view.quote } : null;
  const { locked, ...orders } = useHeldOrder(asset, asset?.coinType ?? null, side);
  useHold(locked, onHeld);
  return <CoinTradeCard id="trade-order" onSide={onSide} side={orders.side} sideLocked={locked}>
    <OrderHost amounts={amounts} balances={balances} coin={{ key: coin.coinType, coinType: coin.coinType, iconUrl: coin.iconUrl, symbol: coin.symbol }} docked id="trade-order" orders={{ ...orders, mode: type }}>
      <NoMarketYet closed={closed} coin={coin} key={coin.coinType} onSwap={onSwap} retry={retry} side={orders.side} type={type} view={view} />
    </OrderHost>
  </CoinTradeCard>;
}

/** An order waits for a market cap, so without one the form keeps its place and its button says why. It never becomes a trade at the price of now. */
function NoMarketYet({ type, side, coin, view, retry, closed, onSwap }: Pick<FormProps, "view" | "retry" | "closed" | "onSwap" | "type" | "side" | "coin">) {
  const late = useLate(CAP_WAIT_MS);
  const none = view === null || view?.major;
  let block: ActionBlock | null = null;
  if (presaleOf(coin)) block = { reason: openPresaleOf(coin) ? `${coin.symbol} is still in presale` : `${coin.symbol} isn’t trading right now`, fix: onSwap };
  else if (closed) block = { reason: "Orders are not open here yet" };
  else if (none) block = { reason: `No ${ORDER_NAMES[type]} for ${coin.symbol}` };
  else if (retry) block = { reason: "The price couldn’t load. Try again", fix: () => void retry() };
  else if (late) block = { reason: `No price for ${coin.symbol} right now` };
  return <div aria-labelledby={`trade-order-tab-${side}`} className={styles.noMarket} id={`trade-order-panel-${side}`} role="tabpanel">
    <TradeDock docked><MainAction data-trade="" block={block} onPress={() => undefined} verb={actionVerb(type, side)} waiting="Reading the price" /></TradeDock>
  </div>;
}

function useLate(afterMs: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), afterMs);
    return () => clearTimeout(timer);
  }, [afterMs]);
  return late;
}
