"use client";

import clsx from "clsx";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";

import { PhoneListCard } from "#web/components/blast-ui/blocks/home/phone/PhoneListCard.tsx";
import { TradeDock } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { MainAction } from "#web/components/blast-ui/kit/MainAction.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { followSwipe, UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { prefersReducedMotion, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import type { OpenOrders } from "#web/components/launchpad/trade/orders/use-orders.ts";
import { actionVerb } from "#web/components/launchpad/trade/orders/use-order-ticket.tsx";

import { suiCoin, usdcCoin } from "../app-home/swap/swap-dialog-model.ts";
import { SwapHost } from "../app-home/swap/SwapHost.tsx";
import { CoinChip } from "../coins/CoinChip";
import type { WalletCoinView } from "../coins/coin-model.ts";
import { fetchListedTradeCoins } from "../coins/swap-client";
import { ecosystemCoinViews, tradableCoinView } from "../coins/swap-model.ts";
import { TokenPicker } from "../coins/TokenPicker";
import { useSwapPickerHoldings } from "../coins/use-wallet";
import { useOpenSignIn } from "../SignInGate.tsx";
import styles from "./phone-trade.module.css";
import { ORDER_TITLES, OrderForm } from "./TradeForm.tsx";
import { TRADE_NAMES, TRADE_TYPES, type TradePageState, type TradeSide, type TradeType } from "./trade-page-model.ts";
import { formPair, pairOn } from "./trade-pair.ts";
import { FollowedCoins } from "./TradeLists.tsx";
import { WalletCoins } from "./TradeWallet.tsx";

type OrderType = Exclude<TradeType, "swap">;
/** Which orders a list shows. */
export type Showing = "open" | "past";
/** Which coins stand beside the swap form. */
export type CoinList = "portfolio" | "following";
export const COIN_LISTS = [{ value: "portfolio", label: "Portfolio" }, { value: "following", label: "Following" }] as const;

const NEW: Readonly<Record<TradeType, string>> = { swap: "Swap", limit: "New limit", dca: "New DCA" };
const KINDS = { limit: "Limit", dca: "DCA" } as const;

type PhoneTradeProps = Pick<ComponentProps<typeof OrderForm>, "view" | "retry" | "closed" | "balances"> & Omit<ComponentProps<typeof WalletCoins>, "picked" | "onPick" | "shown"> & Readonly<{
  state: TradePageState;
  coin: WalletCoinView | null;
  holdings: readonly WalletCoinView[];
  orders: OpenOrders | undefined;
  /** A press on the main button is not over. */
  nowMs: number;
  held: boolean;
  onHeld: (held: boolean) => void;
  onType: (type: TradeType) => void;
  /** Takes the page to a coin and a side. `coin`: the coin itself, when no list on the page has to know it. */
  onOpen: (coinType: string, side: TradeSide, coin?: WalletCoinView) => void;
  /** The form changed its own coin or side. */
  onForm: (on: ReturnType<typeof pairOn>) => void;
  onSide: (side: TradeSide) => void;
  /** The coin's live market cap, which an order waits for. */
  price: ReactNode;
  /** The wallet's orders of one kind. */
  ordersOf: (type: OrderType, showing: Showing) => ReactNode;
}>;

/**
 * The Trade page on a phone: the types on top, one list at a time, and one row in the thumb's reach over the shell's bar
 * with the list's switch and the main button. A swipe on the list goes to the next type. Forms come up from below.
 */
