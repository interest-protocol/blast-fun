"use client";

/*
 * The V2 Swap dialog, wired: the board's dialog (`blocks/home/swap`) over the V1 swap controller
 * (`SwapAggregator.tsx`), so it shares the V1 quote, price protection, and trade path.
 * A press requests the executable quote immediately. A coin still
 * on its bonding curve (bought for, or sold into, its curve's quote coin) trades on the coin page's
 * curve controller instead (`SwapCurve.tsx`), the path quick buy uses: the aggregator has no pool for it.
 *
 * Requests: none while closed. Open, the identity read (cached 5 s) and the V1 controller's quotes
 * (the browser's route while typing, one sealed server quote per press); a search asks the coins
 * route once per settled query (250 ms) and shares the V1 picker's one-minute cache. The picker and
 * desktop quick picks share Home's Trending read. Away from Home the open picker also reads
 * the cached board once for New and Graduated, without Home's polling. A coin with no launch id from its opener asks the
 * shared curve-launch read once (cached per coin); a curve coin reads its launch from Sui once per
 * open (see `SwapCurve.tsx`).
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { lazy, Suspense, use, useCallback, useEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";
import { SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS } from "@blast/core/web/contracts/trades.ts";
import { DEFAULT_SLIPPAGE_BPS } from "#web/components/launchpad/trade/amount.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useReadWhileOpen } from "#web/lib/use-read-while-open.ts";
import { swapDock } from "#web/components/blast-ui/blocks/home/swap/swap-dock.tsx";
import { SwapDialog, type SwapDialogView, type SwapPicker, type PickerFeedback, type SwapSide } from "#web/components/blast-ui/blocks/home/swap/SwapDialog.tsx";
import type { AmountPick } from "#web/components/blast-ui/preset-prefs.ts";
import { idleCode } from "#web/components/blast-ui/idle-code.ts";
import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import type { Curve } from "#web/components/launchpad/trade/curve-read.ts";

import { curveLaunchQuery } from "../../blast-mode/workspace/panels/curve-launch.ts";
import { priceText, type WalletCoinView } from "../../coins/coin-model.ts";
import { presaleOf, type OpenPresale } from "../../coins/pay-route.ts";
import { useLiveTradeCoin } from "../../coins/use-live-trade-coin.ts";
import { fetchListedTradeCoins } from "../../coins/swap-client.ts";
import { tradableCoinView } from "../../coins/swap-model.ts";
import type { CommitDraft } from "../../commit/CommitPanel.tsx";
import { PresalePageLink } from "../../commit/PresalePageLink.tsx";
import { useQuoteUsd } from "../../prices/use-quote-usd.ts";
import { appHomeQuery } from "../app-home-client.ts";
import { LAUNCHES_WINDOW, liveFigures } from "../app-home-model.ts";
import { boardCoins } from "../desktop/desktop-home-model.ts";
import { useHomeTradingPortfolio } from "../use-trading-portfolio.ts";
import { trendingPageOptions } from "../use-trending-page.ts";
import { useTrendingRead } from "../use-trending-read.ts";
import { useOpenSignIn, useSocialViewer } from "../../SignInGate.tsx";
import { exactMaxAmount, selectedSellPreset, sellPresetAmount, typedAmount, type TradeAmount } from "../../trade/trade-ticket.ts";
import {
  actionView, canPickCoin, canPress, cashTradeCoin, choosePair, OPEN_AMOUNT, openingPair, parseSwapSlippage, payBalance,
  pickedCoin, pickerView, portfolioCoinViews, quickPicks, SLIPPAGE_REASON, swapCoinOf, swapKind, swapTitle, usdFigure, withRecent,
  type SwapControls, type SwapMarket, type SwapOpen, type SwapPair,
} from "./swap-dialog-model.ts";
import { trendingSwapMarkets } from "./swap-market-model.ts";
import { curveCandidate, curveRoute, givenLaunchId, keepCurveSelection, quoteCoinOf, resolvedCurveLaunch, switchedAmount, withQuoteCoin, type CurveRoute } from "./swap-curve-model.ts";
import type { SwapTradeEnd } from "./use-swap-trading.ts";

// The trade paths bring the chain client and its cryptography, and few swaps are for a presale, so none is part of a
// page's first load. While a module loads, the form is drawn and only a coin can be chosen (`SwapLoading`).
const CurveSwap = lazy(() => import("./SwapCurve.tsx").then(
  ({ CurveSwap }) => ({ default: CurveSwap }),
  () => ({ default: TradingUnavailable }),
));

const loadAggregator = () => import("./SwapAggregator.tsx");
const AggregatorSwap = lazy(() => loadAggregator().then(
  ({ AggregatorSwap }) => ({ default: AggregatorSwap }),
  () => ({ default: TradingUnavailable }),
));

const PresaleForm = lazy(() => import("../../commit/PresaleForm.tsx").then(
  ({ PresaleForm }) => ({ default: PresaleForm }),
  () => ({ default: PresalePageLink }),
));

/** Ordinary swaps are the common press: their code is here before it, once the page has settled. */
function warmAggregator() {
  loadAggregator().catch(() => undefined);
}

