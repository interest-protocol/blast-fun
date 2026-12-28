"use client";

import { useState, type ComponentProps, type ReactNode } from "react";

import { TradeDock } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { SwapPanel } from "#web/components/blast-ui/blocks/home/swap/SwapDialog.tsx";
import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { MainAction } from "#web/components/blast-ui/kit/MainAction.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { actionVerb } from "#web/components/launchpad/trade/orders/use-order-ticket.tsx";

import type { SwapPair } from "../app-home/swap/swap-dialog-model.ts";
import { SwapHost } from "../app-home/swap/SwapHost.tsx";
import type { SwapTradeEnd } from "../app-home/swap/use-swap-trading.ts";
import { CoinChip } from "../coins/CoinChip";
import type { WalletCoinView } from "../coins/coin-model.ts";
import { fetchListedTradeCoins } from "../coins/swap-client";
import { ecosystemCoinViews, tradableCoinView } from "../coins/swap-model.ts";
import { TokenPicker } from "../coins/TokenPicker";
import { useSwapPickerHoldings } from "../coins/use-wallet";
import { EMPTY_TRADE_AMOUNT } from "../trade/trade-ticket.ts";
import { PanelPage } from "./SidePanel.tsx";
import { OrderForm } from "./TradeForm.tsx";
import { ORDER_TITLES, type OrderType, type TradePageState, type TradeSide } from "./trade-page-model.ts";
import { formPair, pairOn } from "./trade-pair.ts";
import styles from "./trade-windows.module.css";

/** `pick`: the trader chooses its coin first. */
export type Ordering = Readonly<{ id: number; type: OrderType; pick: boolean }>;

/** An open swap: a new `id` is a new form. */
type Swapping = Readonly<{
  id: number; side: TradeSide; owner: string | null;
  /** The page's coin when this form was opened, or since it changed its own. */
  coin: string | null;
  /** Null until the page has read its coin. */
  pair: SwapPair | null;
}>;

/** The open swap as the page stands now: always for the page's coin, and never for a wallet that has left. */
function onPage(swap: Swapping, { coin, side, owner, amounts }: TradePageState, named: WalletCoinView | null): Swapping | null {
  if (swap.pair === null && swap.owner !== null && swap.owner !== owner) return null;
  const here = swap.coin === coin ? swap : { id: swap.id + 1, side, owner, coin, pair: null };
  return here.pair === null && named ? { ...here, pair: formPair(named, here.side, amounts) } : here;
}