export function PhoneTrade({ state, coin, holdings, orders, held, onHeld, onType, onOpen, onForm, onSide, ordersOf, nowMs, guest, portfolio, switching, ...form }: PhoneTradeProps) {
  const { type } = state;
  const signIn = useOpenSignIn();
  const [showing, setShowing] = useState<Readonly<Record<OrderType, Showing>>>({ limit: "open", dca: "open" });
  const [coins, setCoins] = useState<CoinList>("portfolio");
  const [swap, setSwap] = useState<ComponentProps<typeof SwapHost>["request"]>(null);
  const [ordering, setOrdering] = useState<OrderType | null>(null);

  /** A pressed row whose coin the page still has to name. */
  const [asked, setAsked] = useState<Readonly<{ id: number; type: string; side: TradeSide }> | null>(null);

  const request = (id: number, of: WalletCoinView | null, side: TradeSide) => setSwap({ id, ...(of ? { pair: formPair(of, side, state.amounts) } : {}) });
  const swapOn = (of: WalletCoinView | null, side: TradeSide) => {
    setAsked(null);
    request(Date.now(), of, side);
  };
  if (asked && coin && coinKey(coin.coinType) === asked.type) {
    setAsked(null);
    request(asked.id, coin, asked.side);
  }
  // A coin you hold opens on Sell: its Buy is one press away in the window.
  const pickHolding = (coinType: string) => {
    const type = coinKey(coinType) ?? coinType;
    const isType = (one: WalletCoinView) => coinKey(one.coinType) === type;
    const mine = holdings.find(isType);
    // SUI and USDC keep their rows with nothing in them: those open on Buy.
    const side = mine || ![suiCoin(), usdcCoin()].some(isType) ? "sell" : "buy";
    onOpen(type, side);
    if (mine) swapOn(mine, side);
    else setAsked({ id: Date.now(), type, side });
  };
  const pickFollowed = (followed: WalletCoinView) => {
    onOpen(coinKey(followed.coinType) ?? followed.coinType, "buy", followed);
    swapOn(followed, "buy");
  };
  const start = () => {
    if (guest) signIn();
    else if (type === "swap") swapOn(coin, "buy");
    else setOrdering(type);
  };

  const coinList = coins === "following" ? <FollowedCoins guest={guest} nowMs={nowMs} onPick={pickFollowed} picked={null} />
    : <WalletCoins guest={guest} onPick={pickHolding} picked={null} portfolio={portfolio} shown={type === "swap"} switching={switching} />;
  const lists = type === "swap" ? <Seg aria-label="Coins shown" className={styles.lists} items={COIN_LISTS} onValueChange={setCoins} touch value={coins} />
    : <Seg aria-label={`${TRADE_NAMES[type]} orders shown`} className={styles.lists} onValueChange={(next) => setShowing({ ...showing, [type]: next })} touch
      items={[{ value: "open", label: <>Open{openCount(orders, type)}</> }, { value: "past", label: "Past" }]} value={showing[type]} />;
  const pages = TRADE_TYPES.map((id) => ({
    key: id,
    label: TRADE_NAMES[id],
    rows: id === "swap" ? coinList : ordersOf(id, showing[id]),
  }));

  return <div className={styles.page}>
    <Types onType={onType} pages={pages} type={type} />
    {/* The shell's shade rises behind this second row, as it does for Home's lanes. */}
    <div className={styles.reach} data-second-bar="" data-single={guest ? "" : undefined}>
      {guest ? null : lists}
      <KitButton block onClick={start} size="xl" variant="primary">{guest ? "Sign in" : NEW[type]}</KitButton>
    </div>
    <SwapHost amounts={state.amounts} onHeld={onHeld} onClose={() => setSwap(null)} onPair={(pair) => onForm(pairOn(pair))} request={swap} />
    <OrderWindow {...form} coin={coin} held={held} holdings={holdings} onClose={() => setOrdering(null)} onCoin={(picked) => onOpen(coinKey(picked.coinType) ?? picked.coinType, "buy", picked)}
      onHeld={onHeld} onSide={onSide} onSwap={() => { setOrdering(null); onType("swap"); swapOn(coin, "buy"); }} state={state} type={ordering} />
  </div>;
}

/** Nothing while they are read, and for limits the wallet has not signed for yet. */
function openCount(orders: OpenOrders | undefined, type: OrderType): ReactNode {
  const count = (type === "limit" ? orders?.limit : orders?.dca)?.length;
  return count ? <small className={clsx("num", styles.count)}>{count}</small> : null;
}