type ControlledView = Readonly<{ pair: SwapPair; children: (controls: SwapControls) => ReactNode }>;

// Only a failed download reaches this view. The swap remains dismissible with no signer mounted.
function TradingUnavailable({ pair, children }: ControlledView) {
  return <>{children(unavailableControls(pair))}</>;
}

type SwapOpener = SwapOpen & Readonly<{ fromShortcut?: boolean }>;
type SwapRequest = SwapOpener & Readonly<{ id: number }>;
export type SwapHostProps = Readonly<{
  request: SwapRequest | null;
  onClose: () => void;
  /** Reads the eligible board rows with live figures, for the picker and the bought coin's price, while the dialog is open. */
  markets?: () => readonly SwapMarket[];
  trendingLimit?: number;
  desktopQuickPicks?: boolean;
  /** A trade filled: the screen's celebration. */
  onTraded?: (end: SwapTradeEnd) => void;
}>;

/**
 * Opens the Swap dialog: `open()` (Swap), `open({ to })` (buy that coin), `open({ from })` (sell it).
 * Signed out, it runs the shell's sign-in unless this entry point already offers a guest preview.
 */
export function useSwap({ guestPreview = false }: Readonly<{ guestPreview?: boolean }> = {}) {
  const viewer = useSocialViewer();
  const signIn = useOpenSignIn();
  const [request, setRequest] = useState<SwapRequest | null>(null);
  const open = useCallback((what: SwapOpener = {}) => {
    if (!viewer.signedIn && !guestPreview) {
      signIn();
      return;
    }
    setRequest({ ...what, id: Date.now() });
  }, [viewer.signedIn, guestPreview, signIn]);
  const onClose = useCallback(() => setRequest(null), []);
  return { open, host: { request, onClose } } as const;
}

/** Swap for the whole shell: the rail and the phone's tab, a cash row in the portfolio (from that coin), and the Swap key over the open portfolio. */
export function useSwapActions(open: (what?: SwapOpener) => void) {
  useShellAction("openHomeSwap", (coinType) => open(coinType ? { from: cashTradeCoin(coinType) } : {}));
  useShellAction("openSwapByKey", () => open({ fromShortcut: true }));
}

export function SwapHost({ request, onClose, markets, trendingLimit = HOME_PAGE_DEFAULT, desktopQuickPicks = false, onTraded }: SwapHostProps) {
  // The last request stays drawn while the dialog closes; a new one starts afresh.
  const [shown, setShown] = useState(request);
  if (request !== null && request !== shown) setShown(request);
  const [recent, setRecent] = useState<readonly WalletCoinView[]>([]);
  useEffect(() => idleCode(warmAggregator), []);
  if (shown === null) return null;
  return <SwapSession key={shown.id} active={request !== null} desktopQuickPicks={desktopQuickPicks} markets={markets} onClose={onClose} onRecent={(coin) => setRecent((list) => withRecent(list, coin))} onTraded={onTraded} recent={recent} request={shown} trendingLimit={trendingLimit} />;
}