/** The one window that is open: a swap, or a new limit or DCA. Its amounts are the page's, so nothing typed is lost with it. */
export function useTradeWindows({ state, coin }: Readonly<{ state: TradePageState; coin: WalletCoinView | null }>) {
  const [open, setSwap] = useState<Swapping | null>(null);
  const [ordering, setOrdering] = useState<Ordering | null>(null);
  const swap = open && onPage(open, state, coin !== null && coinKey(coin.coinType) === state.coin ? coin : null);
  if (swap !== open) setSwap(swap);
  const closeAll = () => { setSwap(null); setOrdering(null); };
  return {
    swap, ordering,
    openSwap: (side: TradeSide) => { setOrdering(null); setSwap({ id: Date.now(), side, owner: state.owner, coin: state.coin, pair: null }); },
    openOrder: (type: OrderType, pick = false) => { setSwap(null); setOrdering({ id: Date.now(), type, pick }); },
    /** The form took itself to another coin, and the page goes along. */
    followSwap: (type: string) => setSwap((now) => now && { ...now, coin: type }),
    closeSwap: () => setSwap(null),
    closeOrder: () => setOrdering(null),
    closeAll,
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
  /** A sale of the coin went through. */
  onSold: (coinType: string, digest: string | null) => void;
  /** On a computer they open in the card beside the chart, on a phone in a sheet. */
  beside?: boolean;
}>;

export function TradeWindows({ windows, onForm, onSold, ...order }: WindowProps) {
  const { beside, held, state, retry } = order;
  const { swap, closeSwap } = windows;
  const [request, setRequest] = useState<Readonly<{ id: number; pair: SwapPair }> | null>(null);
  // One request for one form: the form goes on when it changes its own coins.
  if (request?.id !== (swap?.pair ? swap.id : undefined)) setRequest(swap?.pair ? { id: swap.id, pair: swap.pair } : null);
  /** The coins of a swap that went through start empty, also when its form is left before it says so itself. The form kept them under what it traded, which for USDC against SUI is SUI. */
  const spent = ({ status, digest, inCoin, outCoin, onCurve }: SwapTradeEnd) => {
    const { type, side } = pairOn({ pay: inCoin, get: outCoin, onCurve });
    state.amounts.at(type, side).write(inCoin, EMPTY_TRADE_AMOUNT);
    if (side === "sell" && status === "traded") onSold(type, digest);
  };
  return <>
    <SwapWaits beside={beside} onClose={closeSwap} retry={retry} side={swap && !swap.pair ? swap.side : null} />
    <SwapHost amounts={state.amounts} onClose={closeSwap} onHeld={order.onHeld} onPair={(pair) => { const on = pairOn(pair); windows.followSwap(on.type); onForm(on); }} onTraded={spent} request={request}
      frame={beside ? (steps) => <PanelPage held={held} onBack={steps.view.picker ? steps.onBack : closeSwap} title={steps.view.title}><SwapPanel {...steps} head={false} takesFocus /></PanelPage> : undefined} />
    <OrderWindow {...order} onClose={windows.closeOrder} onSwap={() => windows.openSwap("buy")} ordering={windows.ordering} />
  </>;
}

/** The swap's place while the page reads its coin, or says that it could not. */
function SwapWaits({ side, beside, retry, onClose }: Pick<WindowProps, "beside" | "retry"> & Readonly<{ side: TradeSide | null; onClose: () => void }>) {
  const title = side === "sell" ? "Sell" : "Buy";
  const waits = <CoinWaits retry={retry} verb={title} />;
  if (beside) return side && <PanelPage docked onBack={onClose} title={title}>{waits}</PanelPage>;
  return <KitWindow onOpenChange={(open) => { if (!open) onClose(); }} open={side !== null}><KitWindowPopup title={title}>{waits}</KitWindowPopup></KitWindow>;
}

/** The window's button until its coin is known. */
function CoinWaits({ verb, retry }: Readonly<{ verb: string; retry: WindowProps["retry"] }>) {
  return <TradeDock docked>
    <MainAction block={retry ? { reason: "This coin couldn’t load. Try again", fix: () => void retry() } : null} onPress={() => undefined} verb={verb} waiting="Reading the coin" />
  </TradeDock>;
}

type OrderWindowProps = Omit<WindowProps, "windows" | "onForm" | "onSold"> & Readonly<{ ordering: Ordering | null; onClose: () => void; onSwap: () => void }>;

const NAMED_TITLES = { ...ORDER_TITLES, limit: ORDER_TITLES.limit.toLowerCase() };

/** Beside the chart the form has no coin line of its own, so its name says which coin it is for. */
function orderTitle(type: OrderType, coin: WalletCoinView | null) {
  return coin ? `${coin.symbol} ${NAMED_TITLES[type]}` : ORDER_TITLES[type];
}

/** The order's coin and its market cap. Beside the chart its header says both. */
function OrderCoin({ coin, price, held, onPick }: Readonly<{ coin: WalletCoinView; price: ReactNode; held: boolean; onPick: () => void }>) {
  return <div className={styles.coin}>{price}<CoinChip aria-haspopup="dialog" aria-label={`${coin.symbol}. Change coin`} coin={coin} disabled={held} onClick={onPick} /></div>;
}

/** The last order asked for, and whether its coin is being picked. With no coin yet (`none`), the first step is to pick one. */
function useOrderSteps(ordering: Ordering | null, none: boolean) {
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
  return {
    shown, first, setPicking, list: picking || none,
    back: picking && !first && !none ? () => setPicking(false) : undefined,
    onPicked: () => { setPicking(false); setFirst(false); },
  } as const;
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
  const { shown, first, setPicking, onPicked, list, back } = useOrderSteps(ordering, state.coin === null);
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
