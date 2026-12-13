"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { indexedPoolCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { displayPriceCoinSchema, type DisplayPriceFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS, type PortfolioCoin, type SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { quickBuyLabel, quickBuyTip } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { DesktopPortfolioCoin, DesktopPortfolioProps } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";
import type { PortfolioSellPct, QuickSellControl } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import type { PortfolioWalletProps } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioWallet.tsx";
import type { PayCoin } from "#web/components/blast-ui/kit/icons-coin.tsx";
import type { QuickBuyTip } from "#web/components/blast-ui/kit/QuickBuy.tsx";
import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";
import { PORTFOLIO_LOADING, type HomeWallet, type PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { statKey } from "../app-home-live";
import type { Positions } from "../LaunchFilters";
import { coinKey, tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";

import { useWalletSuiName } from "../../account-wallets";
import { curveLaunchQuery } from "../../blast-mode/workspace/panels/curve-launch";
import { useTradeKit } from "../../feed-ui/shell-bridge";
import { portfolioQuery } from "../../queries";
import { useCaptureViewerScope, useSocialViewer } from "../../SignInGate";
import { shellPortfolioSummary } from "../../use-shell-portfolio";
import type { AccessTokenSource } from "../../viewer-state-client";
import type { Board } from "../app-home-live";
import type { LiveFigures, QuickBuy, QuickPay } from "../app-home-model";
import { cashCoinOf, balanceFigures, portfolioCoinOf } from "../desktop/desktop-home-model";
import { phoneWallet, type RowBuy } from "../phone-home-model";
import { NOT_SOLD, quickSellSwap } from "../quick-swap";
import { homeSlippage } from "../quick-buy-model";
import type { QuickBuys } from "../use-home-controller";
import type { QuickBuyTap } from "../use-quick-buy";
import { useTradeReceiptToast } from "../use-trade-receipt-toast";
import { homeWallet, useHomeWalletPortfolio } from "../use-trading-portfolio";
import { useWalletView } from "../wallet/wallet-store";
import {
  atomsDecimal,
  boardCoin,
  boardPlan,
  heldBuy,
  heldTradeCoin,
  liveCoin,
  liveSummary,
  nextTicks,
  NO_TICKS,
  holdingsDemand,
  portfolioPriceCoins,
  sellAtoms,
  spend,
  unsold,
  walletBalances,
  presaleFundsNote,
  type LivePrices,
  type SellPlan,
  type Spent,
  type Ticks,
} from "./portfolio-model";
import type { SellJob, SellOutcome, SellRunner } from "./SellRunner";
import type { TradeSettlement } from "../../trade/trade-kit";

const saleKey = (owner: string, coin: string) => JSON.stringify([owner, coin]);
type PendingSale = Readonly<{ job: SellJob; digest: string | null; recheck: () => Promise<TradeSettlement> }>;
const pendingStatus = async (): Promise<TradeSettlement> => "pending";

function releaseSale(current: ReadonlyMap<string, Spent>, job: SellJob): ReadonlyMap<string, Spent> {
  const key = saleKey(job.owner, job.key);
  const previous = current.get(key);
  if (!previous || previous.from !== job.from || previous.atoms < job.atoms) return current;
  return new Map(current).set(key, { from: previous.from, atoms: previous.atoms - job.atoms });
}

type Runner = typeof SellRunner;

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
  positions: Positions;
  positionOwner: string | null;
  hidden: boolean;
  coins: readonly PortfolioCoin[] | null;
  commitments: SocialPortfolio["commitments"] | null;
  address: string | undefined;
  retryHoldings: () => void;
  holdingsMessage?: string;
  /** The shell's summary at live prices: the one source for the header's and the phone wallet's figures. */
  state: PortfolioSummaryState;
  /** The header's balance and its drawer; null signed out or before the read. */
  desktop: Omit<DesktopPortfolioProps, "hotkey" | "page" | "onPage" | "pageBody"> | null;
  /** The phone wallet sheet's money; null signed out or before the read. */
  phone: PortfolioWalletProps | null;
  /** The sell signer: render once, inside the shell (it reads the trade setup and wallet). */
  runner: ReactNode;
  liveMarks: readonly PortfolioCoin[];
  quickSell: (coinType: string) => QuickSellControl & { swapCoin?: ReturnType<typeof heldTradeCoin> };
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
}>;

/**
 * A sale that sent nothing. A no in the wallet is a calm toast and keeps the plan and the selection; a failure says
 * so and re-plans. Earlier sales stay reserved until a newer balance read includes them.
 */
function unsentSell(job: SellJob, outcome: SellOutcome, replan: (key: string) => void): outcome is Extract<SellOutcome, { kind: "cancelled" | "failed" }> {
  if (outcome.kind === "cancelled") {
    kitToast({ tone: "neutral", text: outcome.message }, { id: `sell:${job.key}` });
    return true;
  }
  if (outcome.kind !== "failed") return false;
  replan(job.key);
  kitToast({ tone: "err", text: outcome.message }, { id: `sell:${job.key}` });
  return true;
}

function saleStopped(job: SellJob, outcome: SellOutcome, replan: (key: string) => void) {
  if (!unsentSell(job, outcome, replan)) kitToast({ text: "Quick Sell unavailable. Use Swap." }, { id: `sell:${job.key}` });
}

function notifyRevertedSale(job: SellJob, outcome: SellOutcome) {
  if (outcome.kind !== "reverted") return;
  kitToast({ tone: "err", text: <DiagnosticText message={outcome.message} />, wrapText: true }, { id: `sell:${job.key}` });
}

function saleReceipt(job: SellJob, status: "confirmed" | "pending", digest: string | null) {
  const { coin } = job;
  return {
    id: `sell:${job.key}`,
    coin: { coinType: coin.coin_type, symbol: coin.symbol, iconUrl: coin.icon_url },
    side: "sell",
    status,
    digest,
  } as const;
}

/** How a held coin trades now: the board row when it lists the coin, else its current pool. */
async function readPlan(client: ReturnType<typeof useAppQueryClient>, board: PortfolioInput["board"], coin: PortfolioCoin, fresh: boolean): Promise<SellPlan> {
  const row = board ? boardCoin(board.board, coin.coin_type, coinKey) : null;
  if (row && board) return boardPlan(row, board.nowMs);
  if (coin.presale_id) return { route: "sheet" };
  if (indexedPoolCoin(coin.coin_type)) return { route: "swap" };
  // `fresh` skips the cache: after a failed sale the coin may have left its curve moments ago.
  const stale = fresh ? { staleTime: 0 } : {};
  const launchId = await client.fetchQuery({ ...curveLaunchQuery(client, { chain: "sui", network: "mainnet", coin_type: coin.coin_type, presale_id: null }), ...stale });
  if (!launchId) return { route: "swap" };
  return { route: "curve", launchId };
}

/**
 * Home's portfolio: the shell's read moved by live prices (the price stream for every held coin the
 * tab can afford, and the board's own rows), each holding's sell row signing on the shared trade
 * paths, and its ⚡ the shared one-tap buy. No polling: a sale refreshes the shell's read once.
 */
export function usePortfolio(input: PortfolioInput): Portfolio {
  const { quick, quickBuys, tap, board, balances, trading } = input;
  const viewer = useSocialViewer();
  const showReceipt = useTradeReceiptToast();
  const kit = useTradeKit();
  const captureViewer = useCaptureViewerScope();
  const client = useAppQueryClient();
  const { accountId, address, portfolio, shellState, summaryUpdatedAt, refresh, retryHoldings, holdingsMessage } = useHomeWalletPortfolio();
  const name = useWalletSuiName(address);
  const activeWallet = homeWallet(address, name);
  const owner = accountId && address ? saleKey(accountId, address) : null;
  const activeOwner = useRef(owner);
  useLayoutEffect(() => { activeOwner.current = owner; }, [owner]);
  const { amountsHidden: hidden } = useShellPrefs();
  const signedIn = viewer.signedIn;
  const [ownOpen, setOwnOpen] = useState(false);
  const open = input.open ?? ownOpen;
  const rowTrades = input.rowTrades === true && portfolio?.wallet_sync?.status === "ready";
  const { state, coins, holdingsReady, positions, liveMarks, holdingsError } = usePortfolioFigures({
    portfolio, shellState, summaryUpdatedAt, address, open, rowTrades, filterPositions: input.filterPositions === true, board, token: viewer.getAccessToken,
  });
  const ticks = useTicks(state, coins);

  const { onOpenChange } = input;
  const setOpen = useCallback((next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  }, [onOpenChange]);

  const [plans, setPlans] = useState<ReadonlyMap<string, SellPlan>>(() => new Map());
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const active = useRef(new Set<string>());
  // A second sale right after one lands is cut from what is left, not the read from before the first.
  const [spent, setSpent] = useState<ReadonlyMap<string, Spent>>(() => new Map());
  const pendingSales = useRef(new Map<string, PendingSale>());
  const [jobs, setJobs] = useState<readonly SellJob[]>([]);
  const [Runner, setRunner] = useState<Runner | null>(null);
  const loading = useRef(false);
  const waiting = useRef<SellJob[]>([]);
  const next = useRef(0);

  const clearBusy = useCallback((key: string) => {
    active.current.delete(key);
    setBusy(new Set(active.current));
  }, []);

  const loadRunner = (job: SellJob) => {
    if (Runner) return;
    waiting.current.push(job);
    if (loading.current) return;
    loading.current = true;
    import("./SellRunner").then((module) => setRunner(() => module.SellRunner), () => {
      for (const queued of waiting.current) clearBusy(saleKey(queued.owner, queued.key));
      setJobs([]);
      kitToast({ tone: "err", text: NOT_SOLD });
    }).finally(() => {
      loading.current = false;
      waiting.current = [];
    });
  };

  const planOf = (coin: PortfolioCoin, fresh = false) => readPlan(client, board, coin, fresh);

  const resolve = async (coin: PortfolioCoin): Promise<SellPlan> => {
    const known = plans.get(coin.coin_type);
    if (known) return known;
    try {
      const plan = await planOf(coin);
      setPlans((current) => new Map(current).set(coin.coin_type, plan));
      return plan;
    } catch {
      return { route: "sheet" };
    }
  };

  const holdingsByType = useMemo(() => new Map(coins?.map((coin) => [coinKey(coin.coin_type) ?? coin.coin_type, coin])), [coins]);
  const held = (key: string) => holdingsByType.get(coinKey(key) ?? key) ?? null;

  /** The plan a sale uses now: the live board row when it lists the coin (it may have graduated since), else the cached read. */
  const planNow = (coin: PortfolioCoin): SellPlan | undefined => {
    const row = board ? boardCoin(board.board, coin.coin_type, coinKey) : null;
    if (row && board) return boardPlan(row, board.nowMs);
    return plans.get(coin.coin_type) ?? (!coin.presale_id && indexedPoolCoin(coin.coin_type) ? { route: "swap" } : undefined);
  };

  // A failed sale may mean an off-board coin left its curve: read its plan again, keeping the old one until the new lands.
  const replan = useRef<(key: string) => void>(() => undefined);
  useEffect(() => {
    replan.current = (key) => {
      const coin = held(key);
      if (!coin || boardCoin(board?.board, coin.coin_type, coinKey)) return;
      void planOf(coin, true).then((plan) => setPlans((current) => new Map(current).set(key, plan)), () => undefined);
    };
  });

  const onSettled = useCallback((job: SellJob, outcome: SellOutcome) => {
    const key = saleKey(job.owner, job.key);
    const currentViewer = job.isCurrentViewer();
    const pending = pendingSales.current.get(key);
    if (outcome.kind === "confirmed" || outcome.kind === "reverted") {
      if (pending?.job.id !== job.id) return;
      pendingSales.current.delete(key);
      if (outcome.kind === "reverted") setSpent((current) => releaseSale(current, job));
      if (currentViewer) {
        refresh();
        notifyRevertedSale(job, outcome);
      }
      return;
    }
    clearBusy(key);
    if (outcome.kind !== "ok") {
      if (currentViewer) saleStopped(job, outcome, (coin) => replan.current(coin));
      return;
    }
    // A pending sale reserves the amount until the existing transaction can be checked.
    if (outcome.sent) pendingSales.current.set(key, { job, digest: outcome.digest, recheck: outcome.recheck ?? pendingStatus });
    setSpent((current) => new Map(current).set(key, spend(current.get(key), job.from, job.atoms)));
    if (!currentViewer) return;
    refresh();
    showReceipt(saleReceipt(job, outcome.sent ? "pending" : "confirmed", outcome.digest));
  }, [clearBusy, refresh, showReceipt]);

  const onDone = useCallback((job: SellJob) => setJobs((current) => current.filter((each) => each.id !== job.id)), []);

  const recheckPendingSale = async (scopedKey: string, isCurrentViewer: () => boolean, pending: PendingSale) => {
    const status = await pending.recheck().catch(() => "pending" as const);
    clearBusy(scopedKey);
    if (!isCurrentViewer() || pendingSales.current.get(scopedKey) !== pending) return;
    if (status === "failed") {
      onSettled({ ...pending.job, isCurrentViewer }, { kind: "reverted", message: diagnosticMessage("Sale failed on Sui. You can try again.", { code: "execution_failed" }) });
    } else if (status === "confirmed") {
      onSettled({ ...pending.job, isCurrentViewer }, { kind: "confirmed" });
      showReceipt(saleReceipt(pending.job, "confirmed", pending.digest));
    } else {
      showReceipt(saleReceipt(pending.job, "pending", pending.digest));
    }
  };

  const onSell = async (key: string, pct: PortfolioSellPct) => {
    const coin = held(key);
    if (!coin || !owner || !address || !trading || typeof coin.decimals !== "number") return;
    const scopedKey = saleKey(owner, key);
    if (active.current.has(scopedKey)) return;
    const sameViewer = captureViewer();
    const isCurrentViewer = () => sameViewer() && activeOwner.current === owner;
    active.current.add(scopedKey);
    setBusy((current) => new Set(current).add(scopedKey));
    const pending = pendingSales.current.get(scopedKey);
    if (pending) return recheckPendingSale(scopedKey, isCurrentViewer, pending);
    const plan = planNow(coin) ?? await resolve(coin);
    if (!plan || !isCurrentViewer()) {
      clearBusy(scopedKey);
      return;
    }
    if (plan.route === "sheet") {
      clearBusy(scopedKey);
      kitToast({ text: "Quick Sell unavailable. Use Swap." }, { id: `sell:${key}` });
      return;
    }
    const from = coin.balance;
    const left = unsold(from, spent.get(scopedKey));
    if (left === "0") {
      kitToast({ text: `No ${coin.symbol} available to sell. Check your activity.` }, { id: `sell:${key}` });
      clearBusy(scopedKey);
      refresh();
      return;
    }
    const atoms = sellAtoms(left, pct);
    if (!atoms) {
      clearBusy(scopedKey);
      kitToast({ text: "Amount too small to sell." }, { id: `sell:${key}` });
      return;
    }
    next.current += 1;
    const job: SellJob = {
      id: next.current,
      key,
      owner,
      walletAddress: address,
      isCurrentViewer,
      coin: { coin_type: coin.coin_type, symbol: coin.symbol, decimals: coin.decimals, icon_url: coin.icon_url ?? null },
      ...(plan.route === "curve" ? { launchId: plan.launchId } : {}),
      atoms,
      payout: quick.pay,
      amount: atomsDecimal(atoms, coin.decimals),
      slippageBps: quick.slippageBps,
      from,
    };
    if (plan.route === "swap") {
      void quickSellSwap(kit, job).then((outcome) => onSettled(job, outcome));
      return;
    }
    setJobs((current) => [...current, job]);
    loadRunner(job);
  };

  const onBuy = (key: string) => {
    const coin = held(key);
    if (!coin) return;
    const href = coinPagePath(coin.coin_type);
    const go = (buy: RowBuy | null) => buy ? tap(buy, { key, href, symbol: coin.symbol, walletAddress: address }, "portfolio") : kitToast({ text: "Quick Buy unavailable. Use Swap." });
    if (!trading) return;
    const known = planNow(coin);
    if (known) return go(heldBuy(coin, known, quick, balances));
    const isCurrentViewer = captureViewer();
    void resolve(coin).then((plan) => {
      if (!isCurrentViewer()) return;
      const buy = heldBuy(coin, plan, quick, balances);
      go(buy);
    });
  };

  const sellOut: PayCoin = quick.pay === "sui" ? "SUI" : "USDC";
  const sellSlippagePct = homeSlippage(quick.slippageBps) / 100;
  const payoutType = coinKey(SOCIAL_TRADE_BASE_COINS[quick.pay]);

  const quickSell: Portfolio["quickSell"] = (coinType) => {
    const coin = held(coinType);
    const key = owner && coin ? saleKey(owner, coin.coin_type) : null;
    const pending = key !== null && pendingSales.current.has(key);
    const available = key && coin ? unsold(coin.balance, spent.get(key)) !== "0" : false;
    let disabledReason: string | undefined;
    if (!owner) disabledReason = "Connect a wallet to sell";
    else if (!pending) {
      if (!holdingsReady) disabledReason = "Wallet balance unavailable";
      else if (!available) disabledReason = "No balance in your active wallet";
      else if (!trading || typeof coin?.decimals !== "number") disabledReason = "Quick Sell unavailable";
      else if (payoutType && coinKey(coinType) === payoutType) disabledReason = "Choose a different payout currency";
    }
    return {
      // A sale waiting on settlement keeps its Sell: a second press rechecks it and frees the reservation.
      held: (holdingsReady && available) || pending,
      busy: key !== null && busy.has(key),
      disabled: disabledReason !== undefined,
      disabledReason,
      swapCoin: sheetSale(board, coin, pending),
      out: sellOut,
      slippagePct: sellSlippagePct,
      onSell: (pct) => { if (!disabledReason && coin) void onSell(coin.coin_type, pct); },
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
      gain: base.gain && mark ? { ...base.gain, tick: mark.tick, fx: mark.fx } : base.gain,
      buy: { label: bolt.label, amount: bolt.amount, coin: bolt.coin, busy: quickBuys.buys.busy.has(coin.coin_type), disabled: !trading || bolt.disabled, signs: bolt.signs, tip: trading ? bolt.tip : undefined },
      sellBusy: owner !== null && busy.has(saleKey(owner, coin.coin_type)),
      sellOut,
      sellDisabled: !trading || owner === null,
    };
  };

  const figures = signedIn ? balanceFigures(state, hidden) : null;
  const todayMark = ticks.marks.today;
  const desktop: Portfolio["desktop"] = figures ? {
    total: figures.total,
    pricedSubtotal: hasPricedSubtotal(state, hidden),
    sellSlippagePct,
    today: figures.today && todayMark ? { ...figures.today, tick: todayMark.tick, fx: todayMark.fx } : figures.today,
    todayUsd: figures.todayUsd,
    empty: figures.empty,
    presaleFunds: presaleFundsNote(state, hidden),
    coins: coins ? [...cashCoins(state, hidden), ...coins.map(coinView)] : null,
    onSell,
    onBuy,
    open,
    onOpenChange: setOpen,
  } : null;

  const phone = signedIn ? phoneView(state, hidden, coins, figures, activeWallet) : null;

  return {
    state,
    positions,
    positionOwner: owner,
    hidden,
    address,
    coins,
    commitments: readyCommitments(portfolio),
    liveMarks,
    retryHoldings,
    holdingsMessage: holdingsMessage ?? holdingsError,
    desktop,
    phone,
    quickSell,
    runner: Runner ? <Runner jobs={jobs} onDone={onDone} onSettled={onSettled} /> : null,
    open,
    setOpen,
    toggle: () => setOpen(!open),
  };
}

function sheetSale(board: PortfolioInput["board"], coin: PortfolioCoin | null, pending: boolean) {
  return !board && coin?.presale_id && !pending ? heldTradeCoin(coin) : null;
}

function readyCommitments(portfolio: SocialPortfolio | null) {
  return portfolio?.wallet_sync?.status === "ready" ? portfolio.commitments : null;
}

function hasPricedSubtotal(state: PortfolioSummaryState, hidden: boolean): boolean {
  return !hidden && state.status === "ready" && state.summary.total_usd === null && state.summary.unpriced_assets === true;
}

function usePortfolioFigures({ portfolio, shellState, summaryUpdatedAt, address, open, rowTrades, filterPositions, board, token }: Readonly<{
  portfolio: SocialPortfolio | null;
  shellState: PortfolioSummaryState | null;
  summaryUpdatedAt: number;
  address: string | undefined;
  open: boolean;
  rowTrades: boolean;
  filterPositions: boolean;
  board: PortfolioInput["board"];
  token: AccessTokenSource | undefined;
}>) {
  const read = useMemo<PortfolioSummaryState>(() => {
    if (shellState) return shellState;
    return portfolio ? { status: "ready", summary: shellPortfolioSummary(portfolio, new Map()) } : PORTFOLIO_LOADING;
  }, [portfolio, shellState]);
  // The phone's wallet sheet lists the same holdings as desktop Portfolio.
  const walletOpen = useWalletView() === "wallet";
  const demand = holdingsDemand(open, walletOpen, rowTrades, filterPositions);
  const { holdings, owned, dataUpdatedAt, holdingsReady, positions, holdingsError } = useHoldings({ token, demand, address, summary: portfolio, summaryUpdatedAt });
  const streamed = usePortfolioPrices(owned);
  const prices = useMemo(() => boardPrices(streamed, owned, board), [streamed, owned, board]);
  const state = useMemo(() => liveSummary(read, portfolio, prices, coinKey, { portfolio: holdings, updatedAt: dataUpdatedAt, summaryUpdatedAt }),
    [read, portfolio, prices, holdings, dataUpdatedAt, summaryUpdatedAt]);
  const coins = useMemo(() => holdings?.coins?.map((coin) => liveCoin(coin, priceOf(prices, coin))) ?? null, [holdings, prices]);
  // liveCoin preserves the original reference when this asset has no stream price.
  const liveMarks = useMemo(() => coins?.filter((coin, i) => coin !== holdings?.coins?.[i]) ?? [], [coins, holdings]);
  return { state, coins, liveMarks, holdingsReady, holdingsError, positions: state.status === "unavailable" ? "unavailable" as const : positions };
}

/** The phone sheet once the read is in. */
function phoneView(state: PortfolioSummaryState, hidden: boolean, coins: readonly PortfolioCoin[] | null, figures: ReturnType<typeof balanceFigures>, activeWallet: HomeWallet | undefined): Portfolio["phone"] {
  if (state.status !== "ready") return null;
  const wallet = phoneWallet(state, hidden);
  return {
    // The sheet shows cents, as the desktop drawer does.
    total: figures?.total ?? wallet.value,
    activeWallet,
    pricedSubtotal: wallet.pricedSubtotal,
    today: wallet.today,
    presaleFunds: presaleFundsNote(state, hidden),
    balances: walletBalances(state.summary, coins, hidden),
  };
}

/**
 * The ⚡'s button, as the board draws it: the amount and the coin one tap spends ("⚡ 5 ⬡"), and
 * the words that say so in full, or why it cannot. Without an amount it is the plain "Buy" button.
 */
function boltOf(coin: PortfolioCoin, buy: RowBuy | null): Readonly<{ label: string; amount?: string; coin?: PayCoin; disabled: boolean; signs: boolean; tip?: QuickBuyTip }> {
  const name = coin.name ?? coin.symbol;
  if (!buy) return { label: `Buy ${name}`, disabled: false, signs: false };
  // One wording for every bolt on Home, so a short one says what the wallet holds here too.
  // A drawer press always buys at once (no Shift dialog here), so its tip has no Shift line.
  return { amount: buy.pill.amount, coin: buy.pill.coin, label: quickBuyLabel(buy.pill, name), disabled: !buy.pill.enough, signs: buy.pill.signs, tip: quickBuyTip(buy.pill, false) };
}

/**
 * The wallet's own SUI and USDC as sheet rows, so the sheet's rows add up to the total over them.
 * A coin you hold none of says nothing, so it stays out; the wallet sheet still lists both, as that
 * is where you go to fund them.
 */
function cashCoins(state: PortfolioSummaryState, hidden: boolean): readonly DesktopPortfolioCoin[] {
  const wallet = state.status === "ready" ? state.summary.wallet : undefined;
  if (!wallet) return [];
  return [["SUI", wallet.sui] as const, ["USDC", wallet.usdc] as const]
    .filter(([, coin]) => coin.units > 0)
    .map(([pay, coin]) => cashCoinOf(pay, coin, hidden));
}

export function priceOf(prices: LivePrices, coin: PortfolioCoin): number | undefined {
  const type = coinKey(coin.coin_type);
  return type ? prices.get(type) : undefined;
}

const noToken = async () => null;

/**
 * The shell reads the summary view, which has no coin rows at all. The portfolio sheet's rows ("In $X" and the
 * gain) and the wallet sheet's lines reuse the same full read as desktop Quick Sell.
 * `holdings` is that read, the summary if it fails, null while it loads; `owned` is the best read there is.
 */
function useHoldings(input: Readonly<{
  token: AccessTokenSource | undefined;
  demand: ReturnType<typeof holdingsDemand>;
  address: string | undefined;
  summary: SocialPortfolio | null;
  summaryUpdatedAt: number | undefined;
}>) {
  const { token, demand, address, summary, summaryUpdatedAt } = input;
  const client = useAppQueryClient();
  const wanted = Boolean(address) && demand.read && summary !== null;
  const currentWalletSync = (full: SocialPortfolio | undefined) => {
    const expected = summary?.wallet_sync;
    const received = full?.wallet_sync;
    if (expected?.status !== "ready" || received?.status !== "ready") return false;
    return !expected.checkpoint || !received.checkpoint || BigInt(received.checkpoint) >= BigInt(expected.checkpoint);
  };
  const catchingUp = (data: SocialPortfolio | undefined) => wanted && demand.refresh && data !== undefined && !currentWalletSync(data);
  const { data, dataUpdatedAt, isError, error } = useQuery({
    ...portfolioQuery(token ?? noToken, undefined, false, address),
    // A summary refresh also enables the full read if the open sheet still has an older copy.
    enabled: (query) => wanted && (!query.state.data || query.state.dataUpdatedAt < (summaryUpdatedAt ?? 0) || catchingUp(query.state.data)),
    // The full read may still lag the summary. Retry until it catches up while the board needs it.
    refetchInterval: (query) => {
      if (!catchingUp(query.state.data)) return false;
      return query.state.data?.wallet_sync?.status === "stale" ? 60_000 : 5_000;
    },
    staleTime: 0,
    retry: false,
  }, client);
  const holdings = address && summary ? data ?? (isError ? summary : null) : null;
  const holdingsReady = !isError && currentWalletSync(data) && dataUpdatedAt >= (summaryUpdatedAt ?? 0);
  const positions = useMemo<Positions>(() => {
    if (isError || summary?.wallet_sync?.status === "stale" || holdings?.wallet_sync?.status === "stale" || (summary?.wallet_sync?.status === "ready" && !wanted)) return "unavailable";
    if (!holdings || !holdingsReady) return "pending";
    if (!holdings.coins) return "unavailable";
    return new Set((holdings.coins ?? []).filter(coin => BigInt(coin.balance) > BigInt(0)).map(coin => statKey(coin.coin_type)));
  }, [holdings, holdingsReady, isError, summary, wanted]);
  const holdingsError = isError ? publicErrorMessage(error, "Positions unavailable.") : undefined;
  return { holdingsError, holdings, owned: demand.prices ? holdings ?? summary : null, dataUpdatedAt, holdingsReady, positions };
}

/** The stream's prices, with each board row's streamed price for the held coins it lists (curve coins too). */
function boardPrices(streamed: LivePrices, portfolio: SocialPortfolio | null, board: PortfolioInput["board"]): LivePrices {
  if (!board?.board || !portfolio?.coins?.length) return streamed;
  let prices: Map<string, number> | null = null;
  for (const coin of portfolio.coins) {
    const row = boardCoin(board.board, coin.coin_type, coinKey);
    const type = coinKey(coin.coin_type);
    const price = row ? Number(board.figuresOf(row).priceUsd) : Number.NaN;
    if (!type || !(price > 0) || !Number.isFinite(price)) continue;
    prices ??= new Map(streamed);
    prices.set(type, price);
  }
  return prices ?? streamed;
}

/** Live USD prices for SUI and the held coins, on the tab's shared price stream (no polling). */
export function usePortfolioPrices(portfolio: SocialPortfolio | null): LivePrices {
  const wanted = portfolioPriceCoins(portfolio, coinKey).filter((type) => displayPriceCoinSchema.safeParse(type).success);
  const subscriptionKey = wanted.join("|");
  const quotes = useMemo(() => portfolioQuotes(subscriptionKey), [subscriptionKey]);
  return useSyncExternalStore(quotes.subscribe, quotes.read, quotes.read);
}

// Each interval of live demand owns its quotes. Closing and reopening the
// same wallet starts at snapshot prices until the first new frame arrives.
function portfolioQuotes(subscriptionKey: string) {
  let prices: LivePrices = new Map();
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
    const reset = () => {
      if (!prices.size) return;
      prices = new Map();
      times.clear();
      notify();
    };
    const receive = (frame: DisplayPriceFrame) => {
      const next = withFrame(prices, subscribed, frame, times);
      if (next === prices) return;
      prices = next;
      notify();
    };
    reset();
    const subscription = tabMarketStream()?.subscribe({
      pools: [], priceCoins, expected: null,
      listener: { state: (state) => { if (state !== "live") reset(); }, prices: receive },
    });
    const timer = setInterval(expire, 5_000);
    return () => { clearInterval(timer); subscription?.stop(); };
  }
  return { subscribe, read: () => prices };
}

function withFrame(previous: LivePrices, priceCoins: ReadonlySet<string>, frame: DisplayPriceFrame, times: Map<string, number>): LivePrices {
  let next: Map<string, number> | null = null;
  const oldest = Date.now() - PORTFOLIO_PRICE_MAX_AGE_MS;
  for (const price of frame.prices) {
    const type = coinKey(price.coin_type);
    const usd = Number(price.usd_price);
    if (!type || !priceCoins.has(type) || !(usd > 0) || !Number.isFinite(usd)) continue;
    if (price.as_of_ms < oldest || price.as_of_ms < (times.get(type) ?? 0)) continue;
    times.set(type, price.as_of_ms);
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