type Picking = Readonly<{ side: SwapSide; query: string }>;

type SessionProps = Readonly<{
  request: SwapRequest;
  active: boolean;
  onClose: () => void;
  markets?: SwapHostProps["markets"];
  trendingLimit: number;
  desktopQuickPicks: boolean;
  recent: readonly WalletCoinView[];
  onRecent: (coin: WalletCoinView) => void;
  onTraded?: (end: SwapTradeEnd) => void;
}>;

/** The dialog's own state (the pair, the amount, the picker), and the controller that trades the pair. */
type ViewState = Omit<SessionProps, "markets"> & Readonly<{
  markets: readonly SwapMarket[];
  marketFeedback?: PickerFeedback;
  held: readonly WalletCoinView[];
  trending: readonly SwapMarket[];
  trendingFeedback: NonNullable<SwapPicker["trendingFeedback"]>;
  retryTrending: () => Promise<void>;
  pair: SwapPair;
  setPair: (pair: SwapPair) => void;
  field: TradeAmount;
  setField: (field: TradeAmount) => void;
  picking: Picking | null;
  setPicking: Dispatch<SetStateAction<Picking | null>>;
  slippage: string;
  slippageBps: number | null;
  setSlippage: (draft: string) => void;
  detailsOpen: boolean;
  setDetailsOpen: (open: boolean) => void;
  /** What was typed into a presale's form, kept while its coin list is open. */
  saleDraft: SaleDraft | null;
  setSaleDraft: (draft: SaleDraft) => void;
  /** A buy into a presale is on its way from this window. */
  setBuyingSale: (buying: boolean) => void;
}>;
type SaleDraft = Readonly<{ presaleId: string; draft: CommitDraft }>;

/**
 * A coin still in presale has no market, so its own form stands here (`PresaleForm`). A coin on its bonding curve
 * trades on the curve controller (the path quick buy uses); everything else, graduated coins and sale coins with a
 * pool included, on the V1 swap controller.
 */
