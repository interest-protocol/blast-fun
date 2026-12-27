"use client";

import { useState, type ComponentProps, type ReactNode } from "react";

import { TradeDock } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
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
import { OrderForm } from "./TradeForm.tsx";
import { ORDER_TITLES, type OrderType, type TradePageState, type TradeSide } from "./trade-page-model.ts";
import { formPair, pairOn } from "./trade-pair.ts";
import styles from "./trade-windows.module.css";

/** `pick`: the trader chooses its coin first. */
export type Ordering = Readonly<{ id: number; type: OrderType; pick: boolean }>;

/** What opens over the page: a swap, a limit or a DCA, each on the page's coin. */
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
    openSwap: (side: TradeSide) => { setOrdering(null); setAsked({ id: Date.now(), side, coin: state.coin, owner: state.owner }); },
    openOrder: (type: OrderType, pick = false) => { setAsked(null); setOrdering({ id: Date.now(), type, pick }); },
    closeSwap: () => setSwap(null),
    closeOrder: () => setOrdering(null),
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
}>;

export function TradeWindows({ windows, onForm, ...order }: WindowProps) {
  return <>
    <SwapHost amounts={order.state.amounts} onClose={windows.closeSwap} onHeld={order.onHeld} onPair={(pair) => onForm(pairOn(pair))} request={windows.swap} />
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

/** A new limit or DCA. It stays while the wallet has the press, so an order on its way is never out of sight. */
function OrderWindow({ ordering, state, coin, price, holdings, held, onCoin, onClose, ...form }: OrderWindowProps) {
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
  const { amountsHidden } = useShellPrefs();
  const listHoldings = useSwapPickerHoldings();
  // With no coin yet, the first step is to pick one.
  const list = picking || state.coin === null;
  const back = picking && !first && state.coin !== null ? () => setPicking(false) : undefined;
  return <KitWindow onOpenChange={(open) => { if (!open && !held) onClose(); }} open={ordering !== null}>
    <KitWindowPopup className={list ? undefined : styles.order} onBack={back} title={list ? "Select coin" : ORDER_TITLES[shown.type]}>
      {list ? <div className={styles.picker}>
        <TokenPicker catalogCoins={ecosystemCoinViews()} current={coin} hidden={amountsHidden} listCoins={listCoins} listHoldings={listHoldings} pins={[]} wallet={holdings}
          onPick={(picked) => { onCoin(picked); setPicking(false); setFirst(false); }} />
      </div> : coin === null ? <CoinWaits retry={form.retry} verb={actionVerb(shown.type, state.side)} /> : null}
      {/* Behind the list the form keeps everything typed in it, for a trader who comes back without another coin. */}
      {coin === null || first ? null : <div className={list ? styles.behind : styles.front}>
        <div className={styles.coin}>{price}<CoinChip aria-haspopup="dialog" aria-label={`${coin.symbol}. Change coin`} coin={coin} disabled={held} onClick={() => setPicking(true)} /></div>
        <OrderForm {...form} amounts={state.amounts} coin={coin} key={`${state.session}:${shown.id}`} side={state.side} type={shown.type} />
      </div>}
    </KitWindowPopup>
  </KitWindow>;
}
