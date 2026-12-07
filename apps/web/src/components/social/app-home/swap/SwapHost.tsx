"use client";

/*
 * The V2 Swap dialog, wired: the board's dialog (`blocks/home/swap`) over the V1 swap controller
 * (`useSwapFormControls`), so the quote, the sealed press, the review and the trade are the one V1
 * swap path. Only the words and the steps around the press are new: the board counts three seconds
 * with Undo before the press, then shows Buying while it signs and Bought when it fills. A coin still
 * on its bonding curve (bought for, or sold into, its curve's quote coin) trades on the coin page's
 * curve controller instead (`SwapCurve.tsx`), the path quick buy uses: the aggregator has no pool for it.
 *
 * Requests: none while closed. Open, the identity read (cached 5 s) and the V1 controller's quotes
 * (the browser's route while typing, one sealed server quote per press); a search asks the coins
 * route once per settled query (250 ms) and shares the V1 picker's one-minute cache. The picker and
 * desktop quick picks share Home's Trending read. A coin with no launch id from its opener asks the
 * shared curve-launch read once (cached per coin); a curve coin reads its launch from Sui once per
 * open (see `SwapCurve.tsx`).
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { use, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";

import { exactText, groupDigits } from "@blast/core/web/exact-amount.ts";
import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";
import { SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS } from "@blast/core/web/contracts/trades.ts";
import { DEFAULT_SLIPPAGE_BPS } from "#web/components/launchpad/trade/curve-trade-provider-model.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { SwapDialog, type SwapDialogView, type SwapPicker, type SwapSide } from "#web/components/blast-ui/blocks/home/swap/SwapDialog.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import type { Curve } from "#web/components/launchpad/trade/curve-read.ts";

import { curveLaunchQuery } from "../../blast-mode/workspace/panels/curve-launch.ts";
import { priceText, type WalletCoinView } from "../../coins/coin-model.ts";
import { fetchListedTradeCoins } from "../../coins/swap-client.ts";
import { tradableCoinView } from "../../coins/swap-model.ts";
import { useSwapFormControls } from "../../coins/SwapForm.tsx";
import { useQuoteUsd } from "../../prices/use-quote-usd.ts";
import { useHomeTradingPortfolio } from "../use-trading-portfolio.ts";
import { trendingPageOptions } from "../use-trending-page.ts";
import { useTrendingRead } from "../use-trending-read.ts";
import { useOpenSignIn, useSocialViewer } from "../../SignInGate.tsx";
import { selectedSellPreset, sellPresetAmount, typedAmount, type TradeAmount } from "../../trade/trade-ticket.ts";
import {
  actionView, canPickCoin, choosePair, COUNT_SECONDS, DONE_CLOSE_MS, focusKey, OPEN_AMOUNT, openingPair, parseSwapSlippage, payBalance,
  pickedCoin, pickerView, portfolioCoinViews, PRESETS, quickPicks, SLIPPAGE_ERROR, swapCoinOf, swapKind, swapTitle, usdFigure, withRecent,
  type SwapControls, type SwapMarket, type SwapOpen, type SwapPair,
} from "./swap-dialog-model.ts";
import { CurveSwap } from "./SwapCurve.tsx";
import { trendingSwapMarkets } from "./swap-market-model.ts";
import { curveCandidate, curveRoute, givenLaunchId, keepCurveSelection, quoteCoinOf, resolvedCurveLaunch, switchedAmount, withQuoteCoin, type CurveRoute } from "./swap-curve-model.ts";
import { useSwapTrading, type SwapTradeEnd } from "./use-swap-trading.ts";

type SwapRequest = SwapOpen & Readonly<{ id: number }>;
export type SwapHostProps = Readonly<{
  request: SwapRequest | null;
  onClose: () => void;
  /** Eligible board rows with live figures for the picker and bought coin's price. */
  markets?: readonly SwapMarket[];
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
  const open = useCallback((what: SwapOpen = {}) => {
    if (!viewer.signedIn && !guestPreview) {
      signIn();
      return;
    }
    setRequest({ ...what, id: Date.now() });
  }, [viewer.signedIn, guestPreview, signIn]);
  const onClose = useCallback(() => setRequest(null), []);
  return { open, host: { request, onClose } } as const;
}