function SwapSession(props: SessionProps) {
  const { request, active, onTraded } = props;
  const portfolio = useHomeTradingPortfolio(active);
  const held = useMemo(() => portfolioCoinViews(portfolio), [portfolio]);
  const [chosen, setPair] = useState<SwapPair>(() => openingPair(request, held));
  const [buyingSale, setBuyingSale] = useState(false);
  const [field, setField] = useState<TradeAmount>(() => typedAmount(chosen.pay.key === "sui" && !request.from ? OPEN_AMOUNT : "", chosen.pay.decimals));
  const pair = useLivePair(chosen, active && !buyingSale);
  if (inSale(chosen) && !inSale(pair)) {
    // The coin trades now, and the pair is an ordinary one.
    setPair(pair);
    // The trader was typing in the presale's form: an older amount of Swap's own must not appear under a live button.
    setField(typedAmount("", pair.pay.decimals));
  }
  const [picking, setPicking] = useState<Picking | null>(request.side ? { side: request.side, query: "" } : null);
  const [migrated, setMigrated] = useState<ReadonlySet<string>>(() => new Set());
  const { markets, marketFeedback } = usePickerMarkets(props.markets, active, picking !== null);
  const choosingReceive = props.desktopQuickPicks && pair.get === null;
  const { trending, trendingFeedback, retryTrending } = useSwapTrending(props.trendingLimit, active && (picking !== null || choosingReceive));
  const { route, retryRoute, attempt } = useCurveRoute(pair, request, active, migrated);
  const [slippageDraft, setSlippage] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [saleDraft, setSaleDraft] = useState<SaleDraft | null>(null);
  const defaultBps = route.kind === "curve" ? Number(DEFAULT_SLIPPAGE_BPS) : SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS;
  const slippage = slippageDraft ?? String(defaultBps / 100);
  const slippageBps = slippageDraft === null ? defaultBps : parseSwapSlippage(slippageDraft);

  const ended = (end: SwapTradeEnd) => {
    if (end.status === "traded") onTraded?.(end);
  };
  const flipTo = (next: TradeAmount) => {
    setPair((current) => current.get === null ? current : { pay: current.get, get: current.pay });
    setField(next);
  };
  const state: ViewState = { ...props, markets, marketFeedback, held, trending, trendingFeedback, retryTrending, pair, setPair, field, setField, picking, setPicking, slippage, slippageBps, setSlippage, detailsOpen, setDetailsOpen, saleDraft, setSaleDraft, setBuyingSale };

  const sale = presaleOf(pair.get);
  if (sale) return (
    <Suspense fallback={<SwapLoading state={state} />}>
      <SwapView controls={waitingControls(pair)} sale={sale} state={state} />
    </Suspense>
  );
  if (route.kind === "curve") {
    // The curve read names its quote coin: the other side becomes it; a coin that left its curve goes to the swap.
    const onCurve = (curve: Curve) => {
      const quote = quoteCoinOf(curve.launch.quoteType, held);
      if (curve.launch.lifecycle === "Migrated" || quote === null) {
        setMigrated((current) => new Set(current).add(route.coin.coinType));
        return;
      }
      const next = withQuoteCoin(pair, route.direction, quote);
      if (next === null) return;
      setPair(next);
      if (next.pay.coinType !== pair.pay.coinType) setField(typedAmount(switchedAmount(next, route.direction), next.pay.decimals));
    };
    return (
      <Suspense fallback={<SwapLoading state={state} />}>
        <CurveSwap active={active} coin={route.coin} direction={route.direction} field={field} key={`${route.launchId}:${attempt}`} launchId={route.launchId} onCurve={onCurve} onEnd={ended} onFlip={flipTo} onReset={() => setField(typedAmount("", pair.pay.decimals))} pair={pair} retryRoute={retryRoute} slippageBps={slippageBps}>
          {(controls) => <SwapView controls={controls} state={state} />}
        </CurveSwap>
      </Suspense>
    );
  }
  if (route.kind === "pending") return <SwapView controls={waitingControls(pair)} state={state} />;
  return (
    <Suspense fallback={<SwapLoading state={state} />}>
      <AggregatorSwap active={active} field={field} onEnd={ended} onField={setField} onFlip={flipTo} pair={pair} retryRoute={retryRoute} slippageBps={slippageBps}>
        {(controls) => <SwapView controls={controls} state={state} />}
      </AggregatorSwap>
    </Suspense>
  );
}

const inSale = (pair: SwapPair) => presaleOf(pair.get) !== null;

/** The pair as the bought coin's presale stands. A buy under way keeps the form it was sent from. */
function useLivePair(chosen: SwapPair, follows: boolean): SwapPair {
  const get = useLiveTradeCoin(chosen.get, follows && inSale(chosen));
  return useMemo(() => get === chosen.get ? chosen : { ...chosen, get }, [chosen, get]);
}

const noMarkets = () => null;

/** Home lends its live lanes. Other pages need the same rows only while picking. */
function usePickerMarkets(markets: SwapHostProps["markets"], active: boolean, picking: boolean) {
  const lent = useReadWhileOpen(active, markets ?? noMarkets);
  const board = useQuery({
    ...appHomeQuery(LAUNCHES_WINDOW),
    enabled: markets === undefined && active && picking,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  }, useAppQueryClient());
  const rows = useMemo(() => lent ?? boardCoins(board.data?.columns ?? null, liveFigures, board.dataUpdatedAt).markets,
    [lent, board.data, board.dataUpdatedAt]);
  const marketFeedback = markets === undefined && !board.data
    ? pickerFeedback(board, "Markets didn’t load.")
    : undefined;
  return { markets: rows, marketFeedback };
}

