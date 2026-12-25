"use client";

import clsx from "clsx";
import { useEffect, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";

import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";
import { TradeLoading } from "#web/components/blast-ui/blocks/coin/CoinLoading.tsx";
import { CoinTradeCard, TradeDock } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { SwapPanel } from "#web/components/blast-ui/blocks/home/swap/SwapDialog.tsx";
import { ActivityError } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { idleCode } from "#web/components/blast-ui/idle-code.ts";
import { MainAction, type ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import { OrderHost } from "#web/components/launchpad/trade/orders/OrderHost.tsx";
import { useHeldOrder } from "#web/components/launchpad/trade/orders/OrderModeTabs.tsx";
import { actionVerb } from "#web/components/launchpad/trade/orders/use-order-ticket.tsx";

import { withRecent } from "../app-home/swap/swap-dialog-model.ts";
import { warmAggregator } from "../app-home/swap/swap-aggregator-code.ts";
import { SwapSession } from "../app-home/swap/SwapSession.tsx";
import type { WalletCoinView } from "../coins/coin-model.ts";
import { openPresaleOf, presaleOf } from "../coins/pay-route.ts";
import type { MarketView } from "./trade-market-view.ts";
import { TRADE_NAMES, type TradePageState, type TradeSide, type TradeType } from "./trade-page-model.ts";
import { formPair, pairOn } from "./trade-pair.ts";
import styles from "./trade-page.module.css";

export const ORDER_TITLES = { limit: "Limit order", dca: "DCA" } as const;
const TITLES: Readonly<Record<TradeType, string>> = { swap: "Swap", ...ORDER_TITLES };

type FormProps = Readonly<{
  state: TradePageState;
  coin: WalletCoinView | null;
  /** Undefined while it is read, null for a coin in no pool Blast follows. */
  view: MarketView | null | undefined;
  /** The read of the coin or of its market failed. */
  retry: (() => unknown) | null;
  /** No order can be signed here. */
  closed: boolean;
  balances: ComponentProps<typeof OrderHost>["balances"];
  /** True from the press on the main button until its trade is over. */
  onHeld: (held: boolean) => void;
  /** The Swap form changed its own coin or side. */
  onForm: (on: ReturnType<typeof pairOn>) => void;
  /** Buy or Sell on a limit or a DCA. */
  onSide: (side: TradeSide) => void;
  /** To the Swap type, where a coin in presale has its form. */
  onSwap: () => void;
}>;

/** The one form of the page, by type. What was typed waits in `state.amounts` while another form stands here. */
export function TradeForm({ state, coin, ...form }: FormProps) {
  const [recent, setRecent] = useState<readonly WalletCoinView[]>([]);
  useEffect(() => idleCode(warmAggregator), []);
  let body: ReactNode = <><FormTitle type={state.type} /><TradeLoading /></>;
  if (!coin && form.retry) body = <ActivityError retry={form.retry} title="This coin could not load" />;
  else if (coin && state.type === "swap") {
    body = <SwapForm amounts={state.amounts} coin={coin} key={state.session} onForm={form.onForm} onHeld={form.onHeld}
      onRecent={(picked) => setRecent((list) => withRecent(list, picked))} recent={recent} side={state.side} />;
  } else if (coin) {
    body = <OrderForm {...form} amounts={state.amounts} coin={coin} key={state.session} side={state.side} type={state.type === "dca" ? "dca" : "limit"} />;
  }
  return <section aria-label={TITLES[state.type]} className={clsx("k-card m", fade.surface, fade.solid, styles.form)}>{body}</section>;
}

const FormTitle = ({ type }: Readonly<{ type: TradeType }>) => <h2 className={styles.formTitle}>{TITLES[type]}</h2>;

/** Tells the page about a press that is not over, and that it is once this form is gone. */
function useHold(held: boolean, onHeld: (held: boolean) => void) {
  useEffect(() => {
    if (!held) return;
    onHeld(true);
    return () => onHeld(false);
  }, [held, onHeld]);
}

function Hold({ held, onHeld }: Readonly<{ held: boolean; onHeld: (held: boolean) => void }>) {
  useHold(held, onHeld);
  return null;
}

const onVisibility = (change: () => void) => {
  document.addEventListener("visibilitychange", change);
  return () => document.removeEventListener("visibilitychange", change);
};

/** A tab nobody looks at asks for no prices. */
const useTabVisible = () => useSyncExternalStore(onVisibility, () => document.visibilityState !== "hidden", () => true);

/** The form stands on the page, so nothing closes it. */
const stay = () => undefined;

function SwapForm({ coin, side, amounts, recent, onRecent, onForm, onHeld }: Pick<FormProps, "onForm" | "onHeld"> & Pick<TradePageState, "side" | "amounts"> & Readonly<{
  coin: WalletCoinView; recent: readonly WalletCoinView[]; onRecent: (coin: WalletCoinView) => void;
}>) {
  // The pair this form opens on. From there it changes its own.
  const [request] = useState(() => ({ pair: formPair(coin, side, amounts) }));
  const active = useTabVisible();
  return <SwapSession active={active} amounts={amounts} desktopQuickPicks={false} onClose={stay} onPair={(pair) => onForm(pairOn(pair))} onRecent={onRecent} recent={recent} request={request} trendingLimit={HOME_PAGE_DEFAULT}>
    {(steps, held) => <>
      <Hold held={held} onHeld={onHeld} />
      {steps.view.picker ? null : <FormTitle type="swap" />}
      <SwapPanel {...steps} />
    </>}
  </SwapSession>;
}

/** How long a market cap may take before the form says there is none. */
const CAP_WAIT_MS = 10_000;

/** `docked`: it stands in a phone's window, which has the title and holds the button at its foot. */
export function OrderForm({ type, side, amounts, coin, view, retry, closed, balances, onHeld, onSide, onSwap, docked = false }: Pick<FormProps, "view" | "retry" | "closed" | "balances" | "onHeld" | "onSide" | "onSwap"> & Pick<TradePageState, "side" | "amounts"> & Readonly<{
  type: "limit" | "dca"; coin: WalletCoinView; docked?: boolean;
}>) {
  // A sale's pool has no price before it trades.
  const asset = view && !view.major && !presaleOf(coin) ? { coinType: view.coinType, symbol: coin.symbol, decimals: view.decimals, quote: view.quote } : null;
  const { locked, ...orders } = useHeldOrder(asset, asset?.coinType ?? null, side);
  useHold(locked, onHeld);
  return <>
    {docked ? null : <FormTitle type={type} />}
    <CoinTradeCard id="trade-order" onSide={onSide} side={orders.side} sideLocked={locked}>
      <OrderHost amounts={amounts} balances={balances} coin={{ key: coin.coinType, coinType: coin.coinType, iconUrl: coin.iconUrl, symbol: coin.symbol }} docked={docked} id="trade-order" orders={{ ...orders, mode: type }}>
        <NoMarketYet closed={closed} docked={docked} coin={coin} key={coin.coinType} onSwap={onSwap} retry={retry} side={orders.side} type={type} view={view} />
      </OrderHost>
    </CoinTradeCard>
  </>;
}

/** An order waits for a market cap, so without one the form keeps its place and its button says why. It never becomes a trade at the price of now. */
function NoMarketYet({ type, side, coin, view, retry, closed, onSwap, docked }: Pick<FormProps, "view" | "retry" | "closed" | "onSwap"> & Readonly<{ docked: boolean; type: "limit" | "dca"; side: TradeSide; coin: WalletCoinView }>) {
  const late = useLate(CAP_WAIT_MS);
  const none = view === null || view?.major;
  let block: ActionBlock | null = null;
  if (presaleOf(coin)) block = { reason: openPresaleOf(coin) ? `${coin.symbol} is still in presale` : `${coin.symbol} isn’t trading right now`, fix: onSwap };
  else if (closed) block = { reason: "Orders are not open here yet" };
  else if (none) block = { reason: `No ${TRADE_NAMES[type]} for ${coin.symbol}` };
  else if (retry) block = { reason: "The price did not load. Try again", fix: () => void retry() };
  else if (late) block = { reason: `No price for ${coin.symbol} right now` };
  return <div aria-labelledby={`trade-order-tab-${side}`} className={styles.noMarket} id={`trade-order-panel-${side}`} role="tabpanel">
    <TradeDock docked={docked}><MainAction data-trade="" block={block} onPress={() => undefined} verb={actionVerb(type, side)} waiting="Reading the price" /></TradeDock>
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
