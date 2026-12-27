"use client";

import clsx from "clsx";
import { use, useEffect, useEffectEvent, useState } from "react";

import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { CoinPositionProvider } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { usePublishHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import { shortcutBlocked } from "#web/components/blast-ui/nav.ts";
import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";
import type { WalletTab } from "#web/components/blast-ui/blocks/home/wallet/wallet-icons.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { CoinTradeSignerProvider } from "#web/components/launchpad/trade/CoinTradeSignerProvider.tsx";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import { usePublishHeldBalance } from "#web/components/launchpad/trade/held-balance.tsx";
import { useOpenOrders } from "#web/components/launchpad/trade/orders/use-orders.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";

import { closeWallet, openWallet } from "../app-home/wallet";
import { portfolioCoinViews } from "../app-home/swap/swap-dialog-model.ts";
import { useHomeTradingPortfolio } from "../app-home/use-trading-portfolio.ts";
import { ActiveWalletAlone } from "../bonding/active-wallet-alone.ts";
import type { WalletCoinView } from "../coins/coin-model.ts";
import { presaleOf } from "../coins/pay-route.ts";
import { useWalletCoinBalance, type WalletCoinBalance } from "../coins/use-wallet-coin-balance.ts";
import { useShellMoney } from "../ShellDesktopHeader.tsx";
import { useOpenSignIn, useSocialViewer } from "../SignInGate.tsx";
import { useAccountSwitchPending } from "../use-header-account-state.ts";
import { alertsOf, type BoardItem, canOpen, chosenItem, steppedItem } from "./board-model.ts";
import { BoardDetail } from "./BoardDetail.tsx";
import { BoardTable, useShownItems } from "./BoardTable.tsx";
import { type CoinSwitch, CoinSwitchContext, type OwnCoin } from "./coin-switch.ts";
import { PhoneBoard, type PhoneSheet } from "./PhoneBoard.tsx";
import { TradeMarketCard, TradeMarketPrice } from "./TradeMarketCard.tsx";
import { marketView, type MarketView } from "./trade-market-view.ts";
import type { OrderType, TradePageState, TradeSide } from "./trade-page-model.ts";
import styles from "./trade-page.module.css";
import { TradeWindows, useTradeWindows } from "./TradeWindows.tsx";
import { SideCard, SideWallet, useSideWallet } from "./SidePanel.tsx";
import { MoneyLine, useBoardPositions } from "./TradeWallet.tsx";
import { type Board, openingCoins, useBoard } from "./use-board.ts";
import { useTradeCoin } from "./use-trade-coin.ts";
import { useTradeMarket } from "./use-trade-market.ts";
import { useOpenedTradePage } from "./use-trade-page.ts";

type PageProps = Readonly<{ trading: boolean; expected: ExpectedDeployment | null }>;

/** `/trade`, the Portfolio page: everything the wallet has in one place, and the chart of the one thing it is on. */
export function TradePage(props: PageProps) {
  // Limits and DCA sign through a wallet session, as on a coin's page; the shell's setup names the chain.
  const setup = use(CurveTradeSetupContext);
  // The provider says orders have a place here, so the coin's price is shared with them.
  if (setup?.availability.status !== "available") return <CoinPositionProvider><TradeScreen {...props} closed /></CoinPositionProvider>;
  const { availability: { config }, connection: { nonce, privyAppId } } = setup;
  return <CoinTradeSignerProvider network={config.network} nonce={nonce} privyAppId={privyAppId}>
    <CoinPositionProvider><TradeScreen {...props} closed={false} /></CoinPositionProvider>
  </CoinTradeSignerProvider>;
}

/** The wallet, the coin the page is on, and the item of the board that is about it. */
function useTradeScreen({ trading, expected }: PageProps) {
  const { signedIn, sessionPending } = useSocialViewer();
  const guest = !signedIn && !sessionPending;
  const switching = useAccountSwitchPending();
  const { portfolio, money, dock } = useShellMoney(trading, true);
  usePublishHeaderExtras({ buy: null, money, dock });
  const address = signedIn && !switching ? portfolio.address : undefined;
  const orders = useOpenOrders(address ?? null);

  const [held, setHeld] = useState(false);
  const page = useOpenedTradePage({ owner: guest ? null : address, held, board: guest ? null : address ? openingCoins(orders, portfolio) : undefined });
  const { state } = page;

  // The coin a window went to: no list on the page has to know it.
  const [named, setNamed] = useState<WalletCoinView | null>(null);
  const holdings = portfolioCoinViews(useHomeTradingPortfolio(true));
  const { coin, retry: retryCoin } = useTradeCoin(state.coin, named ? [named, ...holdings] : holdings);
  const { read: market, onMoved } = useTradeMarket(state.coin, expected, presaleOf(coin) !== null);
  const view = state.coin !== null && market.data ? marketView(state.coin, market.data) : undefined;
  const retry = retryCoin ?? (market.isError && !market.data ? () => void market.refetch() : null);

  const board = useBoard({ orders, portfolio, switching, charted: state.coin });
  const table = useShownItems(board);
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = chosenItem(board.items, picked, state.coin);
  const pick = (item: BoardItem) => {
    if (held) return;
    setPicked(item.id);
    page.openCoin(item.coinType);
  };
  const step = (by: 1 | -1) => {
    const next = steppedItem(table.shown, chosen, by);
    if (next) pick(next);
  };
  const goTo = (type: string, coin: WalletCoinView | null, side: TradeSide) => {
    if (held) return;
    if (coin) setNamed(coin);
    setPicked(null);
    page.open(type, side);
  };
  return { guest, address, switching, portfolio, orders, held, setHeld, page, state, setNamed, holdings, coin, view, retry, onMoved, board, table, chosen, live: board.items.some(({ id }) => id === picked), pick, step, goTo };
}

/** What the wallet has in each coin, for the list the coin's name opens: the most money first, as on the board. */
function ownCoins(board: Board): readonly OwnCoin[] {
  const types = [...new Set(board.items.filter(canOpen).map(({ coinType }) => coinType))];
  return types.map((type) => {
    const about = board.items.filter(({ coinType }) => coinType === type);
    const own = about.find(({ order }) => order === null);
    return { ...board.coinOf(type), price: board.usdOf(type), usd: own ? board.valueOf(own) : null, held: own !== undefined, orders: about.filter(({ order }) => order).length };
  });
}

/** The site's own ways to Swap lead to the page's form, so there is never a second one: its key, the header's portfolio and a cash row there, which sells that coin. */
function useSiteSwap({ held, signIn, preview, open, sell }: Readonly<{ held: boolean; /** For a guest. */ signIn: (() => void) | null; /** A phone shows a guest the form first. */ preview: boolean; open: () => void; sell: (cash: string) => void }>) {
  const swap = (act: () => void) => { if (!held) act(); };
  useShellAction("openHomeSwap", (cash) => swap(signIn && !preview ? signIn : cash ? () => sell(cash) : open));
  useShellAction("openSwapByKey", () => swap(signIn ?? open));
}

/**
 * The form in the card beside the chart, and the layout around it. A form keeps the layout it was opened in: drawn again
 * for the other one it would forget that its order is with the wallet. `kept`: the wide one in a narrow window.
 */
function useOpenForm({ swap, ordering }: ReturnType<typeof useTradeWindows>, held: boolean) {
  const tab = useSideWallet();
  const form = tab ?? (swap ? "swap" : ordering ? "order" : null);
  const narrow = usePhoneLayout();
  const [phone, setPhone] = useState(narrow);
  if (phone !== narrow && form === null && !held) setPhone(narrow);
  return { tab, form, phone, kept: narrow && !phone };
}

function TradeScreen({ closed, ...props }: PageProps & Readonly<{ /** No order can be signed here. */ closed: boolean }>) {
  const { expected } = props;
  const screen = useTradeScreen(props);
  const { guest, address, switching, portfolio, orders, held, page, state, coin, view, retry, onMoved, board, chosen, pick } = screen;
  const signIn = useOpenSignIn();
  const { positions, notice } = useBoardPositions({ portfolio, switching });
  const now = useClock();
  const { hidden } = portfolio;
  const [sheet, setSheet] = useState<PhoneSheet>(null);
  const [listed, setListed] = useState(false);

  const windows = useTradeWindows({ state, coin });
  const { tab, form, phone, kept } = useOpenForm(windows, held);
  const balances = useOrderBalances(windows.ordering !== null, state, view, address);
  // Every way to move money has one place: the card beside the chart, or on a phone a sheet.
  const onWallet = (next: WalletTab) => openWallet(next, phone ? "sheet" : "page");
  useShellAction("openDeposit", () => onWallet("deposit"));
  const leaveWallet = () => closeWallet("page");
  const openSwap = (side: TradeSide) => { leaveWallet(); page.openSide(side); windows.openSwap(side); };
  useSiteSwap({
    held, signIn: guest ? signIn : null, preview: phone, open: () => openSwap("buy"),
    sell: (cash) => { leaveWallet(); screen.goTo(coinKey(cash) ?? cash, null, "sell"); windows.openSwap("sell"); },
  });
  /** Another item is looked at, so its card takes the form's place. What was typed stays with its coin. */
  const show = (act: () => void) => { if (held) return; leaveWallet(); windows.closeAll(); act(); };
  const signed = <T extends unknown[]>(act: (...args: T) => void) => (...args: T) => { if (guest) signIn(); else act(...args); };
  const detail = {
    held, address, item: chosen, coinType: state.coin, telling: { board, positions, now, hidden }, onStep: (by: 1 | -1) => show(() => screen.step(by)), onBridge: () => onWallet("bridge"),
    onOrder: signed((type: OrderType) => { leaveWallet(); windows.openOrder(type); }), onSwap: signed(() => openSwap("buy")), onBuy: () => openSwap("buy"),
    onSell: () => openSwap("sell"),
  };
  const table = {
    view: screen.table, board, positions, notice, now, hidden, guest, address, chosen, onPick: (item: BoardItem) => show(() => pick(item)), retryOrders: () => orders.refetch(), retryCoins: portfolio.retryHoldings,
  };
  const coinSwitch: CoinSwitch = {
    listed, onListed: setListed, own: guest ? [] : ownCoins(board), current: state.coin, hidden, held, onOpen: phone && !guest ? () => setSheet("coins") : null,
    onPick: (type, view) => {
      // An open form goes along to the new coin. One the wallet has none of can only be bought.
      const side = form && detail.telling.positions.has(type) ? state.side : "buy";
      screen.goTo(type, view, side);
      setSheet((open) => open && "coin");
    },
  };
  // The attribute gives the chart the coin page's toolbar and its fit to the window.
  const card = <CoinSwitchContext value={coinSwitch}><div className={styles.chart} data-coin-page="trade">
    <TradeMarketCard address={address} coin={coin} expected={expected} limits={orders.data?.limit ?? undefined} nowMs={now} onMoved={onMoved} retry={retry} view={view} />
  </div></CoinSwitchContext>;

  const forms = <TradeWindows balances={balances} beside={!phone} closed={closed} coin={coin} held={held} holdings={screen.holdings} onHeld={screen.setHeld} retry={retry} state={state} view={view} windows={windows}
    onCoin={(next) => { screen.setNamed(next); page.openCoin(coinKey(next.coinType) ?? next.coinType); }}
    onForm={(on) => { screen.setNamed(on.coin); page.followForm(on.type, on.side); }}
    onSide={(side) => { if (state.coin !== null) page.followForm(state.coin, side); }}
    price={<TradeMarketPrice coin={coin} expected={expected} onMoved={onMoved} view={view} />} />;

  return <div className={styles.page} data-trade-page="">
    <div className={styles.top}>{guest ? <p className={styles.total}>Portfolio</p> : <MoneyLine alerts={alertsOf(board.items, board.orderUnits, now)} board={board} portfolio={portfolio} switching={switching}
      onWallet={onWallet} onPick={(item) => { show(() => pick(item)); if (phone && !held) setSheet("item"); }} />}</div>
    <ActiveWalletAlone value>
      {phone ? <><PhoneBoard card={card} detail={detail} live={screen.live} onSheet={setSheet} sheet={sheet} switching={coinSwitch} table={table} />{forms}</> : <div className={styles.layout} data-kept={kept || undefined}>
        <div className={clsx("k-card m", fade.surface, styles.view)}>{card}</div>
        <SideCard form={form}>
          {form ? null : <BoardDetail {...detail} shown={screen.table.shown} />}
          {tab ? <SideWallet tab={tab} /> : null}
          {/* Under the wallet's page a form keeps what is in it. */}
          <div hidden={tab !== null}>{forms}</div>
        </SideCard>
        <BoardTable {...table} />
        <StepKeys chosen={chosen?.id ?? null} onStep={detail.onStep} />
      </div>}
    </ActiveWalletAlone>
  </div>;
}

/** With the focus on the board or the card beside the chart, the arrow keys walk everything on it. Elsewhere they scroll. */
function StepKeys({ chosen, onStep }: Readonly<{ chosen: string | null; onStep: (by: 1 | -1) => void }>) {
  const press = useEffectEvent((event: KeyboardEvent) => {
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : null;
    if (by === null || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (!(event.target instanceof HTMLElement) || !event.target.closest("[data-board-keys]") || shortcutBlocked(event.target)) return;
    event.preventDefault();
    onStep(by);
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => press(event);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, []);
  // The chosen row stays in sight inside its list, and the focus goes along. The page itself never scrolls for it.
  useEffect(() => {
    const row = chosen === null ? null : document.querySelector<HTMLElement>(`[data-board-item="${CSS.escape(chosen)}"]`);
    const list = row?.parentElement;
    if (!row || !list) return;
    const [top, bottom] = [row.offsetTop - list.offsetTop, row.offsetTop - list.offsetTop + row.offsetHeight];
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    if (document.activeElement?.hasAttribute("data-board-item")) row.focus({ preventScroll: true });
  }, [chosen]);
  return null;
}

/** Half a minute is close enough for "in 5h 12m". */
function useClock() {
  const [start] = useState(Date.now);
  return useNow(start, 30_000);
}

const atomsOf = (read: WalletCoinBalance) => (read.status === "ready" ? read.atoms : null);

/** What a limit or a DCA can spend, read while its window is open. A swap reads its own two coins. */
function useOrderBalances(ordering: boolean, { coin }: TradePageState, view: MarketView | null | undefined, address: string | undefined) {
  const wanted = ordering && !!view && !view.major;
  const waiting = address === undefined;
  const meme = atomsOf(useWalletCoinBalance(address, coin ?? "", wanted, waiting));
  const quote = atomsOf(useWalletCoinBalance(address, view?.quote.coinType ?? SUI_COIN_TYPE, wanted, waiting));
  usePublishHeldBalance(coin, meme, wanted ? address : null);
  return quote === null ? null : { quote, meme };
}