function pickerFeedback(read: Pick<UseQueryResult, "error" | "errorUpdatedAt" | "refetch" | "isFetching">, fallback: string): PickerFeedback {
  return {
    // A refetch clears error immediately. Keep its Retry button and focus until the next answer.
    message: read.error ? publicErrorMessage(read.error, fallback) : read.errorUpdatedAt ? fallback : null,
    fetching: read.isFetching,
    retry: () => { void read.refetch({ cancelRefetch: false }); },
  };
}

/** Both Swap entry points observe the same Home ranking and its retry state. */
function useSwapTrending(limit: number, enabled: boolean) {
  const { read: ranking, failed, waiting, recovering, retry: retryTrending } = useTrendingRead({
    ...trendingPageOptions("24h", "trending", limit, enabled),
    refetchOnWindowFocus: false,
    retry: false,
  });
  const trending = useMemo(() => ranking.data ? trendingSwapMarkets(ranking.data.coins, ranking.dataUpdatedAt) : [], [ranking.data, ranking.dataUpdatedAt]);
  const fetching = ranking.fetchStatus !== "idle";
  const rankingError = ranking.error ?? ranking.failureReason;
  const needsRetry = ranking.isError || failed || waiting || recovering;
  const trendingFeedback = {
    fetching,
    waiting,
    message: needsRetry && (rankingError !== null || waiting || !fetching)
      ? publicErrorMessage(rankingError, "Trending didn’t load.")
      : null,
  };
  return { trending, trendingFeedback, retryTrending };
}

/** Resolve the selected coin from a known launch or the shared curve lookup before allowing a trade. */
function useCurveRoute(
  pair: SwapPair, request: SwapOpen, active: boolean, migrated: ReadonlySet<string>,
): Readonly<{ route: CurveRoute; retryRoute: (() => void) | null; attempt: number }> {
  const setup = use(CurveTradeSetupContext);
  const candidate = curveCandidate(pair);
  const enabled = setup?.availability.status === "available";
  const coinType = enabled ? candidate?.coin.coinType ?? null : null;
  const { selection, retry, attempt } = useCurveSelection(coinType, request, active, migrated);
  const route = curveRoute({ candidate, enabled, selection, migrated });
  const canRetry = coinType !== null && !migrated.has(coinType) && selection !== null;
  const retryRoute = canRetry ? retry : null;
  return { route, retryRoute, attempt };
}

/** Hold a resolved route for the selected coin until the trader rechecks an unavailable quote. */
function useCurveSelection(
  coinType: string | null, request: SwapOpen, active: boolean, migrated: ReadonlySet<string>,
) {
  const client = useAppQueryClient();
  const [selection, setSelection] = useState<ReturnType<typeof keepCurveSelection>>(null);
  const [retryAttempt, setRetryAttempt] = useState<Readonly<{ coinType: string; count: number }> | null>(null);
  const retrying = retryAttempt?.coinType === coinType;
  if (retryAttempt !== null && !retrying) setRetryAttempt(null);
  const alreadySelected = selection?.coinType === coinType;
  const knownLaunch = coinType === null ? null : givenLaunchId(request, coinType);
  const given = alreadySelected || retrying ? null : knownLaunch;
  const lookup = useQuery({
    ...curveLaunchQuery(client, { chain: "sui", network: "mainnet", coin_type: coinType ?? "", presale_id: null }),
    enabled: active && coinType !== null && !alreadySelected && given === null && !migrated.has(coinType),
  }, client);
  const read = curveLookupResult(lookup, retrying, knownLaunch);
  const next = keepCurveSelection(selection, coinType, given, read);
  if (next !== selection) setSelection(next);
  const attempt = retryAttempt?.count ?? 0;
  const retry = () => {
    if (coinType === null) return;
    void lookup.refetch({ cancelRefetch: false });
    // Read the Sui object again even if the lookup resolves the same launch before the next paint.
    setRetryAttempt({ coinType, count: attempt + 1 });
    setSelection(null);
  };
  return { selection: next, retry, attempt };
}

