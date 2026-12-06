"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { displayPriceCoinSchema, type DisplayPriceFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { PortfolioCoin, SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";
import { PARTIAL_BALANCE_NOTE } from "#web/components/blast-ui/account-balance-model.ts";
import { quickBuyLabel } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { DesktopPortfolioCoin, DesktopPortfolioProps } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";
import type { PortfolioSellPct, PortfolioSellView } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import type { PortfolioWalletProps } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioWallet.tsx";
import type { PayCoin } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { kitToast, KitToastStrong } from "#web/components/blast-ui/kit/KitToast.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { coinKey, tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";

import { curveLaunchQuery, curvePoolQuery } from "../../blast-mode/workspace/panels/curve-launch";
import { encodeTradeAction } from "../../coins/swap-model";
import { portfolioQuery } from "../../queries";
import { useShellPortfolioContext } from "../../shell-portfolio-context";
import { useSignInGate, useSocialViewer } from "../../SignInGate";
import type { AccessTokenSource } from "../../viewer-state-client";
import type { Board } from "../app-home-live";
import type { LiveFigures, QuickPay } from "../app-home-model";
import { cashCoinOf, dockFigures, portfolioCoinOf } from "../desktop/desktop-home-model";
import { phoneWallet, type RowBuy } from "../phone-home-model";
import type { HomeController } from "../use-home-controller";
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
  payOfQuote,
  portfolioGrouping,
  portfolioPriceCoins,
  sellAtoms,
  sellCopy,
  sellOut,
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

type Runner = typeof SellRunner;
type TapCoin = Readonly<{ key: string; href: string; symbol: string }>;

/** The wallet's own money actions (the wallet owns these flows). */
export type PortfolioFunds = Readonly<{ onDeposit: () => void; onWithdraw: () => void; onBridge: () => void }>;

export type PortfolioInput = Readonly<{
  home: HomeController;
  /** The shared one-tap buy (`useQuickBuy(home).tap`): a holding's ⚡ is that buy. */
  tap: (buy: RowBuy, coin: TapCoin) => void;
  /** The screen's live board (`useHomeBoard`): its rows' streamed prices move the coins they list. */
  board: Readonly<{ board: Board | null; figuresOf: (coin: AppHomeCoin) => LiveFigures }> | null;
  /** The wallet's pay coin balances in atoms (`usePayBalances`). */
  balances: Readonly<Record<QuickPay, string>> | null;
  trading: boolean;
  nowMs: number;
  /** The screen's own sheet state (its P key); the hook keeps one when absent. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  funds: PortfolioFunds;
  /** The screen's own trade on a coin (the desktop Swap dialog); without it, the shell's trade sheet. */
  trade?: (side: "buy" | "sell", coin: SocialTradeCoin) => void;
}>;

export type Portfolio = Readonly<{
  /** The shell's summary at live prices: the one source for the dock's and the header's figures. */
  state: PortfolioSummaryState;
  /** The dock's portfolio and its sheet; null signed out or before the read. */
  desktop: Omit<DesktopPortfolioProps, "hotkey"> | null;
  /** The phone wallet sheet's money; null signed out or before the read. */
  phone: PortfolioWalletProps | null;
  /** The sell signer: render once, inside the shell (it reads the trade setup and wallet). */
  runner: ReactNode;
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
}>;

type Selling = Readonly<{ key: string; pct: PortfolioSellPct | null }>;

/**
 * A sale that sent nothing. A no in the wallet is a calm toast and keeps the plan and the selection; a failure says
 * so and re-plans (the cut for earlier sales stays: this failure says nothing about them, and a newer read or an
 * "all sold" press clears it). False when something was sent or handed on.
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

/** The sale's own toast when the swap path did not already show one. */
function soldToast(job: SellJob, sent: boolean) {
  kitToast({
    text: sent ? <>Selling <KitToastStrong>{job.coin.symbol}</KitToastStrong></> : <>Sold <KitToastStrong>{job.coin.symbol}</KitToastStrong></>,
    num: true,
    action: { label: "View", href: job.href },
  }, { id: `sell:${job.key}` });
}

