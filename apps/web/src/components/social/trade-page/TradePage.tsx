"use client";

import clsx from "clsx";
import { use, useEffect, useEffectEvent, useState } from "react";

import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { CoinPositionProvider } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { usePublishHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import { shortcutBlocked } from "#web/components/blast-ui/nav.ts";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { CoinTradeSignerProvider } from "#web/components/launchpad/trade/CoinTradeSignerProvider.tsx";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import { usePublishHeldBalance } from "#web/components/launchpad/trade/held-balance.tsx";
import { useOpenOrders } from "#web/components/launchpad/trade/orders/use-orders.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";

import { portfolioCoinViews } from "../app-home/swap/swap-dialog-model.ts";
import { useHomeTradingPortfolio } from "../app-home/use-trading-portfolio.ts";
import { ActiveWalletAlone } from "../bonding/active-wallet-alone.ts";
import type { WalletCoinView } from "../coins/coin-model.ts";
import { presaleOf } from "../coins/pay-route.ts";
import { useWalletCoinBalance, type WalletCoinBalance } from "../coins/use-wallet-coin-balance.ts";
import { useShellMoney } from "../ShellDesktopHeader.tsx";
import { useOpenSignIn, useSocialViewer } from "../SignInGate.tsx";
import { useAccountSwitchPending } from "../use-header-account-state.ts";
import { type BoardItem, chosenItem, steppedItem } from "./board-model.ts";
import { BoardDetail } from "./BoardDetail.tsx";
import { BoardLists } from "./BoardLists.tsx";
import { PhoneBoard } from "./PhoneBoard.tsx";
import { TradeMarketCard, TradeMarketPrice } from "./TradeMarketCard.tsx";
import { marketView, type MarketView } from "./trade-market-view.ts";
import type { OrderType, TradePageState } from "./trade-page-model.ts";
import styles from "./trade-page.module.css";
import { TradeWindows, useTradeWindows } from "./TradeWindows.tsx";
import { MoneyLine, useBoardPositions } from "./TradeWallet.tsx";
import { openingCoins, useBoard } from "./use-board.ts";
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

function TradeScreen({ trading, expected, closed }: PageProps & Readonly<{ /** No order can be signed here. */ closed: boolean }>) {
  const { signedIn, sessionPending } = useSocialViewer();
  const guest = !signedIn && !sessionPending;
  const signIn = useOpenSignIn();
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
  const { positions, notice } = useBoardPositions({ portfolio, switching });
  const now = useClock();
  const { hidden } = portfolio;
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = chosenItem(board.lists, picked, state.coin);
  const pick = (item: BoardItem) => {
    if (held) return;
    setPicked(item.id);
    page.openCoin(item.coinType);
  };
  const step = (by: 1 | -1) => {
    const next = steppedItem(board.lists, chosen, by);
    if (next) pick(next);
  };

  const windows = useTradeWindows({ state, coin });
  const balances = useOrderBalances(windows.ordering !== null, state, view, address);
  const newOrder = (type: OrderType, pick = false) => { if (guest) signIn(); else windows.openOrder(type, pick); };
  const actions = {
    held, onOrder: newOrder,
    onSwap: () => { if (guest) signIn(); else windows.openSwap("buy"); },
    onSell: () => { page.openSide("sell"); windows.openSwap("sell"); },
  };
  const lists = {
    board, positions, notice, now, hidden, guest, address, chosen, onPick: pick, onNew: (type: OrderType) => newOrder(type, true),
    retryOrders: () => orders.refetch(), retryCoins: portfolio.retryHoldings,
  };
  const card = <div className={clsx("k-card m", fade.surface, styles.chart)} data-coin-page="trade">
    {/* The attribute gives the chart the coin page's toolbar and its fit to the window. */}
    <TradeMarketCard address={address} coin={coin} expected={expected} limits={orders.data?.limit ?? undefined} nowMs={now} onMoved={onMoved} retry={retry} view={view} />
  </div>;
  const phone = usePhoneLayout();

  return <div className={styles.page} data-trade-page="">
    <div className={styles.top}>{guest ? <p className={styles.total}>Portfolio</p> : <MoneyLine orders={orders.data} ordersFailed={orders.isError} portfolio={portfolio} switching={switching} />}</div>
    <ActiveWalletAlone value>
      {phone ? <PhoneBoard {...lists} {...actions} card={card} /> : <div className={styles.layout}>
        <div className={styles.view}>{card}</div>
        <BoardDetail {...actions} address={address} coinType={state.coin} item={chosen} onStep={step} telling={{ board, positions, now, hidden }} />
        <BoardLists {...lists} />
        <StepKeys chosen={chosen?.id ?? null} onStep={step} />
      </div>}
    </ActiveWalletAlone>
    <TradeWindows balances={balances} closed={closed} coin={coin} held={held} holdings={holdings} onHeld={setHeld} retry={retry} state={state} view={view} windows={windows}
      onCoin={(next) => { setNamed(next); page.openCoin(coinKey(next.coinType) ?? next.coinType); }}
      onForm={(on) => { setNamed(on.coin); page.followForm(on.type, on.side); }}
      onSide={(side) => { if (state.coin !== null) page.followForm(state.coin, side); }}
      price={<TradeMarketPrice coin={coin} expected={expected} onMoved={onMoved} view={view} />} />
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