/** Prefer a usable aggregator quote after a failed summary. Retry may take a cached launch to the chain. */
function curveLookupResult(lookup: UseQueryResult<string | null>, retrying: boolean, knownLaunch: string | null) {
  return {
    pending: lookup.isPending || lookup.fetchStatus !== "idle" || lookup.isPlaceholderData,
    launchId: resolvedCurveLaunch(lookup, retrying, knownLaunch),
  };
}

const NO_FACTS = { minimum: null, blastFee: null, network: null, rate: null, slippage: null, route: null };

/** The trading code did not come: the swap stays dismissible, and the button reloads the page. */
function unavailableControls(pair: SwapPair): SwapControls {
  return {
    ...waitingControls(pair),
    reading: false,
    quoteError: "Couldn’t load trading.",
    cta: { label: "Reload page", enabled: true, busy: false, action: "retry" },
    press: () => window.location.reload(),
  };
}

/** How long the trading code may take before the dialog offers a reload: a stalled download never fails by itself. */
const TRADING_CODE_LATE_MS = 10_000;

/**
 * The trading code is on its way. The dialog mounts again when it is here, and only that code knows
 * the exact balance, so no amount, share or Flip before. The chosen coin is the session's: it can be picked now.
 */
function SwapLoading({ state }: Readonly<{ state: ViewState }>) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), TRADING_CODE_LATE_MS);
    return () => clearTimeout(timer);
  }, []);
  const controls = late ? unavailableControls(state.pair) : waitingControls(state.pair);
  return <SwapView choosable controls={{ ...controls, locked: true }} state={state} />;
}

/** Draw the pair without allowing execution until the route is known. */
function waitingControls(pair: SwapPair): SwapControls {
  return {
    cta: { label: "", enabled: false, busy: false, action: "trade" },
    successful: false, pending: false, waiting: false, review: null, quoteError: null, rows: { facts: NO_FACTS }, reading: pair.get !== null,
    locked: false, inCoin: pair.pay, inBalanceShown: pair.pay.atoms > 0n, inBalancePending: false, usesExactBalance: false,
    panels: { inUsd: null, out: { text: "0", muted: true }, outUsd: null }, press: () => undefined, flip: () => undefined,
  };
}

function usePickerSearch({ picking, active, marketFeedback }: ViewState) {
  const query = picking?.query.trim() ?? "";
  const settled = useSettledQuery(query, active && picking !== null);
  const search = useSearchResults(settled, active && query === settled);
  const searchResults = query === settled && (search.isSuccess || search.data?.length) ? search.data ?? null : null;
  const pickerFeedbackState = query === "" ? marketFeedback
    : query === settled && !search.isSuccess ? pickerFeedback(search, "Search didn’t load.") : undefined;
  return { searchResults, pickerFeedbackState };
}

