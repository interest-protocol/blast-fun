"use client";

import { useState, type ComponentProps, type ReactNode } from "react";

import { TradeDock } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { SwapPanel } from "#web/components/blast-ui/blocks/home/swap/SwapDialog.tsx";
import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { MainAction } from "#web/components/blast-ui/kit/MainAction.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { actionVerb } from "#web/components/launchpad/trade/orders/use-order-ticket.tsx";

import { SwapHost } from "../app-home/swap/SwapHost.tsx";
import { CoinChip } from "../coins/CoinChip";
import type { WalletCoinView } from "../coins/coin-model.ts";
import { fetchListedTradeCoins } from "../coins/swap-client";
import { ecosystemCoinViews, tradableCoinView } from "../coins/swap-model.ts";
import { TokenPicker } from "../coins/TokenPicker";
import { useSwapPickerHoldings } from "../coins/use-wallet";
import { PanelPage } from "./SidePanel.tsx";
import { OrderForm } from "./TradeForm.tsx";
import { ORDER_TITLES, type OrderType, type TradePageState, type TradeSide } from "./trade-page-model.ts";
import { formPair, pairOn } from "./trade-pair.ts";
import styles from "./trade-windows.module.css";

/** `pick`: the trader chooses its coin first. */
export type Ordering = Readonly<{ id: number; type: OrderType; pick: boolean }>;

/** What a press opens: a swap, a limit or a DCA, each on the page's coin. */
export function useTradeWindows({ state, coin }: Readonly<{ state: TradePageState; coin: WalletCoinView | null }>) {
  const [swap, setSwap] = useState<ComponentProps<typeof SwapHost>["request"]>(null);
  const [ordering, setOrdering] = useState<Ordering | null>(null);
  /** A swap that waits until the page has read its coin. It is for that coin in that wallet, and no other. */
  const [asked, setAsked] = useState<Readonly<{ id: number; side: TradeSide; coin: string | null; owner: string | null }> | null>(null);
  const named = coin !== null && coinKey(coin.coinType) === state.coin ? coin : null;
  if (asked && (asked.coin !== state.coin || asked.owner !== state.owner)) setAsked(null);
  else if (asked && named) {
    setAsked(null);
    setSwap({ id: asked.id, pair: formPair(named, asked.side, state.amounts) });
  }
  return {
    swap, ordering,
    openSwap: (side: TradeSide, on?: string) => { setOrdering(null); setAsked({ id: Date.now(), side, coin: on ?? state.coin, owner: state.owner }); },
    openOrder: (type: OrderType, pick = false) => { setAsked(null); setSwap(null); setOrdering({ id: Date.now(), type, pick }); },
    closeSwap: () => setSwap(null),
    closeOrder: () => setOrdering(null),
    closeAll: () => { setAsked(null); setSwap(null); setOrdering(null); },
  } as const;
}

type OpenWindows = ReturnType<typeof useTradeWindows>;

async function listCoins(query: string | null, signal: AbortSignal, cursor?: string | null) {
  const page = await fetchListedTradeCoins({ q: query, cursor }, signal);
  return { coins: page.coins.map(tradableCoinView), nextCursor: page.next_cursor };
}

type WindowProps = Omit<ComponentProps<typeof OrderForm>, "type" | "coin" | "side" | "amounts" | "onSwap"> & Readonly<{
  windows: OpenWindows;
  state: TradePageState;
  coin: WalletCoinView | null;
  /** The coin's live market cap, which an order waits for. */
  price: ReactNode;
  holdings: readonly WalletCoinView[];
  /** A press on the main button is not over. */
  held: boolean;
  /** Takes the page to a coin that was picked in a window. */
  onCoin: (coin: WalletCoinView) => void;
  /** The swap changed its own coin or side. */
  onForm: (on: ReturnType<typeof pairOn>) => void;
  /** On a computer they open in the card beside the chart, on a phone in a sheet. */
  beside?: boolean;
}>;

export function TradeWindows({ windows, onForm, ...order }: WindowProps) {
  const { beside, held } = order;
  return <>
    <SwapHost amounts={order.state.amounts} onClose={windows.closeSwap} onHeld={order.onHeld} onPair={(pair) => onForm(pairOn(pair))} request={windows.swap}
      frame={beside ? (steps) => <PanelPage held={held} onBack={steps.view.picker ? steps.onBack : windows.closeSwap} title={steps.view.title}><SwapPanel {...steps} head={false} takesFocus /></PanelPage> : undefined} />
    <OrderWindow {...order} onClose={windows.closeOrder} onSwap={() => windows.openSwap("buy")} ordering={windows.ordering} />
  </>;
}

