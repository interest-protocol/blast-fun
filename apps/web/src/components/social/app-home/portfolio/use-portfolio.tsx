"use client";

import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { HeaderWalletPreview } from "#web/components/blast-ui/header-profile-preview.ts";
import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { displayPriceCoinSchema } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS, type PortfolioCoin, type SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";
import { quickBuyLabel, quickBuyTip } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { DesktopPortfolioCoin, DesktopPortfolioProps } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";
import type { PortfolioSellPct, QuickSellControl } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import type { PortfolioWalletProps } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioWallet.tsx";
import type { PayCoin } from "#web/components/blast-ui/kit/icons-coin.tsx";
import type { QuickBuyTip } from "#web/components/blast-ui/kit/QuickBuy.tsx";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";
import { showTrade, type ShownTrade } from "#web/components/blast-feel/trade-show.ts";
import { PORTFOLIO_LOADING, type HomeWallet, type PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import { mediaStore } from "#web/components/ui-libraries/browser-prefs.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { presaleIdsOf } from "../app-home-following";
import { statKey } from "../app-home-live";
import type { Positions } from "../LaunchFilters";
import { coinKey, tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { useCurveChain } from "#web/components/launchpad/trade/curve-trade-context.ts";
import { OrdersLine } from "#web/components/launchpad/trade/orders/OrdersLine.tsx";
import { MAX_PRICE_LAG_MS, type StreamPriceFrame } from "#web/components/launchpad/stream-prices.ts";
import { usePortfolioSales, type SellJob } from "./use-portfolio-sales.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { recheckFailed } from "#web/lib/query/client.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";

import { useWalletSuiName } from "../../account-wallets";
import { coinPageAnswer } from "../../coin-home/home-client.ts";
import { curveLaunchQuery } from "../../blast-mode/workspace/panels/curve-launch";
import { useTradeKit } from "../../feed-ui/shell-bridge";
import { loadPrices } from "../../trade/load-trade";
import { pressTrade } from "../../trade/trade-rounds";
import { useLastFinished } from "./use-last-finished.ts";
import { exactBalance, withinPress } from "./exact-balance.ts";
import { sellAllCoins, tickedFirst, type SellAllSource } from "./sell-all-model.ts";
import { SellAllWorth } from "./SellAllPage.tsx";
import { warmHoldings } from "./warm-holdings.ts";
import { useWalletReadFresh } from "../../bonding/use-wallet-read-fresh.ts";
import { currentWalletSync } from "../../portfolio/portfolio-model.ts";
import { portfolioQuery } from "../../queries";
import { useCaptureViewerScope, useSocialViewer } from "../../SignInGate";
import { shellPortfolioSummary } from "../../use-shell-portfolio";
import type { AccessTokenSource } from "../../viewer-state-client";
import type { Board } from "../app-home-live";
import type { LiveFigures, QuickBuy, QuickPay } from "../app-home-model";
import { cashCoinOf, balanceFigures, heldFigures, portfolioCoinOf, type Held } from "../desktop/desktop-home-model";
import type { RowBuy } from "../phone-home-model";
import { homeSlippage } from "../quick-buy-model";
import { useQuickBuyState, type QuickBuys } from "../use-home-controller";
import type { QuickBuyTap } from "../use-quick-buy";
import { alreadyTrading, notTraded, showTradeStarted } from "../trade-receipt-toast.tsx";
import { homeWallet, useHomeWalletPortfolio } from "../use-trading-portfolio";
import { useWalletView } from "../wallet/wallet-store";
import {
  boardCoin,
  boardPlan,
  heldBuy,
  liveCoin,
  liveSummary,
  nextTicks,
  NO_TICKS,
  atReadPrice,
  holdingsDemand,
  keptPlans,
  portfolioPriceCoins,
  saleKey,
  sellAtoms,
  unsold,
  walletBalances,
  outdatedFigures,
  walletUnpriced,
  withoutSubtotal,
  presaleFundsNote,
  type HeldCoins,
  type LivePrices,
  type SellPlan,
  smallHolding,
  smallTotal,
  type Ticks,
  walletReadAt,
} from "./portfolio-model";
export type PortfolioInput = Readonly<{
  /**
   * The ⚡ preset the drawer spends and the quick buys in flight. Not Home's whole controller: the
   * drawer rides the shell's header on every page, and these two are all of Home's state it ever read.
   */
  quick: QuickBuy;
  quickBuys: QuickBuys;
  /** The shared one-tap buy (`useQuickBuy(…).tap`): a holding's ⚡ is that buy. */
  tap: QuickBuyTap;
  /**
   * The screen's live board (`useHomeBoard`): its rows' streamed prices move the coins they list,
   * and `nowMs` is the clock a row's sale plan is read against. The clock rides with the board
   * because it is read nowhere else: a surface without one -- the shell's header drawer off Home --
   * passes null and so never has to invent a time, which on a server render would not match the
   * browser's.
   */
  board: Readonly<{ board: Board | null; figuresOf: (coin: AppHomeCoin) => LiveFigures; nowMs: number }> | null;
  /** The wallet's pay coin balances in atoms (`usePayBalances`). */
  balances: Readonly<Record<QuickPay, string>> | null;
  trading: boolean;
  /** Prefetch the active wallet holdings for the desktop board’s Sell buttons. */
  rowTrades?: boolean;
  filterPositions?: boolean;
  /** The screen's own sheet state (its P key); the hook keeps one when absent. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>;

export type Portfolio = Readonly<{
  activeWallet: HomeWallet | undefined;
  suiPrice?: number | null;
  balancesLoading: boolean;
  positions: Positions;
  positionOwner: string | null;
  /** The presale each held coin came from, by coin type. */
  positionPresales: ReadonlyMap<string, string>;
  hidden: boolean;
  /** Null until a read listed them: the summary has none to say, which is not a wallet without coins. */
  coins: readonly PortfolioCoin[] | null;
  commitments: SocialPortfolio["commitments"] | null;
  address: string | undefined;
  retryHoldings: () => void;
  holdingsMessage?: string;
  /** Whether `coins` are as new as the balance, at prices that still count: not while an older read is kept, or the full one lags behind the summary. */
  holdingsCurrent: boolean;
  /** The shell's summary at live prices: the one source for the header's and the phone wallet's figures. */
  state: PortfolioSummaryState;
  /** The header's balance and its drawer; null signed out or before the read. */
  desktop: Omit<DesktopPortfolioProps, "hotkey" | "page" | "onPage" | "pageBody"> | null;
  /** The phone wallet sheet's money; null signed out or before the read. */
  phone: PortfolioWalletProps | null;
  /** The coins Sell all sells, and how; null without a wallet, its coins or trading. */
  sellAll: SellAllSource | null;
  liveMarks: readonly PortfolioCoin[];
  quickSell: (source: string | AppHomeCoin) => QuickSellControl & {
    /** What a sale can still take, in base units: the balance less the sales on their way. */
    left?: string;
  };
  /** What the viewer has of a coin, for its row in their positions. */
  heldOf: (coinType: string) => Held;
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
}>;


/**
 * How a held coin trades now: the board row when it lists the coin, else a presale's coin as its own page reads it,
 * else its curve or pool. Each read skips the cache: the coin may have moved to its pool moments ago.
 */
export async function readPlan(client: ReturnType<typeof useAppQueryClient>, board: PortfolioInput["board"], coin: PortfolioCoin): Promise<SellPlan> {
  const row = board ? boardCoin(board.board, coin.coin_type, coinKey) : null;
  if (row && board) return boardPlan(row, board.nowMs);
  if (coin.presale_id) {
    const sale = (await coinPageAnswer(client, { coinType: coin.coin_type, presaleId: coin.presale_id }, true))?.coins[0];
    if (!sale) throw new Error("The presale could not be read.");
    return boardPlan(sale, Date.now());
  }
  if (indexedPoolCoin(coin.coin_type)) return { route: "swap" };
  const launchId = await client.fetchQuery({ ...curveLaunchQuery(client, { chain: "sui", network: "mainnet", coin_type: coin.coin_type, presale_id: null }), staleTime: 0 });
  if (!launchId) return { route: "swap" };
  return { route: "curve", launchId };
}

const PortfolioOrders = lazy(() => import("#web/components/launchpad/trade/orders/OrderBook.tsx"));

/** The way to the wallet's orders, there before their code is. */
export function portfolioOrders(owner: boolean, address: string | null | undefined, hidden: boolean) {
  if (!owner || !address) return null;
  if (hidden) return <OrdersLine disabled note="Hidden" />;
  return <Suspense fallback={<OrdersLine inert />}><PortfolioOrders key={address} address={address} drawer /></Suspense>;
}

/**
 * Home's portfolio: the shell's read moved by live prices (the price stream for every held coin the
 * tab can afford, and the board's own rows), each holding's sell row signing on the shared trade
 * paths, and its ⚡ the shared one-tap buy. No polling: a sale refreshes the shell's read once.
 */
export function usePortfolio(input: PortfolioInput): Portfolio {
  const { quick, quickBuys, tap, board, balances, trading } = input;
  const viewer = useSocialViewer();
  const kit = useTradeKit();
  const chain = useCurveChain();
  const captureViewer = useCaptureViewerScope();
  const client = useAppQueryClient();
  const { accountId, address, portfolio, shellState, summaryUpdatedAt, outdated, refresh, retryHoldings, holdingsMessage } = useHomeWalletPortfolio(true, input.rowTrades);
  const name = useWalletSuiName(address);
  const activeWallet = homeWallet(address, name);
  const owner = accountId && address ? saleKey(accountId, address) : null;
  const { isOwner, reconcile, reserve, busy, endPress, pendingSale, spent, recheckPendingSale, onSettled, bindOwner, bindReplan } = usePortfolioSales();
  useLayoutEffect(() => bindOwner(owner), [bindOwner, owner]);
  const { amountsHidden: hidden } = useShellPrefs();
  const signedIn = viewer.signedIn;
  const [ownOpen, setOwnOpen] = useState(false);
  const open = input.open ?? ownOpen;
  const buys = useQuickBuyState(quickBuys, open);
  const rowTrades = input.rowTrades === true && (!portfolio || portfolio.wallet_sync?.status === "ready");
  const { state, coins, readCoins, holdingsCurrent, expired, suiPrice, holdingsReady, confirmed, holdingsPending, positions, liveMarks, holdingsError, snapshot, readAt, walletAt } = usePortfolioFigures({
    portfolio, shellState, summaryUpdatedAt, outdated, address, open, rowTrades, filterPositions: input.filterPositions === true, board, token: viewer.getAccessToken, readAgain: retryHoldings,
  });
  useEffect(() => {
    if (owner && holdingsReady && snapshot && spent.size) reconcile(owner, snapshot, readAt);
  }, [holdingsReady, owner, readAt, reconcile, snapshot, spent]);
  const positionPresales = useMemo(() => presaleIdsOf(snapshot ?? []), [snapshot]);
  const ticks = useTicks(state, coins);

  const { onOpenChange } = input;
  const setOpen = useCallback((next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  }, [onOpenChange]);

  const [plans, setPlans] = useState<ReadonlyMap<string, SellPlan>>(() => new Map());

  const planOf = (coin: PortfolioCoin) => readPlan(client, board, coin);

  const keepPlan = (coin: PortfolioCoin, plan: SellPlan) => setPlans((current) => keptPlans(current, coin.coin_type, plan));

  const resolve = async (coin: PortfolioCoin): Promise<SellPlan> => {
    const known = plans.get(coin.coin_type);
    if (known) return known;
    try {
      const plan = await planOf(coin);
      keepPlan(coin, plan);
      return plan;
    } catch {
      return { route: "none", why: `Could not read the ${coin.symbol} market. Try again.` };
    }
  };

  const holdingsByType = useMemo(() => new Map(coins?.map((coin) => [coinKey(coin.coin_type) ?? coin.coin_type, coin])), [coins]);
  const listed = (key: string) => holdingsByType.get(coinKey(key) ?? key) ?? null;
  // Sell follows the last finished read. A refresh on its way is no news about the position.
  const confirmedByType = useMemo(() => new Map(confirmed?.map((coin) => [coinKey(coin.coin_type) ?? coin.coin_type, coin])), [confirmed]);
  const held = (key: string) => confirmedByType.get(coinKey(key) ?? key) ?? null;

  /** The plan a sale uses now: the live board row when it lists the coin (it may have graduated since), else the cached read. */
  const planNow = (coin: PortfolioCoin, source?: AppHomeCoin): SellPlan | undefined => {
    const row = boardCoin(board?.board, coin.coin_type, coinKey, source);
    if (row && board) return boardPlan(row, board.nowMs);
    return plans.get(coin.coin_type) ?? (!coin.presale_id && indexedPoolCoin(coin.coin_type) ? { route: "swap" } : undefined);
  };

  // A failed sale may mean an off-board coin left its curve: read its plan again, keeping the old one until the new lands.
  useEffect(() => {
    return bindReplan((key) => {
      const coin = listed(key);
      if (!coin || boardCoin(board?.board, coin.coin_type, coinKey)) return;
      void planOf(coin).then((plan) => keepPlan(coin, plan), () => undefined);
    });
  });

  const onSell = async (key: string, pct: PortfolioSellPct, source?: AppHomeCoin) => {
    const coin = held(key) ?? listed(key);
    if (!coin || !owner || !address || !trading || typeof coin.decimals !== "number") return;
    const { decimals } = coin;
    const scopedKey = saleKey(owner, key);
    if (!held(key) && !pendingSale(scopedKey)) return;
    if (!reserve(scopedKey)) return alreadyTrading("sell", coin.symbol);
    const sameViewer = captureViewer();
    const isCurrentViewer = () => sameViewer() && isOwner(owner);
    const pending = pendingSale(scopedKey);
    if (pending) return recheckPendingSale(scopedKey, isCurrentViewer, pending);
    const shown: ShownTrade = { side: "sell", coin: coinKey(coin.coin_type) ?? coin.coin_type, symbol: coin.symbol, wallet: address, amount: `${pct}%`, into: sellOut, iconUrl: coin.icon_url };
    const show = showTrade(shown);
    const toast = showTradeStarted({ coin: { coinType: coin.coin_type, symbol: coin.symbol, iconUrl: coin.icon_url }, side: "sell", share: `${pct}%` }, isCurrentViewer);
    const stop = (why: string) => {
      const freeButton = endPress(scopedKey);
      const free = () => {
        freeButton();
        show("failed", why);
      };
      if (isCurrentViewer()) return showToast(notTraded("sell", coin.symbol, why), { tone: "neutral", id: toast, onShown: free });
      dismissToast(toast);
      free();
    };
    if (!kit) return stop("Nothing was sent. Try again.");
    // The button stands on the last finished read. The amount never does.
    // It is read last, so a trade that lands while the route resolves is counted.
    const readSale = async () => {
      const plan = planNow(coin, source) ?? await resolve(coin);
      if (plan.route === "none") return { plan, from: "0" };
      const from = await exactBalance(client, viewer.getAccessToken ?? noToken, captureViewer, address, coin.coin_type);
      return from === null ? null : { plan, from };
    };
    /** What this press sells; null with the reason it sells nothing. */
    const cut = async (): Promise<SellJob | string> => {
      const sale = await withinPress(readSale());
      if (!sale) return "Could not read your balance in time. Try again.";
      const { plan, from } = sale;
      if (plan.route === "none") return plan.why;
      const left = unsold(from, spent.get(scopedKey));
      if (left === "0") {
        refresh();
        return `No ${coin.symbol} available to sell. Check your activity.`;
      }
      const atoms = sellAtoms(left, pct, coin.coin_type);
      if (!atoms) return "Amount too small to sell.";
      return {
        key, owner, isCurrentViewer, atoms, from, readAt, show, toast,
        coin: { coin_type: coin.coin_type, symbol: coin.symbol, decimals, icon_url: coin.icon_url ?? null },
        ...(plan.route === "curve" ? { launchId: plan.launchId } : {}),
        payout: quick.pay,
        slippageBps: quick.slippageBps,
      };
    };
    let job: SellJob | null = null;
    pressTrade({
      shown, kit, isCurrentViewer, turn: show,
      price: async () => {
        const [prices, sale] = await Promise.all([loadPrices(), cut()]);
        if (typeof sale === "string") return { end: { kind: "failed", message: sale } };
        job = sale;
        return prices.priceSale(kit, sale, chain);
      },
      ended: (end) => job ? onSettled(job, end) : stop("message" in end ? end.message : ""),
    });
  };

  const onBuy = (key: string) => {
    const coin = listed(key);
    if (!coin) return;
    const href = coinPagePath(coin.coin_type);
    if (!trading) return;
    const known = planNow(coin);
    // Until its route is read, a coin counts as a pool coin: the amount, the coin paid and the wallet checks are the same.
    const buy = heldBuy(coin, known ?? { route: "swap" }, quick, balances);
    if (!buy) return showToast(known?.route === "none" ? known.why : notTraded("buy", coin.symbol, "Open the coin to buy it."), { tone: "neutral" });
    const route = known ? undefined : withinPress(resolve(coin)).then((plan) => plan && heldBuy(coin, plan, quick, balances));
    tap(buy, { key, href, symbol: coin.symbol, walletAddress: address, route });
  };

  const sellOut: PayCoin = quick.pay === "sui" ? "SUI" : "USDC";
  const sellSlippagePct = homeSlippage(quick.slippageBps) / 100;
  const payoutType = coinKey(SOCIAL_TRADE_BASE_COINS[quick.pay]);

  // A row that says the same keeps its Sell from an earlier update (`sameCoin`), so a press looks up the sale as it is now.
  const newestSell = useRef(onSell);
  useLayoutEffect(() => { newestSell.current = onSell; });

  const quickSell: Portfolio["quickSell"] = source => typeof source === "string"
    ? sellControl(source) : sellControl(source.coin_type, source);

  const sellControl = (coinType: string, source?: AppHomeCoin): ReturnType<Portfolio["quickSell"]> => {
    const coin = held(coinType) ?? listed(coinType);
    const key = owner && coin ? saleKey(owner, coin.coin_type) : null;
    const pending = key !== null && Boolean(pendingSale(key));
    const left = key && coin && held(coinType) ? unsold(coin.balance, spent.get(key)) : "0";
    const available = left !== "0";
    let disabledReason: string | undefined;
    if (!owner) disabledReason = "Connect a wallet to sell";
    else if (!pending) {
      if (!holdingsReady && !held(coinType)) disabledReason = "Wallet balance unavailable";
      else if (!available) disabledReason = `You hold no ${coin?.symbol ?? source?.symbol ?? "coin"}`;
      else if (!trading || typeof coin?.decimals !== "number") disabledReason = "Quick Sell unavailable";
      else if (payoutType && coinKey(coinType) === payoutType) disabledReason = "Choose a different payout currency";
    }
    return {
      // A sale waiting on settlement keeps its Sell: a second press rechecks it and frees the reservation.
      held: available || pending,
      readAt: walletAt,
      pending,
      busy: key !== null && busy.has(key),
      disabled: disabledReason !== undefined,
      disabledReason,
      left,
      out: sellOut,
      slippagePct: sellSlippagePct,
      onSell: (pct) => { if (!disabledReason && coin) void newestSell.current(coin.coin_type, pct, source); },
    };
  };

  const coinView = (coin: PortfolioCoin): DesktopPortfolioCoin => {
    const base = portfolioCoinOf(coin, hidden);
    const mark = ticks.marks[`gain:${coin.coin_type}`];
    const plan = planNow(coin);
    const bolt = boltOf(coin, heldBuy(coin, plan ?? { route: "swap" }, quick, balances));
    // With trading off or no amount set, QuickBuy's styled tip says the button's label.
    return {
      ...base,
      ...(smallHolding(coin) ? { dust: true } : {}),
      gain: base.gain && mark ? { ...base.gain, tick: mark.tick, fx: mark.fx } : base.gain,
      buy: { ...bolt, busy: buys.busy.has(coin.coin_type), disabled: !trading || bolt.disabled, tip: trading ? bolt.tip : undefined },
      sellBusy: owner !== null && busy.has(saleKey(owner, coin.coin_type)),
      sellOut,
      sellDisabled: !trading || owner === null || (!held(coin.coin_type) && !pendingSale(saleKey(owner, coin.coin_type))),
    };
  };

  const planByType = async (coinType: string, fresh: boolean): Promise<SellPlan> => {
    const coin = listed(coinType);
    if (!coin) throw new Error("The wallet no longer lists this coin.");
    return (fresh ? undefined : planNow(coin)) ?? planOf(coin);
  };
  const knownPlan = (coinType: string) => {
    const coin = listed(coinType);
    return coin ? planNow(coin) : undefined;
  };
  const sellAll = sellAllSource({ coins, owner, address, trading, spent, readAt, quick, hidden, plan: planByType, known: knownPlan });
  const offer = sellAllOffer(sellAll, client);

  const figures = signedIn ? balanceFigures(state, hidden) : null;
  const todayMark = ticks.marks.today;
  const orders = portfolioOrders(Boolean(owner), address, hidden);
  const desktop: Portfolio["desktop"] = figures ? {
    ...figures,
    orders,
    sellSlippagePct,
    // The flash says which way it went, so hidden figures have none.
    today: figures.today && todayMark && !hidden ? { ...figures.today, tick: todayMark.tick, fx: todayMark.fx } : figures.today,
    presaleFunds: presaleFundsNote(state, hidden),
    coins: coins ? [...cashCoins(state, hidden), ...coins.map(coinView)] : null,
    smallTotal: smallTotal(coins, hidden),
    sellAll: offer,
    onSell,
    onBuy,
    open,
    onOpenChange: setOpen,
  } : null;

  const phone = signedIn ? phoneView(state, hidden, coins, figures, activeWallet, holdingsPending, orders, offer) : null;

  return {
    activeWallet,
    balancesLoading: balancesLoading(state, portfolio),
    state,
    suiPrice,
    positions,
    positionOwner: owner,
    positionPresales,
    hidden,
    address,
    coins: readCoins,
    commitments: readyCommitments(portfolio),
    liveMarks,
    retryHoldings,
    holdingsMessage: holdingsMessage ?? holdingsError,
    holdingsCurrent,
    desktop,
    phone,
    sellAll,
    quickSell,
    heldOf: (coinType) => {
      const coin = listed(coinType) ?? held(coinType);
      return heldFigures(coin, hidden, coin !== null && expired(coin));
    },
    open,
    setOpen,
    toggle: () => setOpen(!open),
  };
}

type SellAllWallet = Pick<SellAllSource, "readAt" | "hidden" | "plan" | "known"> & Pick<PortfolioInput, "quick" | "trading"> & Readonly<{
  coins: readonly PortfolioCoin[] | null;
  owner: string | null;
  address: string | undefined;
  spent: ReturnType<typeof usePortfolioSales>["spent"];
}>;

/** What Sell all sells: every coin's balance less the sales on their way. */
function sellAllSource({ coins, owner, address, trading, spent, quick, ...rest }: SellAllWallet): SellAllSource | null {
  if (!coins || !owner || !address || !trading) return null;
  return {
    ...rest, owner, address, payout: quick.pay, slippageBps: homeSlippage(quick.slippageBps),
    coins: sellAllCoins(coins, (coin) => unsold(coin.balance, spent.get(saleKey(owner, coin.coin_type)))),
  };
}

/** The Sell all button and what it says; none without a coin that starts ticked. */
function sellAllOffer(source: SellAllSource | null, client: ReturnType<typeof useAppQueryClient>): PortfolioWalletProps["sellAll"] {
  if (!source?.coins.some(tickedFirst)) return undefined;
  return {
    value: source.hidden ? null : <SellAllWorth source={source} />,
    // The figure asks for its prices once; the pointer on its way to a press brings the old ones up to date.
    onNear: () => void client.refetchQueries({ queryKey: queryKeys.me.sellAllPrices(), type: "active", stale: true }, { cancelRefetch: false }),
  };
}

function balancesLoading(state: PortfolioSummaryState, portfolio: SocialPortfolio | null) {
  // A total can still wait for its prices when the balances are in.
  return (state.status === "loading" && portfolio === null) || portfolio?.wallet_sync?.status === "syncing";
}

function readyCommitments(portfolio: SocialPortfolio | null) {
  return portfolio?.wallet_sync?.status === "ready" ? portfolio.commitments : null;
}

// The dock shows its quote wherever it stands (HomeDock.module.css). A visible quote needs SUI alone while holdings are closed.
const wideDock = mediaStore("(width > 760px)");
const noHoldingsPrices: LivePrices = new Map();

/** The newest read came without its prices. The last full one keeps the total until the next is in; without one there is no total. */
function unpricedFigures(read: PortfolioSummaryState, portfolio: SocialPortfolio | null, prices: LivePrices, full: Readonly<{ portfolio: SocialPortfolio | null; updatedAt: number; summaryUpdatedAt: number }>): PortfolioSummaryState {
  const { portfolio: holdings } = full;
  // `holdings` is the short read itself once the full one failed.
  if (!holdings || holdings === portfolio || walletUnpriced(holdings)) return withoutSubtotal(liveSummary(read, portfolio, prices, coinKey, full));
  // By itself: beside a short read that knows no price it would not count, and the part-total would be back.
  return liveSummary({ status: "ready", summary: shellPortfolioSummary(holdings, new Map()) }, holdings, prices, coinKey);
}

/** The earliest of a run of doubts about one wallet. Only a read that caught up ends the run (`settled`): an answer that is still behind takes no doubt back. */
function useDoubtedSince(at: number | null, address: string | undefined, settled: boolean): number | null {
  const [run, setRun] = useState({ address, at });
  const since = settled || run.at === null || run.address !== address ? at : Math.min(run.at, at ?? run.at);
  if (run.address !== address || run.at !== since) setRun({ address, at: since });
  return since;
}

/**
 * Whether what the wallet's last read found still says what it holds. `doubtedAt`: from when its balances are in doubt.
 * That is the read's own time once the wallet was asked again and did not answer, and otherwise when something newer
 * was first known, so that a trade's own refresh, seconds long, clears nothing. `lost`: that is longer ago than a price
 * may be old. `current`: neither the balances nor the prices counted at the read are too old.
 */
function useWalletAge(doubtedAt: number | null, readAt: number, atReadPrices: boolean, pricesAt: number | null | undefined) {
  // The server's time, or this device's when its clock is behind.
  const pricesFresh = useWalletReadFresh(atReadPrices && pricesAt != null ? Math.min(pricesAt, readAt) : null);
  const trusted = useWalletReadFresh(doubtedAt);
  const lost = doubtedAt !== null && !trusted;
  return { lost, pricesFresh, current: !lost && (!atReadPrices || pricesFresh) };
}

function usePortfolioFigures({ portfolio, shellState, summaryUpdatedAt, outdated, address, open, rowTrades, filterPositions, board, token, readAgain }: Readonly<{
  portfolio: SocialPortfolio | null;
  shellState: PortfolioSummaryState | null;
  summaryUpdatedAt: number;
  outdated: boolean;
  address: string | undefined;
  open: boolean;
  rowTrades: boolean;
  filterPositions: boolean;
  board: PortfolioInput["board"];
  token: AccessTokenSource | undefined;
  readAgain: () => void;
}>) {
  const read = useMemo<PortfolioSummaryState>(() => {
    if (shellState) return shellState;
    return portfolio ? { status: "ready", summary: shellPortfolioSummary(portfolio, new Map()) } : PORTFOLIO_LOADING;
  }, [portfolio, shellState]);
  // The phone's wallet sheet lists the same holdings as desktop Portfolio, and Sell all sells them.
  const walletView = useWalletView();
  const walletOpen = walletView === "wallet" || walletView === "sell-all";
  const unpriced = walletUnpriced(portfolio);
  const demand = holdingsDemand(open, walletOpen, rowTrades, filterPositions, unpriced);
  const { holdings, coinsRead, owned, dataUpdatedAt, heldAt, outdoneAt, holdingsReady, confirmed, holdingsPending, positions, holdingsError, walletAt } = useHoldings({ token, demand, address, summary: portfolio, summaryUpdatedAt });
  const showQuote = useSyncExternalStore(wideDock.subscribe, wideDock.snapshot, () => false);
  const streamed = usePortfolioPrices(owned, showQuote && !!address, address ? { open: open || walletOpen, run: readAgain } : undefined);
  // A standalone dock quote must never change a wallet valuation or its coverage.
  const prices = useMemo(() => owned ? boardPrices(streamed, owned, board) : noHoldingsPrices, [streamed, owned, board]);
  const state = useMemo(() => {
    if (unpriced && holdingsPending) return PORTFOLIO_LOADING;
    const full = { portfolio: holdings, updatedAt: heldAt, summaryUpdatedAt };
    const whole = unpriced ? unpricedFigures(read, portfolio, prices, full) : liveSummary(read, portfolio, prices, coinKey, full);
    return outdated || (unpriced && holdingsError) ? outdatedFigures(whole) : whole;
  }, [read, portfolio, prices, holdings, holdingsPending, holdingsError, unpriced, outdated, heldAt, summaryUpdatedAt]);
  const coins = useMemo(() => holdings?.coins?.map((coin) => liveCoin(coin, priceOf(prices, coin))) ?? null, [holdings, prices]);
  // liveCoin preserves the original reference when this asset has no stream price.
  const liveMarks = useMemo(() => coins?.filter((coin, i) => coin !== holdings?.coins?.[i]) ?? [], [coins, holdings]);
  const countsAtRead = (coin: PortfolioCoin) => atReadPrice(coin, priceOf(prices, coin));
  const atReadPrices = coins?.some(countsAtRead) ?? false;
  const { lost, pricesFresh, current } = useWalletAge(useDoubtedSince(outdated || holdingsError !== undefined ? heldAt : outdoneAt, address, holdingsReady), heldAt, atReadPrices, holdings?.prices_as_of_ms);
  useReadAgain(filterPositions && atReadPrices, dataUpdatedAt, readAgain);
  /** Its balance, or the price it came with, is too old by now to say what the coin is worth. */
  const expired = (coin: PortfolioCoin) => lost || (!pricesFresh && countsAtRead(coin));
  const suiPrice = (owned ? prices : streamed).get(coinKey(SUI_COIN_TYPE) ?? SUI_COIN_TYPE);
  return { state, coins, readCoins: coinsRead ? coins : null, holdingsCurrent: holdingsReady && current, expired, suiPrice, liveMarks, walletAt, holdingsReady, confirmed, holdingsPending, holdingsError, snapshot: holdings?.coins, readAt: dataUpdatedAt, positions: state.status === "unavailable" ? "unavailable" as const : positions };
}

/** The phone sheet once the read is in. */
function phoneView(state: PortfolioSummaryState, hidden: boolean, coins: readonly PortfolioCoin[] | null, figures: ReturnType<typeof balanceFigures>, activeWallet: HomeWallet | undefined, holdingsPending: boolean, orders: PortfolioWalletProps["orders"], sellAll: PortfolioWalletProps["sellAll"]): Portfolio["phone"] {
  if (state.status === "loading") return null;
  const move = figures?.today;
  const sign = move?.dir === "up" ? "+" : move?.dir === "down" ? "−" : "";
  if (state.status === "unavailable") return { total: null, today: null, activeWallet, balances: [], sellAll };
  return {
    // The sheet shows cents, as the desktop drawer does.
    total: figures?.total ?? null,
    hasUnpricedAssets: figures?.hasUnpricedAssets,
    outdated: figures?.outdated,
    activeWallet,
    orders,
    sellAll,
    today: move && figures?.total ? { text: `${sign}${move.amount}`, dir: move.dir } : null,
    presaleFunds: presaleFundsNote(state, hidden),
    holdingsPending,
    balances: walletBalances(state.summary, coins, hidden),
    smallTotal: smallTotal(coins, hidden),
  };
}

/**
 * The ⚡'s button, as the board draws it: the amount and the coin one tap spends ("⚡ 5 ⬡"), and
 * the words that say so in full, or why it cannot. Without an amount it is the plain "Buy" button.
 */
function boltOf(coin: PortfolioCoin, buy: RowBuy | null): Readonly<{ label: string; amount?: string; coin?: PayCoin; routed?: boolean; disabled: boolean; signs: boolean; tip?: QuickBuyTip }> {
  const name = coin.name ?? coin.symbol;
  if (!buy) return { label: `Buy ${name}`, disabled: false, signs: false };
  // One wording for every bolt on Home, so a short one says what the wallet holds here too.
  // A drawer press always buys at once (no Shift dialog here), so its tip has no Shift line.
  return { amount: buy.pill.amount, coin: buy.pill.coin, routed: !buy.pill.enough && buy.pill.routes, label: quickBuyLabel(buy.pill, name), disabled: !buy.pill.enough && !buy.pill.routes, signs: buy.pill.signs, tip: quickBuyTip(buy.pill, false) };
}

/**
 * The wallet's own SUI and USDC as sheet rows, so the sheet's rows add up to the total over them.
 * A coin you hold none of says nothing, so it stays out; the wallet sheet still lists both, as that
 * is where you go to fund them.
 */
function cashCoins(state: PortfolioSummaryState, hidden: boolean): readonly DesktopPortfolioCoin[] {
  const wallet = state.status === "ready" ? state.summary.wallet : undefined;
  if (!wallet) return [];
  return [["sui", wallet.sui] as const, ["usdc", wallet.usdc] as const]
    .filter(([, coin]) => coin.units > 0)
    .map(([pay, coin]) => cashCoinOf(pay, coin, hidden));
}

export function priceOf(prices: LivePrices, coin: PortfolioCoin): number | null | undefined {
  const type = coinKey(coin.coin_type);
  return type ? prices.get(type) : undefined;
}

const noToken = async () => null;

const behind = (portfolio: SocialPortfolio | null) => portfolio?.wallet_sync?.status === "stale";

type HoldingsInput = Readonly<{
  token: AccessTokenSource | undefined;
  demand: ReturnType<typeof holdingsDemand>;
  address: string | undefined;
  summary: SocialPortfolio | null;
  summaryUpdatedAt: number | undefined;
}>;


/**
 * The full read as it stands (`data`), and the last one that finished: it is no older than the summary. `heldAt`: when
 * that one came. `outdoneAt`: when something newer than what it says was last heard of the wallet, null while nothing is.
 */
function useFullRead({ token, demand, address, summary, summaryUpdatedAt }: HoldingsInput, wanted: boolean) {
  const client = useAppQueryClient();
  useEffect(() => {
    if (address && demand.read && summary === null) void warmHoldings(client, token ?? noToken, address);
  }, [address, client, demand.read, summary, token]);
  const catchingUp = (data: SocialPortfolio | undefined) => wanted && demand.refresh && data !== undefined && !currentWalletSync(summary, data);
  const { data, dataUpdatedAt, isError, error } = useQuery({
    ...portfolioQuery(token ?? noToken, undefined, false, address),
    // A summary refresh also enables the full read if the open sheet still has an older copy.
    enabled: (query) => wanted && (!query.state.data || query.state.dataUpdatedAt < (summaryUpdatedAt ?? 0) || catchingUp(query.state.data)),
    // The full read may still lag the summary. Retry until it catches up while the board needs it.
    refetchInterval: (query) => {
      if (query.state.status === "error") return recheckFailed(query);
      if (!catchingUp(query.state.data)) return false;
      return query.state.data?.wallet_sync?.status === "stale" ? 60_000 : 5_000;
    },
    staleTime: 0,
    retry: false,
  }, client);
  const holdingsReady = !isError && currentWalletSync(summary, data) && dataUpdatedAt >= (summaryUpdatedAt ?? 0);
  const finished = useLastFinished(holdingsReady && data?.coins ? data : null, address);
  // An answer behind the summary brings none of what `finished` holds, so it makes that no younger.
  const finishedAt = useLastFinished(holdingsReady && data?.coins ? dataUpdatedAt : null, address);
  const outdoneAt = finished && !holdingsReady ? Math.max(summaryUpdatedAt ?? 0, dataUpdatedAt) : null;
  return { data, finished, holdingsReady, dataUpdatedAt, heldAt: finishedAt ?? dataUpdatedAt, outdoneAt, isError, error };
}

/** What the Positions filter goes by: the last finished read, else what the header already knew of this wallet. */
function usePositions({ confirmed, holdings, holdingsReady, isError, summary, wanted, reading, address }: Readonly<{
  confirmed: SocialPortfolio["coins"];
  holdings: SocialPortfolio | null;
  holdingsReady: boolean;
  isError: boolean;
  summary: SocialPortfolio | null;
  wanted: boolean;
  reading: boolean;
  address: string | undefined;
}>): Positions {
  const preview = useContext(HeaderWalletPreview);
  return useMemo<Positions>(() => {
    if (confirmed) return new Set(confirmed.filter((coin) => BigInt(coin.balance) > BigInt(0)).map((coin) => statKey(coin.coin_type)));
    if (isError || behind(summary) || behind(holdings) || (summary?.wallet_sync?.status === "ready" && !wanted)) return "unavailable";
    if (!holdings && reading && address && preview?.address === address && preview.positions) {
      return new Set(preview.positions.map((type) => statKey(type)));
    }
    return holdings && holdingsReady ? "unavailable" : "pending";
  }, [confirmed, holdings, holdingsReady, isError, summary, wanted, reading, address, preview]);
}

/**
 * The shell reads the summary view, which has no coin rows at all. The portfolio sheet's rows ("In $X" and the
 * gain) and the wallet sheet's lines reuse the same full read as desktop Quick Sell.
 * `holdings` is that read, the summary if it fails (`coinsRead` says it was not that), null while it loads; `owned` is the best read there is.
 */
function useHoldings(input: HoldingsInput) {
  const { demand, address, summary } = input;
  const wanted = Boolean(address) && demand.read && summary !== null;
  const { data, finished, holdingsReady, dataUpdatedAt, heldAt, outdoneAt, isError, error } = useFullRead(input, wanted);
  // What the lists, the Positions filter and each Sell button go by. A sale's amount never does (`exactBalance`).
  const confirmed = finished?.coins ?? null;
  const loaded = data ?? (isError ? summary : null);
  const holdings = address && summary ? finished ?? loaded : null;
  const positions = usePositions({ confirmed, holdings, holdingsReady, isError, summary, wanted, reading: demand.read, address });
  const holdingsError = isError ? publicErrorMessage(error, "Positions unavailable.") : undefined;
  return { holdingsError, holdings, coinsRead: Boolean(finished ?? data), walletAt: walletReadAt(finished, data, isError), owned: demand.prices ? holdings ?? summary : null, dataUpdatedAt, heldAt, outdoneAt, holdingsReady, confirmed, holdingsPending: wanted && !holdings, positions };
}

/**
 * The stream's prices, and a board row's for a held coin the stream has none of (a curve coin, or one past the tab's
 * budget). The stream lets its own go when they age, so a row's price stands only while it is as young, and newer than the
 * wallet's read. One whose time nobody knows (a lane's) never does.
 */
export function boardPrices(streamed: LivePrices, portfolio: SocialPortfolio | null, board: PortfolioInput["board"]): LivePrices {
  if (!board?.board || !portfolio?.coins?.length) return streamed;
  const readAsOf = Math.max(portfolio.prices_as_of_ms ?? 0, board.nowMs - PORTFOLIO_PRICE_MAX_AGE_MS);
  let prices: Map<string, number | null> | null = null;
  for (const coin of portfolio.coins) {
    const type = coinKey(coin.coin_type);
    const row = type && !streamed.has(type) ? boardCoin(board.board, coin.coin_type, coinKey) : undefined;
    if (!type || !row) continue;
    const { priceUsd, priceAtMs, priceUndated } = board.figuresOf(row);
    const price = Number(priceUsd);
    if (!(price > 0) || !Number.isFinite(price) || priceUndated || (priceAtMs ?? 0) <= readAsOf) continue;
    prices ??= new Map(streamed);
    prices.set(type, price);
  }
  return prices ?? streamed;
}

const READ_AGAIN_MS = 60_000;

/** Positions on screen with a coin no live price reaches: the wallet is read again before the read's own prices are too old to show. */
function useReadAgain(wanted: boolean, readAt: number, run: () => void) {
  const again = useEffectEvent(() => { if (document.visibilityState === "visible") run(); });
  useEffect(() => {
    if (!wanted) return;
    const timer = setTimeout(() => again(), READ_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [wanted, readAt]);
}

/**
 * Live USD prices for SUI and the held coins, on the tab's shared price stream. The tab follows a limited number
 * of coins, so rows on screen can take a held coin's place: `reread` then reads the wallet for its figure, and
 * once a minute while the wallet is `open`.
 */
export function usePortfolioPrices(portfolio: HeldCoins | null, dockQuote = false, reread?: Readonly<{ open: boolean; run: () => void }>): LivePrices {
  const wanted = portfolioPriceCoins(portfolio, coinKey, dockQuote).filter((type) => displayPriceCoinSchema.safeParse(type).success);
  const subscriptionKey = wanted.join("|");
  const quotes = useMemo(() => portfolioQuotes(subscriptionKey), [subscriptionKey]);
  useEffect(() => quotes.refreshed(portfolio), [quotes, portfolio]);
  const check = useEffectEvent(() => {
    if (quotes.needsRead(reread?.open ?? false)) reread?.run();
  });
  useEffect(() => {
    const timer = setInterval(() => check(), 5_000);
    return () => clearInterval(timer);
  }, []);
  return useSyncExternalStore(quotes.subscribe, quotes.read, quotes.read);
}

// Each interval of live demand owns its quotes. Closing and reopening the
// same wallet starts at snapshot prices until the first new frame arrives.
function portfolioQuotes(subscriptionKey: string) {
  let prices: LivePrices = new Map();
  let snapshot: HeldCoins | null = null;
  let changed = () => {};
  /** The stream is up, and other coins took the place of a held one. */
  let crowded = false;
  let readAt = 0;
  let askedAt = 0;
  /**
   * Prices the stream stopped confirming, until a price returns or the wallet is read again.
   * A lost stream clears their figures. A crowded one keeps them for the moment that read takes.
   */
  const lapsed = new Set<string>();
  function refreshed(portfolio: HeldCoins | null) {
    if (portfolio === snapshot) return;
    snapshot = portfolio;
    readAt = Date.now();
    handOver();
  }
  /** The wallet's read stands in for the lapsed prices. */
  function handOver() {
    if (!lapsed.size) return;
    const next = new Map(prices);
    for (const type of lapsed) next.delete(type);
    lapsed.clear();
    prices = next;
    changed();
  }
  /** Whether to read the wallet now for the coins without a live price. True once per read. */
  function needsRead(open: boolean): boolean {
    if (!crowded) return false;
    const now = Date.now();
    // The stream lets a price go this long after its last live data, so a later read is the newer figure.
    if (now - readAt <= MAX_PRICE_LAG_MS) handOver();
    const wanted = lapsed.size > 0 || open;
    if (!wanted || now - Math.max(readAt, askedAt) < READ_AGAIN_MS) return false;
    askedAt = now;
    return true;
  }
  function subscribe(notify: () => void) {
    if (!subscriptionKey) return () => {};
    const priceCoins = subscriptionKey.split("|");
    const subscribed = new Set(priceCoins);
    const times = new Map<string, number>();
    const expire = () => {
      const oldest = Date.now() - PORTFOLIO_PRICE_MAX_AGE_MS;
      const next = new Map(prices);
      for (const [type, time] of times) {
        if (time < oldest) { next.delete(type); times.delete(type); }
      }
      if (next.size === prices.size) return;
      prices = next;
      notify();
    };
    const resetLegacy = () => {
      if (!times.size) return;
      const next = new Map(prices);
      for (const type of times.keys()) next.delete(type);
      prices = next;
      times.clear();
      notify();
    };
    const receive = (frame: StreamPriceFrame) => {
      for (const { coin_type } of frame.prices) lapsed.delete(coinKey(coin_type) ?? coin_type);
      for (const type of frame.removed ?? []) lapsed.delete(type);
      for (const type of frame.lapsed ?? []) if (subscribed.has(type)) lapsed.add(type);
      const lost = frame.lapsed && !crowded ? lapsed : [];
      const next = withFrame(prices, subscribed, frame, [...frame.removed ?? [], ...lost], times);
      if (next === prices) return;
      prices = next;
      notify();
    };
    prices = new Map();
    lapsed.clear();
    crowded = false;
    changed = notify;
    const subscription = tabMarketStream()?.subscribe({
      pools: [], priceCoins, expected: null,
      listener: {
        state: (state) => {
          crowded = state === "over_budget";
          if (state !== "live") resetLegacy();
        },
        prices: receive,
      },
    });
    const timer = setInterval(expire, 5_000);
    return () => { clearInterval(timer); subscription?.stop(); };
  }
  return { subscribe, refreshed, needsRead, read: () => prices };
}

function withFrame(previous: LivePrices, priceCoins: ReadonlySet<string>, { prices }: StreamPriceFrame, cleared: readonly string[], times: Map<string, number>): LivePrices {
  let next: Map<string, number | null> | null = null;
  for (const type of cleared) {
    if (!priceCoins.has(type) || previous.get(type) === null) continue;
    times.delete(type);
    next ??= new Map(previous);
    next.set(type, null);
  }
  const oldest = Date.now() - PORTFOLIO_PRICE_MAX_AGE_MS;
  for (const price of prices) {
    const type = coinKey(price.coin_type);
    const usd = Number(price.usd_price);
    if (!type || !priceCoins.has(type) || !(usd > 0) || !Number.isFinite(usd)) continue;
    if (price.fresh_until_ms !== undefined) times.delete(type);
    else {
      if (price.as_of_ms < oldest || price.as_of_ms < (times.get(type) ?? 0)) continue;
      times.set(type, price.as_of_ms);
    }
    if (previous.get(type) === usd) continue;
    next ??= new Map(previous);
    next.set(type, usd);
  }
  return next ?? previous;
}

/** Today's move and each gain, counted per update so the figure flashes its direction once. */
function useTicks(state: PortfolioSummaryState, coins: readonly PortfolioCoin[] | null): Ticks {
  const [seen, setSeen] = useState<Ticks>(NO_TICKS);
  const figures: Record<string, number | null> = { today: state.status === "ready" ? state.summary.today?.pct ?? null : null };
  for (const coin of coins ?? []) figures[`gain:${coin.coin_type}`] = coin.pnl_usd === null ? null : Number(coin.pnl_usd);
  const updated = nextTicks(seen, figures);
  // React's "adjust state while rendering": set only when a figure moved, so it settles at once.
  if (updated !== seen) setSeen(updated);
  return updated;
}