/** `choosable`: a locked form whose missing coin can still be chosen. */
function SwapView({ controls, state, sale, choosable = false }: Readonly<{ controls: SwapControls; state: ViewState; sale?: OpenPresale; choosable?: boolean }>) {
  const { active, onClose, markets, trending, recent, onRecent, held, pair, setPair, field, setField, picking, setPicking } = state;
  const { amountsHidden } = useShellPrefs();
  const choosingLocked = controls.locked || controls.waiting;
  const canPick = (side: SwapSide) => !choosingLocked || (choosable && side === "get" && pair.get === null);

  const { searchResults, pickerFeedbackState } = usePickerSearch(state);

  const pairFor = (side: SwapSide) => ({
    current: side === "pay" ? pair.pay.coinType : pair.get?.coinType ?? null,
    opposite: side === "pay" ? pair.get?.coinType ?? null : pair.pay.coinType,
    oppositeQuote: controls.curveQuote?.side === side ? controls.curveQuote.coinType : undefined,
  });
  const available = [...markets, ...trending];
  const receive = pairFor("get");
  const picks = quickPicks(pair.pay, trending, held, (coinType) => canPickCoin(coinType, receive));
  const choose = (key: string, side: SwapSide) => {
    if ((choosingLocked && !choosable) || !canPickCoin(key, pairFor(side))) return;
    const coin = pickedCoin(key, pair, { held, recent, markets: available, results: searchResults });
    if (coin === null) return;
    const next = choosePair(pair, side, coin);
    setPair(next.pair);
    if (next.clear) setField(typedAmount("", next.pair.pay.decimals));
    onRecent(coin);
    setPicking(null);
  };

  const kind = swapKind(pair);
  const market = pair.get ? available.find((each) => each.coin.coin_type === pair.get!.coinType) : undefined;
  const price = useBuyPrice(active && kind === "buy" && !sale ? pair.get : null, market);
  const { action, error, notice } = actionView(pair, controls);
  const shownAmount = controls.successful ? "" : field.typed;
  const view: SwapDialogView = {
    title: swapTitle(pair, picking?.side ?? null),
    payLabel: kind === "sell" ? "You sell" : "You pay",
    price,
    picker: picking === null ? null : pickerView({ ...pairFor(picking.side), side: picking.side, query: picking.query, recent, held, markets, trending, trendingFeedback: state.trendingFeedback, results: searchResults, hidden: amountsHidden }),
    pay: payView(pair, controls, shownAmount, amountsHidden),
    get: getSide(pair, controls.panels, market, amountTyped(shownAmount), picks, controls.successful),
    flip: { off: pair.get === null || choosingLocked },
    locked: choosingLocked,
    picked: (percents) => controls.successful ? null : selectedSellPreset(field, controls.inCoin, percents),
    // No share to take of a zero balance, nor of one still being read: the amount known until then may be an old one.
    empty: controls.inBalancePending || (controls.inBalanceShown && !controls.inCoin.atoms),
    error, notice,
    rows: controls.rows,
    waiting: controls.reading,
    detailsOpen: state.detailsOpen,
    ...slippageView(state, controls, choosingLocked, action),
  };

  const onPress = () => {
    if (!canPress(view.action)) return;
    controls.press(controls.curveMinimumOut);
  };

  return (
    <SwapDialog
      form={sale && <SwapPresale sale={sale} state={state} />}
      onAmount={(text) => setField(typedAmount(text, controls.inCoin.decimals))}
      onBack={() => setPicking(null)}
      onChoose={choose}
      onFlip={() => { if (!view.flip.off) controls.flip(); }}
      onOpenChange={(open) => { if (!open) onClose(); }}
      onPick={(side) => { if (canPick(side)) setPicking({ side, query: "" }); }}
      onPreset={(pick) => setField(presetField(pick, controls.inCoin, controls.usesExactBalance))}
      onPress={onPress}
      onQuery={(text) => setPicking((current) => current && { ...current, query: text })}
      onQueryEnter={() => {
        const first = view.picker?.groups[0]?.rows[0];
        if (first && picking?.query.trim()) choose(first.coin.key, picking.side);
      }}
      onSlippage={(draft) => { if (!view.slippage.readOnly) state.setSlippage(draft); }}
      onDetailsOpen={state.setDetailsOpen}
      onTrendingRetry={state.retryTrending}
      pickerFeedback={pickerFeedbackState}
      selectAmountOnOpen={state.request.fromShortcut && pair.get === null}
      open={active}
      view={view}
    />
  );
}

/** The presale's form in Swap's own window: its coin still opens Swap's list, and its button keeps Swap's place. */
function SwapPresale({ sale, state: { active, onClose, pair, setPicking, saleDraft, setSaleDraft, setBuyingSale } }: Readonly<{ sale: OpenPresale; state: ViewState }>) {
  const { presaleId } = sale;
  return pair.get && <PresaleForm active={active} coin={pair.get} draft={saleDraft?.presaleId === presaleId ? saleDraft.draft : undefined} onChangeCoin={() => setPicking({ side: "get", query: "" })}
    onClose={onClose} onDraftChange={(draft) => setSaleDraft({ presaleId, draft })} onPendingChange={setBuyingSale} payCoin={pair.pay} place={SWAP_PLACE} sale={sale} />;
}
const SWAP_PLACE = { dock: swapDock };