/** The window's button until its coin is known. */
function CoinWaits({ verb, retry }: Readonly<{ verb: string; retry: WindowProps["retry"] }>) {
  return <TradeDock docked>
    <MainAction block={retry ? { reason: "This coin couldn’t load. Try again", fix: () => void retry() } : null} onPress={() => undefined} verb={verb} waiting="Reading the coin" />
  </TradeDock>;
}

type OrderWindowProps = Omit<WindowProps, "windows" | "onForm"> & Readonly<{ ordering: Ordering | null; onClose: () => void; onSwap: () => void }>;

/** Beside the chart the form has no coin line of its own, so its name says which coin it is for. */
function orderTitle(type: OrderType, coin: WalletCoinView | null) {
  const name = ORDER_TITLES[type];
  return coin ? `${coin.symbol} ${type === "limit" ? name.toLowerCase() : name}` : name;
}

/** The order's coin and its market cap. Beside the chart its header says both. */
function OrderCoin({ coin, price, held, onPick }: Readonly<{ coin: WalletCoinView; price: ReactNode; held: boolean; onPick: () => void }>) {
  return <div className={styles.coin}>{price}<CoinChip aria-haspopup="dialog" aria-label={`${coin.symbol}. Change coin`} coin={coin} disabled={held} onClick={onPick} /></div>;
}

/** The last order asked for, and whether its coin is being picked. */
function useOrderSteps(ordering: Ordering | null) {
  // The last one stays drawn while the window closes.
  const [shown, setShown] = useState<Ordering>({ id: 0, type: "limit", pick: false });
  const [picking, setPicking] = useState(false);
  /** No coin was picked in this window yet, so there is no form to go back to. */
  const [first, setFirst] = useState(false);
  if (ordering !== null && ordering !== shown) {
    setShown(ordering);
    setPicking(ordering.pick);
    setFirst(ordering.pick);
  }
  return { shown, picking, first, setPicking, onPicked: () => { setPicking(false); setFirst(false); } } as const;
}

/** The card beside the chart, or a phone's sheet. It stays while the wallet has the press, so an order on its way is never out of sight. */
function OrderFrame({ beside, id, open, list, held, title, back, onClose, children }: Readonly<{
  beside: boolean | undefined; id: number; open: boolean; list: boolean; held: boolean; title: string; back: (() => void) | undefined; onClose: () => void; children: ReactNode;
}>) {
  if (beside) return open && <PanelPage docked={!list} held={held} key={id} onBack={back ?? onClose} title={title}>{children}</PanelPage>;
  return <KitWindow onOpenChange={(next) => { if (!next && !held) onClose(); }} open={open}>
    <KitWindowPopup className={list ? undefined : styles.order} onBack={back} title={title}>{children}</KitWindowPopup>
  </KitWindow>;
}

/** The wallet's coins, and a search through the rest. */
function OrderCoins({ coin, holdings, onPick }: Readonly<{ coin: WalletCoinView | null; holdings: readonly WalletCoinView[]; onPick: (coin: WalletCoinView) => void }>) {
  const { amountsHidden } = useShellPrefs();
  const listHoldings = useSwapPickerHoldings();
  return <div className={styles.picker}>
    <TokenPicker catalogCoins={ecosystemCoinViews()} current={coin} hidden={amountsHidden} listCoins={listCoins} listHoldings={listHoldings} pins={[]} wallet={holdings} onPick={onPick} />
  </div>;
}

/** A new limit or DCA. */
function OrderWindow({ ordering, state, coin, price, holdings, held, beside, onCoin, onClose, ...form }: OrderWindowProps) {
  const { shown, picking, first, setPicking, onPicked } = useOrderSteps(ordering);
  // With no coin yet, the first step is to pick one.
  const list = picking || state.coin === null;
  const back = picking && !first && state.coin !== null ? () => setPicking(false) : undefined;
  const title = list ? "Select coin" : orderTitle(shown.type, beside ? coin : null);
  return <OrderFrame back={back} beside={beside} held={held} id={shown.id} list={list} onClose={onClose} open={ordering !== null} title={title}>
    {list ? <OrderCoins coin={coin} holdings={holdings} onPick={(picked) => { onCoin(picked); onPicked(); }} /> : null}
    {!list && coin === null ? <CoinWaits retry={form.retry} verb={actionVerb(shown.type, state.side)} /> : null}
    {/* Behind the list the form keeps everything typed in it, for a trader who comes back without another coin. */}
    {coin === null || first ? null : <div className={list ? styles.behind : styles.front}>
      {beside ? null : <OrderCoin coin={coin} held={held} onPick={() => setPicking(true)} price={price} />}
      <OrderForm {...form} amounts={state.amounts} coin={coin} key={`${state.session}:${shown.id}`} side={state.side} type={shown.type} />
    </div>}
  </OrderFrame>;
}