export function SwapHost({ request, onClose, markets = [], trendingLimit = HOME_PAGE_DEFAULT, desktopQuickPicks = false, onTraded }: SwapHostProps) {
  // The last request stays drawn while the dialog closes; a new one starts afresh.
  const [shown, setShown] = useState(request);
  if (request !== null && request !== shown) setShown(request);
  const [recent, setRecent] = useState<readonly WalletCoinView[]>([]);
  if (shown === null) return null;
  return <SwapSession key={shown.id} active={request !== null} desktopQuickPicks={desktopQuickPicks} markets={markets} onClose={onClose} onRecent={(coin) => setRecent((list) => withRecent(list, coin))} onTraded={onTraded} recent={recent} request={shown} trendingLimit={trendingLimit} />;
}

type Picking = Readonly<{ side: SwapSide; query: string }>;

type SessionProps = Readonly<{
  request: SwapRequest;
  active: boolean;
  onClose: () => void;
  markets: readonly SwapMarket[];
  trendingLimit: number;
  desktopQuickPicks: boolean;
  recent: readonly WalletCoinView[];
  onRecent: (coin: WalletCoinView) => void;
  onTraded?: (end: SwapTradeEnd) => void;
}>;

/** The dialog's own state (the pair, the amount, the picker), and the controller that trades the pair. */
type ViewState = SessionProps & Readonly<{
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
  turns: number;
  counting: number | null;
  setCounting: Dispatch<SetStateAction<number | null>>;
  slippage: string;
  slippageBps: number | null;
  setSlippage: (draft: string) => void;
}>;

/**
 * A coin on its bonding curve trades on the curve controller (the path quick buy uses); everything
 * else, graduated coins and sale coins with a pool included, on the V1 swap controller.
 */
function SwapSession(props: SessionProps) {
  const { request, active, onTraded, onClose } = props;
  const portfolio = useHomeTradingPortfolio(active);
  const held = useMemo(() => portfolioCoinViews(portfolio), [portfolio]);
  const [pair, setPair] = useState<SwapPair>(() => openingPair(request, held));
  const [field, setField] = useState<TradeAmount>(() => typedAmount(pair.pay.key === "sui" && !request.from ? OPEN_AMOUNT : "", pair.pay.decimals));
  const [picking, setPicking] = useState<Picking | null>(request.side ? { side: request.side, query: "" } : null);
  const [turns, setTurns] = useState(0);
  const [counting, setCounting] = useState<number | null>(null);
  if (!active && counting !== null) setCounting(null);
  const [migrated, setMigrated] = useState<ReadonlySet<string>>(() => new Set());
  const choosingReceive = props.desktopQuickPicks && pair.get === null;
  const { trending, trendingFeedback, retryTrending } = useSwapTrending(props.trendingLimit, active && (picking !== null || choosingReceive));
  const { route, retryRoute, attempt } = useCurveRoute(pair, request, active, migrated);
  const [slippageDraft, setSlippage] = useState<string | null>(null);
  const defaultBps = route.kind === "curve" ? Number(DEFAULT_SLIPPAGE_BPS) : SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS;
  const slippage = slippageDraft ?? String(defaultBps / 100);
  const slippageBps = slippageDraft === null ? defaultBps : parseSwapSlippage(slippageDraft);

  const ended = (end: SwapTradeEnd) => {
    if (end.status === "pending") onClose();
    else onTraded?.(end);
  };
  const flipTo = (next: TradeAmount) => {
    setPair((current) => current.get === null ? current : { pay: current.get, get: current.pay });
    setField(next);
    setTurns((count) => count + 1);
  };
  const state: ViewState = { ...props, held, trending, trendingFeedback, retryTrending, pair, setPair, field, setField, picking, setPicking, turns, counting, setCounting, slippage, slippageBps, setSlippage };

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
      <CurveSwap coin={route.coin} countdownActive={counting !== null} direction={route.direction} field={field} key={`${route.launchId}:${attempt}`} launchId={route.launchId} onCurve={onCurve} onEnd={ended} onFlip={flipTo} pair={pair} retryRoute={retryRoute} slippageBps={slippageBps}>
        {(controls) => <SwapView controls={controls} state={state} />}
      </CurveSwap>
    );
  }
  if (route.kind === "pending") return <SwapView controls={waitingControls(pair)} state={state} />;
  return <AggregatorSwap ended={ended} flipTo={flipTo} retryRoute={retryRoute} state={state} />;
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