function slippageView(
  state: ViewState, controls: SwapControls, locked: boolean, action: SwapDialogView["action"],
): Pick<SwapDialogView, "slippage" | "action"> {
  const valid = state.slippageBps !== null;
  return {
    slippage: {
      value: state.slippage,
      invalid: !valid,
      readOnly: locked || controls.review?.sealed === true,
    },
    action: valid ? action : { ...action, block: { reason: SLIPPAGE_REASON, field: "slippage" } },
  };
}

/** Keep failed searches distinct from a successful empty answer. */
function useSearchResults(query: string, active: boolean) {
  return useQuery({
    queryKey: queryKeys.tradeCoins(query, null),
    queryFn: ({ signal }) => fetchListedTradeCoins({ q: query }, signal),
    staleTime: 60_000,
    retry: false,
    enabled: active && query !== "",
    select: (page) => page.coins.map(tradableCoinView),
  }, useAppQueryClient());
}

function amountTyped(text: string): boolean {
  return text !== "" && Number(text.replace(/,/g, "")) > 0;
}

/** The pay line: what the trader typed, their balance (or a skeleton while it is read) and its dollar worth. */
function payView(pair: SwapPair, controls: SwapControls, typed: string, hidden: boolean): SwapDialogView["pay"] {
  return {
    coin: swapCoinOf(pair.pay),
    amount: typed,
    balance: payBalance(controls.shownCoin ?? controls.inCoin, controls.inBalanceShown, hidden),
    balancePending: controls.inBalancePending,
    usd: usdFigure(controls.panels.inUsd, amountTyped(typed)),
  };
}

/** The search text once typing settles (250 ms), so a word asks the coins route once. */
function useSettledQuery(text: string, enabled: boolean): string {
  const next = enabled ? text.trim() : "";
  const [settled, setSettled] = useState("");
  useEffect(() => {
    if (next === "") return;
    const timer = setTimeout(() => setSettled(next), 250);
    return () => clearTimeout(timer);
  }, [next]);
  return next === "" ? "" : settled;
}

/** V1's preset rule: Max of an exact balance is that balance, fixed. */
function presetField(value: AmountPick, coin: WalletCoinView, exact: boolean): TradeAmount {
  const preset = sellPresetAmount(value, coin);
  if (!exact || preset.mode !== "all") return preset;
  return exactMaxAmount(coin);
}

/** The bought coin's price line: the screen's live figure, else the coin's own, else one USD quote. */
function useBuyPrice(coin: WalletCoinView | null, market: SwapMarket | undefined): SwapDialogView["price"] {
  const known = market?.price ?? (coin?.price != null ? priceText(coin.price) : null);
  const quoted = useQuoteUsd(coin !== null && known === null ? coin.coinType : null);
  if (coin === null) return null;
  const text = known ?? (quoted === null ? null : priceText(Number(quoted)));
  return text === null ? null : { text, change: market?.change ?? null };
}

type Panels = SwapControls["panels"];
/** The get side: the coin and its quoted amount, or the quick picks while no coin is chosen. */
function getSide(pair: SwapPair, panels: Panels, market: SwapMarket | undefined, typed: boolean, picks: readonly WalletCoinView[], successful: boolean): SwapDialogView["get"] {
  if (pair.get === null) return { coin: null, amount: "0", usd: "$0.00", quickPicks: picks.map((coin) => swapCoinOf(coin)) };
  const quoted = !successful && !panels.out.muted;
  return {
    coin: swapCoinOf(pair.get, market?.verified ?? false),
    amount: quoted ? panels.out.text : "0",
    usd: quoted ? usdFigure(panels.outUsd ?? `$${panels.out.text}`, typed) : "$0.00",
    quickPicks: [],
  };
}

