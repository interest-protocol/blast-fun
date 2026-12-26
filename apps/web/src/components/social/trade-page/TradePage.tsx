"use client";

import clsx from "clsx";
import { lazy, Suspense, use, useRef, useState, useSyncExternalStore, type ComponentProps, type ComponentType } from "react";
import { flushSync } from "react-dom";

import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { CoinPositionProvider, CoinPositionSlot, PositionActions } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { usePublishHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import { ClockIcon, SwapIcon, TrendIcon } from "#web/components/blast-ui/Icons.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { CoinTradeSignerProvider } from "#web/components/launchpad/trade/CoinTradeSignerProvider.tsx";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import { usePublishHeldBalance } from "#web/components/launchpad/trade/held-balance.tsx";
import { OrdersFrame } from "#web/components/launchpad/trade/orders/OrdersFrame.tsx";
import { useOpenOrders, type OpenOrders } from "#web/components/launchpad/trade/orders/use-orders.ts";
import { mediaStore } from "#web/components/ui-libraries/browser-prefs.ts";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";

import { portfolioCoinViews } from "../app-home/swap/swap-dialog-model.ts";
import { useHomeTradingPortfolio } from "../app-home/use-trading-portfolio.ts";
import { ActiveWalletAlone } from "../bonding/HolderLine.tsx";
import type { WalletCoinView } from "../coins/coin-model.ts";
import { presaleOf } from "../coins/pay-route.ts";
import { useWalletCoinBalance, type WalletCoinBalance } from "../coins/use-wallet-coin-balance.ts";
import { useShellMoney } from "../ShellDesktopHeader.tsx";
import { useSocialViewer } from "../SignInGate.tsx";
import { useAccountSwitchPending } from "../use-header-account-state.ts";
import { COIN_LISTS, PhoneTrade, type CoinList, type Showing } from "./PhoneTrade.tsx";
import { TradeForm } from "./TradeForm.tsx";
import { FollowedCoins, WalletTrades } from "./TradeLists.tsx";
import { TradeMarketCard, TradeMarketPrice } from "./TradeMarketCard.tsx";
import { marketView, type MarketView } from "./trade-market-view.ts";
import { dearestFirst, typeNote } from "./trade-money.ts";
import { TRADE_NAMES, TRADE_TYPES, type TradePageState, type TradeSide, type TradeType } from "./trade-page-model.ts";
import styles from "./trade-page.module.css";
import { MoneyLine, Panel, SignInToSee, WalletCoins, type TradePortfolio } from "./TradeWallet.tsx";
import { useTradeCoin } from "./use-trade-coin.ts";
import { useTradeMarket } from "./use-trade-market.ts";
import { useOpeningCoin, useTradePage } from "./use-trade-page.ts";

const OrderBook = lazy(() => import("#web/components/launchpad/trade/orders/OrderBook.tsx"));

type PageProps = Readonly<{ trading: boolean; expected: ExpectedDeployment | null }>;

/** `/trade`: one coin, one form at a time, and the wallet they work on. */
export function TradePage(props: PageProps) {
  // Limits and DCA sign through a wallet session, as on a coin's page; the shell's setup names the chain.
  const setup = use(CurveTradeSetupContext);
  if (setup?.availability.status !== "available") return <TradeScreen {...props} closed />;
  const { availability: { config }, connection: { nonce, privyAppId } } = setup;
  return <CoinTradeSignerProvider network={config.network} nonce={nonce} privyAppId={privyAppId}><TradeScreen {...props} closed={false} /></CoinTradeSignerProvider>;
}

/** A page whose address names no coin starts on one the wallet holds. */
function useStart({ state, start }: Pick<ReturnType<typeof useTradePage>, "state" | "start">, held: Parameters<typeof useOpeningCoin>[1]) {
  const opening = useOpeningCoin(state.coin === null, held);
  if (state.coin === null && opening !== null) start(opening);
}

function TradeScreen({ trading, expected, closed }: PageProps & Readonly<{ /** No order can be signed here. */ closed: boolean }>) {
  const { signedIn, sessionPending } = useSocialViewer();
  const guest = !signedIn && !sessionPending;
  const switching = useAccountSwitchPending();
  const { portfolio, money, dock } = useShellMoney(trading, true);
  usePublishHeaderExtras({ buy: null, money, dock });
  const address = signedIn && !switching ? portfolio.address : undefined;

  const [held, setHeld] = useState(false);
  const page = useTradePage({ owner: guest ? null : address, held });
  const { state } = page;
  useStart(page, guest ? null : heldCoins(portfolio, address !== undefined));

  // The coin the form itself went to: no list on the page has to know it.
  const [picked, setPicked] = useState<WalletCoinView | null>(null);
  const holdings = portfolioCoinViews(useHomeTradingPortfolio(true));
  const { coin, retry: retryCoin } = useTradeCoin(state.coin, picked ? [picked, ...holdings] : holdings);
  const { read: market, onMoved } = useTradeMarket(state.coin, expected, presaleOf(coin) !== null);
  const view = state.coin !== null && market.data ? marketView(state.coin, market.data) : undefined;
  const retryMarket = market.isError && !market.data ? () => void market.refetch() : null;

  const orders = useOpenOrders(address ?? null).data;
  const balances = useOrderBalances(state, view, address);
  const now = useClock();
  const pickFollowed = (followed: WalletCoinView) => {
    setPicked(followed);
    page.openCoin(coinKey(followed.coinType) ?? followed.coinType);
  };
  const phone = usePhoneLayout();
  const formProps = { balances, closed, coin, onHeld: setHeld, retry: retryCoin ?? retryMarket, state, view, onSide: (side: TradeSide) => { if (state.coin !== null) page.followForm(state.coin, side); } };
  const onForm: ComponentProps<typeof TradeForm>["onForm"] = (on) => { setPicked(on.coin); page.followForm(on.type, on.side); };

  return <div className={styles.page} data-trade-page="">
    <div className={styles.top}>{guest ? <p className={styles.total}>Trade</p> : <MoneyLine orders={orders} portfolio={portfolio} switching={switching} />}</div>
    {/* The provider says orders have a place here, so the coin's price is shared with their form. */}
    {phone ? <CoinPositionProvider><PhoneTrade {...formProps} guest={guest} nowMs={now} held={held} holdings={holdings} onForm={onForm} onType={page.pickType} orders={orders} portfolio={portfolio} switching={switching}
      onOpen={(type, side, named) => { if (named) setPicked(named); page.open(type, side); }}
      price={<TradeMarketPrice coin={coin} expected={expected} onMoved={onMoved} view={view} />}
      ordersOf={(type, showing) => <OrderList address={address} guest={guest} showing={showing} type={type} />} /></CoinPositionProvider>
    : <DesktopTrade {...formProps} address={address} expected={expected} guest={guest} nowMs={now} onCoin={page.openCoin} onFollowed={pickFollowed} onForm={onForm} onMoved={onMoved}
      onSideOpen={page.openSide} onType={page.pickType} held={held} orders={orders} portfolio={portfolio} switching={switching} />}
  </div>;
}

type DesktopProps = Omit<ComponentProps<typeof TradeForm>, "onSwap"> & Pick<ComponentProps<typeof TradeMarketCard>, "expected" | "onMoved"> & Readonly<{
  address: string | undefined; guest: boolean; held: boolean; nowMs: number;
  portfolio: TradePortfolio; switching: boolean; orders: OpenOrders | undefined;
  onType: (type: TradeType, side?: TradeSide) => void;
  onCoin: (coinType: string) => void;
  onFollowed: (coin: WalletCoinView) => void;
  /** Takes the form to a side of the coin on the page. */
  onSideOpen: (side: TradeSide) => void;
}>;

/** The portfolio has a column of its own from this width (`trade-page.module.css`). */
const columnMedia = mediaStore("(width >= 84rem)");

/** The page on a computer: the types and the wallet, the coin's chart, and the form that stands beside it. */
function DesktopTrade({ address, guest, held, nowMs, portfolio, switching, orders, expected, onMoved, onType, onCoin, onFollowed, onSideOpen, ...form }: DesktopProps) {
  const [below, setBelow] = useState<Below>("orders");
  const [coins, setCoins] = useState<CoinList>("portfolio");
  const column = useSyncExternalStore(columnMedia.subscribe, columnMedia.snapshot, () => false);
  const place = useRef<HTMLDivElement>(null);
  /** Fills the form and sends nothing. */
  const fill = (side: TradeSide) => {
    flushSync(() => onSideOpen(side));
    place.current?.querySelector("input")?.focus();
  };
  return <CoinPositionProvider><ActiveWalletAlone value><PositionActions value={<PositionButtons held={held} onFill={fill} />}>
    <div className={styles.layout} data-below={below}>
      <Types held={held} now={nowMs} onPick={onType} orders={orders} type={form.state.type} />
      <div className={styles.view}>
        {/* The attribute gives the chart the coin page's toolbar and its fit to the window. */}
        <div className={clsx("k-card m", fade.surface, styles.chart)} data-coin-page="trade">
          <TradeMarketCard coin={form.coin} expected={expected} limits={orders?.limit ?? undefined} onMoved={onMoved} retry={form.retry} view={form.view} />
        </div>
        <div className={styles.strip}><UnderlineTabs label="Lists" names={{ orders: form.state.type === "swap" ? "Trades" : "Orders", portfolio: "Portfolio" }} onTab={setBelow} panelGroup="trade-list" tab={below} tabs={BELOW} /></div>
        <div className={clsx("k-card m", fade.surface, styles.orders)} id="trade-list-orders-panel" inert={held}>
          {form.state.type === "swap" ? <Panel title="Your trades"><WalletTrades address={address} guest={guest} nowMs={nowMs} /></Panel>
            : <Orders address={address} guest={guest} onPick={(type) => onCoin(coinKey(type) ?? type)} picked={form.state.coin} type={form.state.type} />}
        </div>
      </div>
      <div className={styles.trade} ref={place}>
        <TradeForm {...form} onSwap={() => onType("swap", "buy")} />
        <CoinPositionSlot orders={false} />
      </div>
      <div className={clsx("k-card m", fade.surface, styles.portfolio)} id="trade-list-portfolio-panel" inert={held}>
        <section aria-label="Coins" className={styles.panel}>
          <Seg aria-label="Coins shown" className={styles.coinLists} items={COIN_LISTS} onValueChange={setCoins} value={coins} />
          {coins === "following" ? <FollowedCoins guest={guest} nowMs={nowMs} onPick={onFollowed} picked={form.state.coin} />
            : <WalletCoins guest={guest} onPick={onCoin} picked={form.state.coin} portfolio={portfolio} shown={column || below === "portfolio"} switching={switching} />}
        </section>
      </div>
    </div>
  </PositionActions></ActiveWalletAlone></CoinPositionProvider>;
}

/** What the wallet holds, for the coin the page opens on: undefined while it is read, null when it could not be. */
function heldCoins({ positions, coins }: TradePortfolio, known: boolean): readonly string[] | null | undefined {
  if (known && positions === "unavailable") return null;
  return known && positions !== "pending" && coins !== null ? dearestFirst(coins) : undefined;
}

/** Half a minute is close enough for "next in 4h". */
function useClock() {
  const [start] = useState(Date.now);
  return useNow(start, 30_000);
}

const atomsOf = (read: WalletCoinBalance) => (read.status === "ready" ? read.atoms : null);

/** What a limit or a DCA can spend. A swap reads its own two coins. */
function useOrderBalances({ type, coin }: TradePageState, view: MarketView | null | undefined, address: string | undefined) {
  const wanted = type !== "swap" && !!view && !view.major;
  const waiting = address === undefined;
  const meme = atomsOf(useWalletCoinBalance(address, coin ?? "", wanted, waiting));
  const quote = atomsOf(useWalletCoinBalance(address, view?.quote.coinType ?? SUI_COIN_TYPE, wanted, waiting));
  usePublishHeldBalance(coin, meme, wanted ? address : null);
  return quote === null ? null : { quote, meme };
}

const TYPE_ICONS: Readonly<Record<TradeType, ComponentType>> = { swap: SwapIcon, limit: TrendIcon, dca: ClockIcon };

/** What the form does. While the wallet has a press, the others wait. */
function Types({ type, orders, now, held, onPick }: Readonly<{
  type: TradeType; orders: OpenOrders | undefined; now: number; held: boolean; onPick: (type: TradeType) => void;
}>) {
  const notes: Readonly<Record<TradeType, string | null>> = { swap: null, limit: typeNote("Limit", orders, now), dca: typeNote("DCA", orders, now) };
  return <section aria-label="Ways to trade" className={clsx("k-card m", fade.surface, styles.types)}>
    {TRADE_TYPES.map((id) => {
      const Icon = TYPE_ICONS[id];
      return <BoardAction aria-pressed={id === type} className={styles.type} disabled={held && id !== type} key={id} onClick={() => onPick(id)} surface="plain">
        <Icon /><span>{TRADE_NAMES[id]}</span>{notes[id] ? <small className="num">{notes[id]}</small> : null}
      </BoardAction>;
    })}
  </section>;
}

function PositionButtons({ held, onFill }: Readonly<{ held: boolean; onFill: (side: TradeSide) => void }>) {
  return <div className={styles.positionActions}>
    <KitButton disabled={held} onClick={() => onFill("buy")} size="md">Buy more</KitButton>
    <KitButton disabled={held} onClick={() => onFill("sell")} size="md">Sell</KitButton>
  </div>;
}

/** With no room for the portfolio's own column, it takes turns with the orders. */
const BELOW = ["orders", "portfolio"] as const;
type Below = (typeof BELOW)[number];

const LISTS = { limit: { kind: "Limit", title: "Limit orders", what: "your limit orders" }, dca: { kind: "DCA", title: "DCA orders", what: "your DCA orders" } } as const;

/** The wallet's orders of the type in the form, for every coin. */
function Orders(props: ListProps & Required<Pick<ListProps, "onPick">>) {
  return <Panel title={LISTS[props.type].title}><OrderList {...props} /></Panel>;
}

type ListProps = Readonly<{
  type: keyof typeof LISTS; address: string | undefined; guest: boolean;
  /** A press on a row takes its coin to the chart and the form. Without it, it opens the order. */
  onPick?: (coinType: string) => void; picked?: string | null; showing?: Showing;
}>;

function OrderList({ type, address, guest, onPick, picked, showing }: ListProps) {
  const { kind, what } = LISTS[type];
  if (guest) return <SignInToSee what={what} />;
  if (!address) return <OrdersFrame />;
  return <Suspense fallback={<OrdersFrame />}><OrderBook address={address} kind={kind} onPick={onPick} picked={picked ?? undefined} showing={showing} /></Suspense>;
}