/** Draw the pair without allowing execution until the route is known. */
function waitingControls(pair: SwapPair): SwapControls {
  return {
    cta: { label: "", enabled: false, busy: false, action: "trade" },
    successful: false, waiting: false, review: null, warning: null, quoteError: null, cost: null,
    locked: false, inCoin: pair.pay, inBalanceShown: pair.pay.atoms > 0n, inBalancePending: false, usesExactBalance: false,
    panels: { inUsd: null, out: { text: "0", muted: true }, outUsd: null }, press: () => undefined, flip: () => undefined,
  };
}

/** The V1 swap controller over the dialog's pair: the aggregator's quotes and the one trade path. */
function AggregatorSwap({ state, ended, flipTo, retryRoute }: Readonly<{
  state: ViewState;
  ended: (end: SwapTradeEnd) => void;
  flipTo: (next: TradeAmount) => void;
  retryRoute: (() => void) | null;
}>) {
  const { amountsHidden } = useShellPrefs();
  const { active, pair, field, setField } = state;
  const { trading, walletFee } = useSwapTrading(active, ended);
  // With no coin to get yet, the controller reads the pay side only (a pair of one coin asks no quote).
  const controls = useSwapFormControls({
    active: active && state.slippageBps !== null, inCoin: pair.pay, outCoin: pair.get ?? pair.pay, field, onField: setField, detail: false, onDetail: () => undefined,
    slippageBps: state.slippageBps ?? undefined,
    focus: focusKey(pair), onFlip: flipTo, onPick: () => undefined, trading, walletFee, hidden: amountsHidden, focusAmount: false,
  });
  // Recheck the launch after an unavailable quote only on an explicit press, with no trade in progress.
  const idle = state.counting === null && !controls.locked && !controls.waiting;
  const noQuote = !controls.hasQuote && (controls.rateState === "failed" || controls.routeError !== null);
  const canRetry = retryRoute !== null && idle && noQuote && !controls.cta.enabled;
  const shown = canRetry ? {
    ...controls,
    quoteError: controls.quoteError ?? controls.routeError,
    cta: { label: "Retry", enabled: true, busy: false, action: "retry" as const },
    press: retryRoute,
  } : controls;
  return <SwapView controls={shown} state={state} />;
}