/** How a held coin trades now: the board row when it lists the coin, else its curve read, else the swap. */
async function readPlan(client: ReturnType<typeof useAppQueryClient>, board: PortfolioInput["board"], nowMs: number, coin: PortfolioCoin, fresh: boolean): Promise<SellPlan> {
  const row = boardCoin(board?.board, coin.coin_type, coinKey);
  if (row) return boardPlan(row, nowMs, coinKey);
  if (coin.presale_id) return { route: "sheet" };
  // `fresh` skips the cache: after a failed sale the coin may have left its curve moments ago.
  const stale = fresh ? { staleTime: 0 } : {};
  const launchId = await client.fetchQuery({ ...curveLaunchQuery(client, { chain: "sui", network: "mainnet", coin_type: coin.coin_type, presale_id: null }), ...stale });
  if (!launchId) return { route: "swap" };
  const pool = await client.fetchQuery({ ...curvePoolQuery(launchId), ...stale });
  const out = payOfQuote(pool.quoteType, coinKey);
  return out ? { route: "curve", launchId, out } : { route: "sheet" };
}

/** A sale the quick path cannot take opens the trade sheet on the coin, else its page. */
function sellFallback(job: SellJob, trade: PortfolioInput["trade"], run: ReturnType<typeof useShellActions>, push: (href: string) => void) {
  const tradeCoin = { coin_type: job.coin.coin_type, symbol: job.coin.symbol, name: job.coin.symbol, decimals: job.coin.decimals, icon_url: job.coin.icon_url, usd_price: null, presale_id: null };
  if (trade) return trade("sell", tradeCoin);
  if (!run("openTrade", encodeTradeAction({ side: "sell", coin: tradeCoin }))) push(job.href);
}

/**
 * Home's portfolio: the shell's read moved by live prices (the price stream for every held coin the
 * tab can afford, and the board's own rows), each holding's sell row signing on the shared trade
 * paths, and its ⚡ the shared one-tap buy. No polling: a sale refreshes the shell's read once.
 */