/** The types as tabs over their lists. The line under a tab goes with the finger that swipes the list. */
function Types({ type, onType, pages }: Readonly<{ type: TradeType; onType: (type: TradeType) => void }> & Pick<ComponentProps<typeof PhoneListCard>, "pages">) {
  const bar = useRef<HTMLDivElement>(null);
  // A press on a tab moves the line by itself, and the list follows it.
  const finger = useRef(false);
  const pick = (next: TradeType) => {
    finger.current = false;
    onType(next);
  };
  return <>
    <div className={styles.types} ref={bar} onClick={({ target }) => {
      // The tab that is open already goes to the top of its list.
      if (target instanceof Element && target.closest('[role="tab"]')?.getAttribute("aria-selected") === "true") window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "instant" : "smooth" });
    }}><UnderlineTabs label="Ways to trade" names={TRADE_NAMES} onTab={pick} tab={type} tabs={TRADE_TYPES} /></div>
    <div className={styles.lane} onPointerDownCapture={() => { finger.current = true; }}>
      <PhoneListCard flush heading={TRADE_NAMES[type]} onPage={(page) => onType(TRADE_TYPES[page]!)} onSwipe={(position) => { if (finger.current) followSwipe(bar.current, position); }}
        page={TRADE_TYPES.indexOf(type)} pages={pages} view="list" />
    </div>
  </>;
}

async function listCoins(query: string | null, signal: AbortSignal, cursor?: string | null) {
  const page = await fetchListedTradeCoins({ q: query, cursor }, signal);
  return { coins: page.coins.map(tradableCoinView), nextCursor: page.next_cursor };
}

type OrderWindowProps = Omit<ComponentProps<typeof OrderForm>, "type" | "coin" | "side" | "amounts" | "docked"> & Readonly<{
  /** The order it is for, or null when it is closed. */
  type: OrderType | null;
  state: TradePageState;
  coin: WalletCoinView | null;
  price: ReactNode;
  holdings: readonly WalletCoinView[];
  held: boolean;
  onCoin: (coin: WalletCoinView) => void;
  onClose: () => void;
}>;

/** The window's button until its coin is known. */
function CoinWaits({ verb, retry }: Readonly<{ verb: string; retry: OrderWindowProps["retry"] }>) {
  return <TradeDock docked>
    <MainAction block={retry ? { reason: "This coin couldn’t load. Try again", fix: () => void retry() } : null} onPress={() => undefined} verb={verb} waiting="Reading the coin" />
  </TradeDock>;
}

/** A new limit or DCA. It stays while the wallet has the press, so an order on its way is never out of sight. */
function OrderWindow({ type, state, coin, price, holdings, held, onCoin, onClose, ...form }: OrderWindowProps) {
  // The last one stays drawn while the window closes.
  const [shown, setShown] = useState<OrderType>("limit");
  if (type !== null && type !== shown) setShown(type);
  const [picking, setPicking] = useState(false);
  const { amountsHidden } = useShellPrefs();
  const listHoldings = useSwapPickerHoldings();
  const close = () => {
    setPicking(false);
    onClose();
  };
  // With no coin yet, the first step is to pick one.
  const list = picking || state.coin === null;
  return <KitWindow onOpenChange={(open) => { if (!open && !held) close(); }} open={type !== null}>
    <KitWindowPopup className={list ? undefined : styles.order} onBack={picking && state.coin !== null ? () => setPicking(false) : undefined} title={list ? "Select coin" : ORDER_TITLES[shown]}>
      {list ? <div className={styles.picker}>
        <TokenPicker catalogCoins={ecosystemCoinViews()} current={coin} hidden={amountsHidden} listCoins={listCoins} listHoldings={listHoldings} pins={[]} wallet={holdings}
          onPick={(picked) => { onCoin(picked); setPicking(false); }} />
      </div> : coin === null ? <CoinWaits retry={form.retry} verb={actionVerb(shown, state.side)} /> : <>
        <div className={styles.coin}>{price}<CoinChip aria-haspopup="dialog" aria-label={`${coin.symbol}. Change coin`} coin={coin} disabled={held} onClick={() => setPicking(true)} /></div>
        <OrderForm {...form} amounts={state.amounts} coin={coin} docked key={`${state.session}:${KINDS[shown]}`} side={state.side} type={shown} />
      </>}
    </KitWindowPopup>
  </KitWindow>;
}