function SwapView({ controls, state }: Readonly<{ controls: SwapControls; state: ViewState }>) {
  const { active, onClose, markets, trending, recent, onRecent, held, pair, setPair, field, setField, picking, setPicking, turns } = state;
  const { amountsHidden } = useShellPrefs();
  const { counting, setCounting } = state;
  const startCountdown = useCountdown(active, controls, onClose, counting, setCounting);
  const choosingLocked = controls.locked || counting !== null;

  const query = picking?.query.trim() ?? "";
  const settled = useSettledQuery(query, active && picking !== null);
  const settledResults = useSearchResults(settled, active);
  const searchResults = query === settled ? settledResults : null;

  const pairFor = (side: SwapSide) => ({
    current: side === "pay" ? pair.pay.coinType : pair.get?.coinType ?? null,
    opposite: side === "pay" ? pair.get?.coinType ?? null : pair.pay.coinType,
    oppositeQuote: controls.curveQuote?.side === side ? controls.curveQuote.coinType : undefined,
  });
  const available = [...markets, ...trending];
  const receive = { ...pairFor("get"), markets: available };
  const picks = quickPicks(pair.pay, trending, held, (coinType) => canPickCoin(coinType, receive));
  const choose = (key: string, side: SwapSide) => {
    if (choosingLocked || !canPickCoin(key, { ...pairFor(side), markets: available })) return;
    const coin = pickedCoin(key, pair, { held, recent, markets: available, results: searchResults });
    if (coin === null) return;
    const next = choosePair(pair, side, coin);
    const candidate = curveCandidate(next.pair);
    const market = available.find(({ coin: traded }) => traded.coin_type === candidate?.coin.coinType);
    const quote = market?.quoteCoinType ? quoteCoinOf(market.quoteCoinType, held) : null;
    const adjusted = candidate !== null && quote !== null ? withQuoteCoin(next.pair, candidate.direction, quote) : null;
    const selectedPair = adjusted ?? next.pair;
    setPair(selectedPair);
    if (adjusted !== null && candidate !== null && pair.pay.coinType !== adjusted.pay.coinType) {
      setField(typedAmount(switchedAmount(adjusted, candidate.direction), adjusted.pay.decimals));
    } else if (next.clear) {
      setField(typedAmount("", selectedPair.pay.decimals));
    }
    onRecent(coin);
    setPicking(null);
  };

  const pickPreset = (label: string) => {
    const value = PRESETS.find(([shown]) => shown === label)?.[1];
    if (value) setField(presetField(value, controls.inCoin, controls.usesExactBalance));
  };
  const selected = selectedSellPreset(field, controls.inCoin);

  const kind = swapKind(pair);
  const market = pair.get ? available.find((each) => each.coin.coin_type === pair.get!.coinType) : undefined;
  const price = useBuyPrice(active && kind === "buy" ? pair.get : null, market);
  const { action, line, announce } = actionView(pair, controls, counting);
  const typed = amountTyped(field.typed);
  const view: SwapDialogView = {
    title: swapTitle(pair, picking?.side ?? null),
    price,
    picker: picking === null ? null : pickerView({ ...pairFor(picking.side), side: picking.side, query: picking.query, recent, held, markets, trending, trendingFeedback: state.trendingFeedback, results: searchResults, hidden: amountsHidden }),
    pay: payView(pair, controls, field.typed, amountsHidden),
    get: getSide(pair, controls.panels, market, typed, picks),
    flip: { off: pair.get === null || choosingLocked, turns },
    presets: PRESETS.map(([label]) => label),
    preset: PRESETS.find(([, value]) => value === selected)?.[0] ?? null,
    ...slippageView(state, controls, choosingLocked, action, line),
    announce,
  };

  const onPress = () => {
    if (view.action.off || action.status !== "idle" || counting !== null) return;
    // Sign-in and a review's Confirm press at once; a trade counts down first, with Undo.
    if (controls.cta.action !== "trade" || controls.review !== null) controls.press();
    else startCountdown();
  };

  return (
    <SwapDialog
      onAmount={(text) => setField(typedAmount(text, controls.inCoin.decimals))}
      onBack={() => setPicking(null)}
      onChoose={choose}
      onFlip={() => { if (!view.flip.off) controls.flip(); }}
      onOpenChange={(open) => { if (!open) onClose(); }}
      onPick={(side) => { if (!choosingLocked) setPicking({ side, query: "" }); }}
      onPreset={pickPreset}
      onPress={onPress}
      onQuery={(text) => setPicking((current) => current && { ...current, query: text })}
      onQueryEnter={() => {
        const first = view.picker?.groups[0]?.rows[0];
        if (first && picking?.query.trim()) choose(first.coin.key, picking.side);
      }}
      onSlippage={(draft) => { if (!view.slippage.readOnly) state.setSlippage(draft); }}
      onTrendingRetry={state.retryTrending}
      onUndo={() => setCounting(null)}
      open={active}
      view={view}
    />
  );
}