export function usePortfolio(input: PortfolioInput): Portfolio {
  const { home, tap, board, balances, trading, nowMs, funds, trade } = input;
  const viewer = useSocialViewer();
  const gate = useSignInGate();
  const run = useShellActions();
  const router = useRouter();
  const client = useAppQueryClient();
  const { state: read, portfolio, refresh } = useShellPortfolioContext();
  const { amountsHidden: hidden } = useShellPrefs();
  const signedIn = viewer.signedIn;

  const [ownOpen, setOwnOpen] = useState(false);
  const open = input.open ?? ownOpen;
  // The phone's wallet sheet lists the same holdings as the desktop sheet, so its open reads them too.
  const walletOpen = useWalletView() === "wallet";
  const { holdings, owned } = useHoldings({ token: viewer.getAccessToken, signedIn, open, walletOpen, summary: portfolio });

  const streamed = usePortfolioPrices(signedIn ? owned : null);
  const prices = useMemo(() => boardPrices(streamed, owned, board), [streamed, owned, board]);
  const state = useMemo(() => liveSummary(read, portfolio, prices, coinKey), [read, portfolio, prices]);
  const coins = useMemo(() => holdings?.coins?.map((coin) => liveCoin(coin, priceOf(prices, coin))) ?? null, [holdings, prices]);
  const ticks = useTicks(state, coins);

  const { onOpenChange } = input;
  const setOpen = useCallback((next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  }, [onOpenChange]);

  // Which group of coins the sheet shows ("all", or one of `PORTFOLIO_GROUPS`).
  const [group, setGroup] = useState("all");
  const [selling, setSelling] = useState<Selling | null>(null);
  const [plans, setPlans] = useState<ReadonlyMap<string, SellPlan>>(() => new Map());
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  // A second sale right after one lands is cut from what is left, not the read from before the first.
  const [spent, setSpent] = useState<ReadonlyMap<string, Spent>>(() => new Map());
  const forgetSpent = useCallback((key: string) => setSpent((current) => {
    const kept = new Map(current);
    kept.delete(key);
    return kept;
  }), []);
  const [jobs, setJobs] = useState<readonly SellJob[]>([]);
  const [Runner, setRunner] = useState<Runner | null>(null);
  const loading = useRef(false);
  const next = useRef(0);

  const loadRunner = () => {
    if (Runner || loading.current) return;
    loading.current = true;
    import("./SellRunner").then((module) => setRunner(() => module.SellRunner), () => {
      setJobs([]);
      setBusy(new Set());
      kitToast({ tone: "err", text: "Couldn’t sell. Nothing was sent." });
    }).finally(() => {
      loading.current = false;
    });
  };

  const planOf = (coin: PortfolioCoin, fresh = false) => readPlan(client, board, nowMs, coin, fresh);

  const resolve = async (coin: PortfolioCoin): Promise<SellPlan> => {
    const known = plans.get(coin.coin_type);
    if (known) return known;
    const plan = await planOf(coin).catch((): SellPlan => ({ route: "sheet" }));
    setPlans((current) => new Map(current).set(coin.coin_type, plan));
    return plan;
  };

  /** The V1 trade sheet on this coin, or its page. */
  const openSheet = (coin: PortfolioCoin, side: "buy" | "sell") => {
    const tradeCoin = heldTradeCoin(coin);
    if (tradeCoin && trade) return trade(side, tradeCoin);
    if (!tradeCoin || !run("openTrade", encodeTradeAction({ side, coin: tradeCoin }))) router.push(coinPagePath(coin.coin_type));
  };

  const held = (key: string) => coins?.find((coin) => coin.coin_type === key) ?? null;

  /** The plan a sale uses now: the live board row when it lists the coin (it may have graduated since), else the cached read. */
  const planNow = (coin: PortfolioCoin): SellPlan | undefined => {
    const row = boardCoin(board?.board, coin.coin_type, coinKey);
    return row ? boardPlan(row, nowMs, coinKey) : plans.get(coin.coin_type);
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

  const onSell = (key: string) => {
    if (busy.has(key)) return;
    if (selling?.key === key) {
      setSelling(null);
      return;
    }
    const coin = held(key);
    if (!coin) return;
    setSelling({ key, pct: null });
    loadRunner();
    void resolve(coin).then((plan) => {
      if (plan.route !== "sheet") return;
      setSelling((current) => current?.key === key ? null : current);
      openSheet(coin, "sell");
    });
  };

  const onSellPct = (key: string, pct: PortfolioSellPct) => setSelling((current) => current?.key === key ? { key, pct } : current);

  const onSettled = useCallback((job: SellJob, outcome: SellOutcome) => {
    setBusy((current) => {
      const left = new Set(current);
      left.delete(job.key);
      return left;
    });
    if (unsentSell(job, outcome, (key) => replan.current(key))) return;
    setSelling((current) => current?.key === job.key ? null : current);
    if (outcome.kind === "fallback") return sellFallback(job, trade, run, (href) => router.push(href));
    // A pending sale is cut too, so 50% twice never sells it all; a failed sale or a newer read undoes the cut.
    setSpent((current) => new Map(current).set(job.key, spend(current.get(job.key), job.from, job.atoms)));
    refresh();
    if (!outcome.toasted) soldToast(job, outcome.sent);
  }, [refresh, run, router, trade]);

  const onDone = useCallback((job: SellJob) => setJobs((current) => current.filter((each) => each.id !== job.id)), []);

  const onSellGo = (key: string) => {
    const coin = held(key);
    const plan = coin ? planNow(coin) : undefined;
    const pct = selling?.key === key ? selling.pct : null;
    if (!coin || !plan || pct === null || busy.has(key) || typeof coin.decimals !== "number") return;
    if (plan.route === "sheet") return openSheet(coin, "sell");
    const from = coin.balance;
    const left = unsold(from, spent.get(key));
    if (left === "0") {
      kitToast({ text: <>All your <KitToastStrong>{coin.symbol}</KitToastStrong> is sold</> }, { id: `sell:${key}` });
      // If a pending sale failed on chain, the cut would hold forever: drop it and read the balance again.
      forgetSpent(key);
      refresh();
      return;
    }
    // A percentage of dust can floor to nothing: sell what is left.
    const cut = sellAtoms(left, pct);
    const atoms = cut > 0n ? cut : BigInt(left);
    next.current += 1;
    const job: SellJob = {
      id: next.current,
      key,
      href: coinPagePath(coin.coin_type),
      coin: { coin_type: coin.coin_type, symbol: coin.symbol, decimals: coin.decimals, icon_url: coin.icon_url ?? null },
      route: plan.route === "curve" ? { kind: "curve", launchId: plan.launchId } : { kind: "swap" },
      atoms,
      amount: atomsDecimal(atoms, coin.decimals),
      slippageBps: home.quick.slippageBps,
      from,
    };
    setBusy((current) => new Set(current).add(key));
    setJobs((current) => [...current, job]);
    loadRunner();
  };

  const onBuy = (key: string) => {
    const coin = held(key);
    if (!coin) return;
    const href = coinPagePath(coin.coin_type);
    const go = (buy: RowBuy | null) => buy ? tap(buy, { key, href, symbol: coin.symbol }) : router.push(href);
    const row = boardCoin(board?.board, coin.coin_type, coinKey);
    if (!trading) return router.push(href);
    if (row) return go(heldBuy(coin, boardPlan(row, nowMs, coinKey), home.quick, balances));
    void resolve(coin).then((plan) => go(heldBuy(coin, plan, home.quick, balances)));
  };

  const sellView = (coin: PortfolioCoin): PortfolioSellView | null => {
    if (selling?.key !== coin.coin_type) return null;
    const plan = planNow(coin);
    const out = plan ? sellOut(plan) : null;
    const copy = selling.pct !== null && out
      ? sellCopy({ pct: selling.pct, symbol: coin.symbol, valueUsd: coin.value_usd === null ? null : Number(coin.value_usd), out, slippageBps: home.quick.slippageBps, hidden })
      : null;
    return { pct: selling.pct, line: copy?.line ?? null, go: copy?.go ?? "", busy: busy.has(coin.coin_type) };
  };

  const coinView = (coin: PortfolioCoin): DesktopPortfolioCoin => {
    const base = portfolioCoinOf(coin, hidden);
    const mark = ticks.marks[`gain:${coin.coin_type}`];
    // Before a coin off the board is resolved, its ⚡ reads as a swap would spend.
    const plan = planNow(coin) ?? { route: "swap" as const };
    const bolt = boltOf(coin, heldBuy(coin, plan, home.quick, balances));
    return {
      ...base,
      gain: base.gain && mark ? { ...base.gain, tick: mark.tick, fx: mark.fx } : base.gain,
      buy: { label: bolt.label, amount: bolt.amount, coin: bolt.coin, busy: home.buys.busy.has(coin.coin_type), disabled: !trading || bolt.disabled },
      selling: sellView(coin),
    };
  };

  const figures = signedIn ? dockFigures(state, hidden) : null;
  const todayMark = ticks.marks.today;
  const profileHref = viewer.callsign ? profilePath(viewer.callsign) : gate.signInHref;
  const desktop: Portfolio["desktop"] = figures ? {
    total: figures.total,
    compactTotal: figures.compactTotal,
    today: figures.today && todayMark ? { ...figures.today, tick: todayMark.tick, fx: todayMark.fx } : figures.today,
    ...partialNote(figures),
    presaleFunds: presaleFundsNote(state, hidden),
    ...sheetCoins(coins ? coins.map(coinView) : null, state, hidden, group, setGroup),
    profileHref,
    ...funds,
    onSell,
    onBuy,
    onSellPct,
    onSellGo,
    open,
    onOpenChange: setOpen,
  } : null;

  const phone = signedIn ? phoneView(state, hidden, coins, figures, profileHref) : null;

  return {
    state,
    desktop,
    phone,
    runner: Runner ? <Runner jobs={jobs} onDone={onDone} onSettled={onSettled} /> : null,
    open,
    setOpen,
    toggle: () => setOpen(!open),
  };
}

/** The phone sheet once the read is in. */
function phoneView(state: PortfolioSummaryState, hidden: boolean, coins: readonly PortfolioCoin[] | null, figures: ReturnType<typeof dockFigures>, profileHref: string): Portfolio["phone"] {
  if (state.status !== "ready") return null;
  const wallet = phoneWallet(state, hidden);
  return {
    // The sheet shows cents, as the dock does; the header pill keeps whole dollars.
    total: figures?.total ?? wallet.value,
    today: wallet.today,
    ...partialNote(figures),
    presaleFunds: presaleFundsNote(state, hidden),
    balances: walletBalances(state.summary, coins, hidden),
    profileHref,
  };
}

/**
 * The ⚡'s button, as the board draws it: the amount and the coin one tap spends ("⚡ 5 ⬡"), and
 * the words that say so in full, or why it cannot. Without an amount it is the plain "Buy" button.
 */
function boltOf(coin: PortfolioCoin, buy: RowBuy | null): Readonly<{ label: string; amount?: string; coin?: PayCoin; disabled: boolean }> {
  const name = coin.name ?? coin.symbol;
  if (!buy) return { label: `Buy ${name}`, disabled: false };
  // One wording for every bolt on Home, so a short one says what the wallet holds here too.
  return { amount: buy.pill.amount, coin: buy.pill.coin, label: quickBuyLabel(buy.pill, name), disabled: !buy.pill.enough };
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

/**
 * The sheet's coins and its group chips: the wallet's cash over the holdings, in the chips' order
 * and narrowed to the group picked. Null holdings (the full read is still out) keep its loading row.
 */
function sheetCoins(rows: readonly DesktopPortfolioCoin[] | null, state: PortfolioSummaryState, hidden: boolean, group: string, onValue: (id: string) => void): Pick<DesktopPortfolioProps, "coins" | "tabs"> {
  if (rows === null) return { coins: null };
  const grouped = portfolioGrouping([...cashCoins(state, hidden), ...rows], group);
  if (!grouped.chips) return { coins: grouped.rows };
  return { coins: grouped.rows, tabs: { items: grouped.chips, value: grouped.group, onValue } };
}

/** What the dock and the wallet sheet say after a total that leaves unpriced holdings out. */
function partialNote(figures: ReturnType<typeof dockFigures>): Pick<DesktopPortfolioProps, "partial"> {
  return figures?.partial === true ? { partial: PARTIAL_BALANCE_NOTE } : {};
}

function priceOf(prices: LivePrices, coin: PortfolioCoin): number | undefined {
  const type = coinKey(coin.coin_type);
  return type ? prices.get(type) : undefined;
}

const noToken = async () => null;

/**
 * The shell reads the summary view, which has no coin rows at all. The portfolio sheet's rows ("In $X" and the
 * gain) and the wallet sheet's lines need the full read: one request when either opens (shared and kept a minute).
 * `holdings` is that read, the summary if it fails, null while it loads; `owned` is the best read there is.
 */
function useHoldings(input: Readonly<{ token: AccessTokenSource | undefined; signedIn: boolean; open: boolean; walletOpen: boolean; summary: SocialPortfolio | null }>) {
  const { token, signedIn, open, walletOpen, summary } = input;
  const client = useAppQueryClient();
  const wanted = signedIn && (open || walletOpen) && token !== undefined;
  const full = useQuery({ ...portfolioQuery(token ?? noToken, undefined, false), enabled: wanted, retry: false }, client);
  const holdings = full.data ?? (full.isError ? summary : null);
  return { holdings, owned: holdings ?? summary };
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
function usePortfolioPrices(portfolio: SocialPortfolio | null): LivePrices {
  const [prices, setPrices] = useState<LivePrices>(() => new Map());
  const wanted = portfolioPriceCoins(portfolio, coinKey).filter((type) => displayPriceCoinSchema.safeParse(type).success);
  const subscriptionKey = wanted.join("|");
  useEffect(() => {
    if (!subscriptionKey) return;
    const priceCoins = subscriptionKey.split("|");
    const receive = (frame: DisplayPriceFrame) => setPrices((previous) => withFrame(previous, priceCoins, frame));
    const subscription = tabMarketStream()?.subscribe({ pools: [], priceCoins, expected: null, listener: { state: () => {}, prices: receive } });
    return () => subscription?.stop();
  }, [subscriptionKey]);
  return prices;
}

function withFrame(previous: LivePrices, priceCoins: readonly string[], frame: DisplayPriceFrame): LivePrices {
  let next: Map<string, number> | null = null;
  for (const price of frame.prices) {
    const type = coinKey(price.coin_type);
    const usd = Number(price.usd_price);
    if (!type || !priceCoins.includes(type) || !(usd > 0) || previous.get(type) === usd) continue;
    next ??= new Map(previous);
    next.set(type, usd);
  }
  return next ?? previous;
}

/** Today's move and each gain, counted per update so the figure flashes its direction once. */
function useTicks(state: PortfolioSummaryState, coins: readonly PortfolioCoin[] | null): Ticks {
  const [seen, setSeen] = useState<Ticks>(NO_TICKS);
  const figures: Record<string, number | null> = { today: state.status === "ready" ? state.summary.today?.usd ?? null : null };
  for (const coin of coins ?? []) figures[`gain:${coin.coin_type}`] = coin.pnl_usd === null ? null : Number(coin.pnl_usd);
  const updated = nextTicks(seen, figures);
  // React's "adjust state while rendering": set only when a figure moved, so it settles at once.
  if (updated !== seen) setSeen(updated);
  return updated;
}