function slippageView(
  state: ViewState, controls: SwapControls, locked: boolean, action: SwapDialogView["action"], line: SwapDialogView["line"],
): Pick<SwapDialogView, "slippage" | "line" | "action"> {
  const valid = state.slippageBps !== null;
  return {
    slippage: {
      value: state.slippage,
      error: valid ? null : SLIPPAGE_ERROR,
      readOnly: locked || controls.waiting || controls.review !== null,
    },
    line: valid ? line : null,
    action: valid ? action : { ...action, off: true },
  };
}

/** The trade countdown: it ticks once a second and presses at zero; closing cancels it, and a done trade closes the dialog. */
function useCountdown(
  active: boolean, controls: SwapControls, onClose: () => void,
  counting: number | null, setCounting: Dispatch<SetStateAction<number | null>>,
) {
  const acceptedMinimum = useRef<bigint | undefined>(undefined);
  const press = useEffectEvent(() => controls.press(acceptedMinimum.current));
  useEffect(() => {
    if (counting === null || !active) return;
    const timer = setTimeout(() => {
      setCounting(counting > 1 ? counting - 1 : null);
      if (counting === 1) press();
    }, 1000);
    return () => clearTimeout(timer);
  }, [counting, active, setCounting]);
  useEffect(() => {
    if (!controls.successful) return;
    const timer = setTimeout(onClose, DONE_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [controls.successful, onClose]);
  return () => {
    acceptedMinimum.current = controls.curveMinimumOut;
    setCounting(COUNT_SECONDS);
  };
}

/** The listed coins matching a settled search: empty with no search or on a failed read, null while it is asked. */
function useSearchResults(query: string, active: boolean): readonly WalletCoinView[] | null {
  const results = useQuery({
    queryKey: queryKeys.tradeCoins(query, null),
    queryFn: ({ signal }) => fetchListedTradeCoins({ q: query }, signal),
    staleTime: 60_000,
    retry: false,
    enabled: active && query !== "",
    select: (page) => page.coins.map(tradableCoinView),
  }, useAppQueryClient());
  return query === "" ? [] : results.data ?? (results.isError ? [] : null);
}

function amountTyped(text: string): boolean {
  return text !== "" && Number(text.replace(/,/g, "")) > 0;
}

/** The pay line: what the trader typed, their balance (or a skeleton while it is read) and its dollar worth. */
function payView(pair: SwapPair, controls: SwapControls, typed: string, hidden: boolean): SwapDialogView["pay"] {
  return {
    coin: swapCoinOf(pair.pay),
    amount: typed,
    balance: payBalance(controls.inCoin, controls.inBalanceShown, hidden),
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
function presetField(value: string, coin: WalletCoinView, exact: boolean): TradeAmount {
  const preset = sellPresetAmount(value, coin);
  if (!exact || preset.mode !== "all") return preset;
  return { ...preset, typed: groupDigits(exactText({ n: coin.atoms, scale: coin.decimals })), fixedAtoms: coin.atoms };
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
function getSide(pair: SwapPair, panels: Panels, market: SwapMarket | undefined, typed: boolean, picks: readonly WalletCoinView[]): SwapDialogView["get"] {
  if (pair.get === null) return { coin: null, amount: "0", usd: "$0.00", quickPicks: picks.map((coin) => swapCoinOf(coin)) };
  const quoted = !panels.out.muted;
  return {
    coin: swapCoinOf(pair.get, market?.verified ?? false),
    amount: quoted ? panels.out.text : "0",
    usd: quoted ? usdFigure(panels.outUsd ?? `$${panels.out.text}`, typed) : "$0.00",
    quickPicks: [],
  };
}

