"use client";

/*
 * One swap, without the window it stands in: the board's form (`blocks/home/swap`) over the V1 swap
 * controller (`SwapAggregator.tsx`), so it shares the V1 quote, price protection, and trade path.
 * `SwapHost.tsx` draws it in the Swap window, the Trade page in its own card. A press requests the executable quote immediately. A coin still
 * on its bonding curve (bought for, or sold into, its curve's quote coin) trades on the coin page's
 * curve controller instead (`SwapCurve.tsx`), the path quick buy uses: the aggregator has no pool for it.
 * A curve takes its own pair coin, whatever that is; who does not hold it is led to the coin's page, which takes SUI.
 *
 * Requests: none while not `active`. Then, the identity read (cached 5 s) and the V1 controller's quotes
 * (the browser's route while typing, one sealed server quote per press); a search is the header's
 * (`search-client.ts`, one cache for both), asked once typing settles (250 ms), then one read of the
 * figures of the coins it found. The picker and
 * desktop quick picks share Home's Trending read. Away from Home the open picker also reads
 * the cached board once for New and Graduated, without Home's polling. A coin with no launch id from its opener asks the
 * shared curve-launch read once (cached per coin); a curve coin reads its launch from Sui once per
 * open (see `SwapCurve.tsx`).
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { lazy, Suspense, use, useEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

import { SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS, type SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { DEFAULT_SLIPPAGE_BPS } from "#web/components/launchpad/trade/amount.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useReadWhileOpen } from "#web/lib/use-read-while-open.ts";
import { swapDock } from "#web/components/blast-ui/blocks/home/swap/swap-dock.tsx";
import type { PickerFeedback, SwapDialogView, SwapPicker, SwapSide, SwapSteps } from "#web/components/blast-ui/blocks/home/swap/SwapDialog.tsx";
import type { AmountPick } from "#web/components/blast-ui/preset-prefs.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import type { Curve } from "#web/components/launchpad/trade/curve-read.ts";

import { curveLaunchQuery } from "../../blast-mode/workspace/panels/curve-launch.ts";
import { priceText, type WalletCoinView } from "../../coins/coin-model.ts";
import { presaleOf, type OpenPresale } from "../../coins/pay-route.ts";
import { tradableCoinView } from "../../coins/swap-model.ts";
import { useLiveTradeCoin } from "../../coins/use-live-trade-coin.ts";
import { useWalletCoinBalance } from "../../coins/use-wallet-coin-balance.ts";
import type { CommitDraft } from "../../commit/CommitPanel.tsx";
import { PresalePageLink } from "../../commit/PresalePageLink.tsx";
import { useQuoteUsd } from "../../prices/use-quote-usd.ts";
import { createSearchClient } from "../../search/search-client.ts";
import { useListedMarkets } from "../../search/use-listed-markets.ts";
import { appHomeQuery } from "../app-home-client.ts";
import { LAUNCHES_WINDOW, liveFigures } from "../app-home-model.ts";
import { boardCoins } from "../desktop/desktop-home-model.ts";
import { useHomeTradingWallet } from "../use-trading-portfolio.ts";
import { trendingPageOptions } from "../use-trending-page.ts";
import { useTrendingRead } from "../use-trending-read.ts";
import type { KeptAmounts } from "../../trade/kept-amounts.ts";
import { EMPTY_TRADE_AMOUNT, exactMaxAmount, selectedSellPreset, sellPresetAmount, typedAmount, type TradeAmount } from "../../trade/trade-ticket.ts";
import {
  actionView, affordsOpening, canPickCoin, canPress, choosePair, heldSui, isBaseCoin, OPEN_AMOUNT, openingPair, parseSwapSlippage, payBalance,
  pickedCoin, pickerView, portfolioCoinViews, quickPicks, SEARCH_ROWS, SLIPPAGE_REASON, swapCoinOf, swapKind, swapTitle, tradedCoin, unheldCoin, usdFigure,
  type CoinFigures, type SwapControls, type SwapMarket, type SwapOpen, type SwapPair,
} from "./swap-dialog-model.ts";
import { loadAggregator } from "./swap-aggregator-code.ts";
import { foundFigures, trendingSwapMarkets } from "./swap-market-model.ts";
import { canPayQuote, curveCandidate, curveRoute, givenLaunchId, keepCurveSelection, quoteCoinOf, resolvedCurveLaunch, switchedAmount, withQuoteCoin, type CurveRoute } from "./swap-curve-model.ts";
import type { SwapTradeEnd } from "./use-swap-trading.ts";

// The trade paths bring the chain client and its cryptography, and few swaps are for a presale, so none is part of a
// page's first load. While a module loads, the form is drawn, and a coin and an amount can be set (`SwapLoading`).
const CurveSwap = lazy(() => import("./SwapCurve.tsx").then(
  ({ CurveSwap }) => ({ default: CurveSwap }),
  () => ({ default: TradingUnavailable }),
));

const AggregatorSwap = lazy(() => loadAggregator().then(
  ({ AggregatorSwap }) => ({ default: AggregatorSwap }),
  () => ({ default: TradingUnavailable }),
));

const PresaleForm = lazy(() => import("../../commit/PresaleForm.tsx").then(
  ({ PresaleForm }) => ({ default: PresaleForm }),
  () => ({ default: PresalePageLink }),
));

type ControlledView = Readonly<{ pair: SwapPair; children: (controls: SwapControls) => ReactNode }>;

// Only a failed download reaches this view. The swap remains dismissible with no signer mounted.
function TradingUnavailable({ pair, children }: ControlledView) {
  return <>{children(unavailableControls(pair))}</>;
}

type Picking = Readonly<{ side: SwapSide; query: string }>;

type SwapSessionProps = Readonly<{
  /** The coin or side it opens on; a new one is a new session (its `key`). */
  request: SwapOpen;
  /** In front of the trader: nothing is read or priced otherwise. */
  active: boolean;
  /** Reads the eligible board rows with live figures, for the picker and the bought coin's price, while `active`. */
  markets?: () => readonly SwapMarket[];
  trendingLimit: number;
  desktopQuickPicks: boolean;
  recent: readonly WalletCoinView[];
  /** Closes the window it stands in: a buy into a presale went in, or its page opens. Left out by a page the form is part of, where the next buy starts empty. */
  onClose?: () => void;
  onRecent: (coin: WalletCoinView) => void;
  /** A trade filled: the screen's celebration. */
  onTraded?: (end: SwapTradeEnd) => void;
  /** The trader, or the curve's pair coin, changed the pair. */
  onPair?: (pair: SwapPair) => void;
  /** What was typed, kept by a page that outlives this session. Without it an amount lives as long as the session. */
  amounts?: KeptAmounts;
  /** Draws the swap's form, or the picker in its place. `held`: a press on the main button has not ended, so coins and side stay. */
  children: (steps: SwapSteps, held: boolean) => ReactNode;
}>;

/** The dialog's own state (the pair, the amount, the picker), and the controller that trades the pair. */
type ViewState = Omit<SwapSessionProps, "markets"> & Readonly<{
  markets: readonly SwapMarket[];
  marketFeedback?: PickerFeedback;
  held: readonly WalletCoinView[];
  trending: readonly SwapMarket[];
  trendingFeedback: NonNullable<SwapPicker["trendingFeedback"]>;
  retryTrending: () => Promise<void>;
  pair: SwapPair;
  choosePair: (side: SwapSide, coin: WalletCoinView) => void;
  field: TradeAmount;
  setField: (field: TradeAmount) => void;
  picking: Picking | null;
  setPicking: Dispatch<SetStateAction<Picking | null>>;
  slippage: string;
  slippageBps: number | null;
  setSlippage: (draft: string) => void;
  detailsOpen: boolean;
  setDetailsOpen: (open: boolean) => void;
  /** Counts the wallets that stood here: each starts with an empty form. */
  turn: number;
  /** What was typed into a presale's form, kept while its coin list is open. */
  saleDraft: SaleDraft | null;
  setSaleDraft: (draft: SaleDraft) => void;
  /** A buy into a presale is on its way from this session. */
  buyingSale: boolean;
  setBuyingSale: (buying: boolean) => void;
}>;
/** `form`: the presale and the wallet's turn it was typed in. */
type SaleDraft = Readonly<{ form: string; draft: CommitDraft }>;

/**
 * A coin still in presale has no market, so its own form stands here (`PresaleForm`). A coin on its bonding curve
 * trades on the curve controller (the path quick buy uses); everything else, graduated coins and sale coins with a
 * pool included, on the V1 swap controller.
 */
export function SwapSession(props: SwapSessionProps) {
  const { request, active, onTraded } = props;
  const { accountId, address, portfolio } = useHomeTradingWallet(active);
  const held = useMemo(() => portfolioCoinViews(portfolio), [portfolio]);
  const { pair, changePair, keptField, field, setField, turn, buyingSale, setBuyingSale } = usePair({ request, held, known: portfolio !== null, accountId, address, active, amounts: props.amounts, onPair: props.onPair });
  const [picking, setPicking] = useState<Picking | null>(request.side ? { side: request.side, query: "" } : null);
  const [migrated, setMigrated] = useState<ReadonlySet<string>>(() => new Set());
  // Each coin whose curve takes a coin the wallet did not hold, with that coin: once it is held, Swap pays with it.
  const [otherQuotes, setOtherQuote] = useState<ReadonlyMap<string, string>>(() => new Map());
  const otherQuote = useMemo(() => new Set([...otherQuotes].flatMap(([coin, quote]) => (canPayQuote(quote, held) ? [] : [coin]))), [otherQuotes, held]);
  const { markets, marketFeedback } = usePickerMarkets(props.markets, active, picking !== null);
  const choosingReceive = props.desktopQuickPicks && pair.get === null;
  const { trending, trendingFeedback, retryTrending } = useSwapTrending(props.trendingLimit, active && (picking !== null || choosingReceive));
  const { route, retryRoute, attempt } = useCurveRoute(pair, request, active, { migrated, otherQuote });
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
    if (pair.get !== null) changePair({ ...pair, pay: pair.get, get: pair.pay }, next);
  };
  const choose = (side: SwapSide, coin: WalletCoinView) => {
    const next = choosePair(pair, side, coin);
    // Kept amounts belong to one pair each: another pair never shows this one's.
    changePair(next.pair, keptField?.(next.pair) ?? (next.clear ? EMPTY_TRADE_AMOUNT : field));
  };
  const state: ViewState = { ...props, markets, marketFeedback, held, trending, trendingFeedback, retryTrending, pair, choosePair: choose, field, setField, picking, setPicking, slippage, slippageBps, setSlippage, detailsOpen, setDetailsOpen, turn, saleDraft, setSaleDraft, buyingSale, setBuyingSale };

  const sale = presaleOf(pair.get);
  if (sale) return (
    <Suspense fallback={<SwapLoading state={state} />}>
      <SwapView controls={waitingControls(pair)} sale={sale} state={state} />
    </Suspense>
  );
  if (route.kind === "curve") {
    // The curve read names its quote coin: the other side becomes it. A coin that left its curve goes to the swap, and
    // one paid in a coin the wallet does not hold goes to its page.
    const onCurve = (curve: Curve) => {
      if (curve.launch.lifecycle === "Migrated") {
        setMigrated((coins) => new Set(coins).add(route.coin.coinType));
        return;
      }
      if (route.direction === "buy" && !canPayQuote(curve.quote.coinType, held)) {
        setOtherQuote((quotes) => new Map(quotes).set(route.coin.coinType, curve.quote.coinType));
        return;
      }
      const next = withQuoteCoin(pair, route.direction, quoteCoinOf(curve.quote, held));
      if (next === null) return;
      // The board's 10 SUI stands in for another cash coin only. A trader who chose to pay with a coin never sees a number they did not type.
      const opens = isBaseCoin(pair.pay.coinType) ? switchedAmount(next, route.direction) : "";
      const mine = keptField?.(next) ?? (next.pay.coinType === pair.pay.coinType ? field : null);
      if (mine) changePair(next, mine);
      else changePair(next, typedAmount(opens, next.pay.decimals), opens !== "");
    };
    return (
      <Suspense fallback={<SwapLoading state={state} />}>
        <CurveSwap active={active} coin={route.coin} direction={route.direction} field={field} key={`${turn}:${route.launchId}:${attempt}`} launchId={route.launchId} onCurve={onCurve} onEnd={ended} onFlip={flipTo} onReset={() => setField(typedAmount("", pair.pay.decimals))} pair={pair} retryRoute={retryRoute} slippageBps={slippageBps}>
          {(controls) => <SwapView controls={controls} state={state} />}
        </CurveSwap>
      </Suspense>
    );
  }
  if (route.kind === "pending") return <SwapView controls={waitingControls(pair)} state={state} />;
  if (route.kind === "page") return <CoinPageSwap coin={route.coin} onFlip={flipTo} state={state} />;
  return (
    <Suspense fallback={<SwapLoading state={state} />}>
      <AggregatorSwap active={active} field={field} key={turn} onEnd={ended} onField={setField} onFlip={flipTo} pair={pair} retryRoute={retryRoute} slippageBps={slippageBps}>
        {(controls) => <SwapView controls={controls} state={state} />}
      </AggregatorSwap>
    </Suspense>
  );
}

const inSale = (pair: SwapPair) => presaleOf(pair.get) !== null;

/**
 * The board's amount stands in the field until the trader types, and stays only for a wallet that can pay it. The
 * portfolio may be an old one or fail, so the fresh balance, the read the form shares, has the last word.
 */
function useSuggestion({ starts, paysSui, address, active, held, known }: Readonly<{ starts: boolean; paysSui: boolean; address: string | undefined; active: boolean; held: readonly WalletCoinView[]; known: boolean }>) {
  const [suggested, setSuggested] = useState(starts);
  const fresh = useWalletCoinBalance(address, SUI_COIN_TYPE, active && suggested);
  const listed = known ? heldSui(held) : null;
  const sui = fresh.status === "ready" ? fresh.atoms : listed;
  const tooMuch = suggested && paysSui && sui !== null && !affordsOpening(sui);
  if (tooMuch || (suggested && paysSui && fresh.status === "ready")) setSuggested(false);
  return { suggested, setSuggested, tooMuch };
}

/** The two coins and the amount. The trader sets them; a sale that starts trading and a wallet that leaves change them too. */
function usePair({ request, held, known, active, amounts, onPair, ...trader }: Pick<SwapSessionProps, "request" | "active" | "amounts" | "onPair"> & Pick<ViewState, "held"> & Trader & Readonly<{ /** The wallet's coins are read. */ known: boolean }>) {
  const [chosen, setPair] = useState<SwapPair>(() => openingPair(request, held));
  const kept = (of: SwapPair) => {
    const { coin, side } = tradedCoin(of);
    return amounts?.at(coin.coinType, side);
  };
  const keptField = amounts && ((of: SwapPair) => kept(of)?.read(of.pay.coinType) ?? EMPTY_TRADE_AMOUNT);
  const [field, showField] = useState<TradeAmount>(() => keptField?.(chosen) ?? typedAmount(chosen.pay.key === "sui" && !request.from ? OPEN_AMOUNT : "", chosen.pay.decimals));
  const { suggested, setSuggested, tooMuch } = useSuggestion({
    starts: !keptField && field.typed === OPEN_AMOUNT, paysSui: chosen.pay.coinType === SUI_COIN_TYPE, address: trader.address, active, held, known,
  });
  if (tooMuch) showField(EMPTY_TRADE_AMOUNT);
  const [buyingSale, setBuyingSale] = useState(false);
  const pair = useLivePair(chosen, active && !buyingSale);
  if (inSale(chosen) && !inSale(pair)) {
    // The coin trades now, and the pair is an ordinary one.
    setPair(pair);
    // The trader was typing in the presale's form: an older amount of Swap's own must not appear under a live button.
    showField(EMPTY_TRADE_AMOUNT);
  }
  const { left, another, turn } = useWalletTurn(trader, active);
  // The coins stay. What the last wallet held, and a Max of it, say nothing about the next one.
  if (left) setPair({ ...pair, pay: unheldCoin(pair.pay), get: pair.get && unheldCoin(pair.get) });
  if (another || (left && field.mode !== "typed")) showField(EMPTY_TRADE_AMOUNT);
  const setField = (next: TradeAmount) => {
    showField(next);
    setSuggested(false);
    kept(pair)?.write(pair.pay, next);
  };
  /** `opens`: the amount is the board's, not the trader's. */
  const changePair = (next: SwapPair, amount: TradeAmount, opens?: boolean) => {
    setPair(next);
    showField(amount);
    setSuggested(opens ?? (suggested && amount === field));
    kept(next)?.write(next.pay, amount);
    onPair?.(next);
  };
  return { pair, changePair, keptField, field, setField, turn, buyingSale, setBuyingSale };
}

/** The pair as the bought coin's presale stands. A buy under way keeps the form it was sent from. */
function useLivePair(chosen: SwapPair, follows: boolean): SwapPair {
  const get = useLiveTradeCoin(chosen.get, follows && inSale(chosen));
  return useMemo(() => get === chosen.get ? chosen : { ...chosen, get }, [chosen, get]);
}

type Trader = Readonly<{ accountId: string | undefined; address: string | undefined }>;

const isAnother = (last: string | undefined, now: string | undefined) => last !== undefined && now !== undefined && last !== now;

/**
 * Whose turn it is: the form is built again for `another` wallet, so what became of the last one's press never shows on it.
 * Another account is known a moment before its wallet, and has its turn from then on: what it types meanwhile stays.
 * A wallet that has `left` for a moment and comes back is still the same one, and so is its form.
 */
function useWalletTurn({ accountId, address }: Trader, active: boolean) {
  const [{ here, last, turn }, setWallet] = useState({ here: address, last: { accountId, address }, turn: 0 });
  const anotherAccount = isAnother(last.accountId, accountId);
  if (!active || (here === address && !anotherAccount)) return { left: false, another: false, turn };
  const another = anotherAccount || isAnother(last.address, address);
  const known = anotherAccount ? { accountId, address } : { accountId: accountId ?? last.accountId, address: address ?? last.address };
  setWallet({ here: address, last: known, turn: another ? turn + 1 : turn });
  return { left: here !== undefined, another, turn };
}

const noMarkets = () => null;

/** Home lends its live lanes. Other pages need the same rows only while picking. */
function usePickerMarkets(markets: SwapSessionProps["markets"], active: boolean, picking: boolean) {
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
  pair: SwapPair, request: SwapOpen, active: boolean, read: Readonly<{ migrated: ReadonlySet<string>; otherQuote: ReadonlySet<string> }>,
): Readonly<{ route: CurveRoute; retryRoute: (() => void) | null; attempt: number }> {
  const setup = use(CurveTradeSetupContext);
  const candidate = curveCandidate(pair);
  const enabled = setup?.availability.status === "available";
  const coinType = enabled ? candidate?.coin.coinType ?? null : null;
  const { selection, retry, attempt } = useCurveSelection(coinType, request, active, read.migrated);
  const route = curveRoute({ candidate, enabled, selection, ...read });
  const canRetry = coinType !== null && !read.migrated.has(coinType) && selection !== null;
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
 * the exact balance, so no share or Flip before. The chosen coin and a typed amount are the session's: they can be set now.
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

/** The coin trades on its own page only, so the button leads there. It says so before an amount is typed. */
function CoinPageSwap({ coin, onFlip, state }: Readonly<{ coin: WalletCoinView; onFlip: (next: TradeAmount) => void; state: ViewState }>) {
  const router = useRouter();
  const controls: SwapControls = {
    ...waitingControls(state.pair),
    reading: false,
    cta: { label: `Open ${coin.symbol}’s page`, enabled: true, busy: false, action: "page" },
    press: () => {
      state.onClose?.();
      router.push(coinPagePath(coin.coinType));
    },
    flip: () => onFlip(EMPTY_TRADE_AMOUNT),
  };
  return <SwapView controls={controls} state={state} />;
}

const NOTHING_FOUND: readonly SocialTradeCoin[] = [];

/** The figures of the coins a search found, for as many as the list shows. */
function useFoundFigures(found: readonly SocialTradeCoin[], active: boolean): readonly CoinFigures[] {
  const asked = useMemo(() => found.slice(0, SEARCH_ROWS).map((coin) => ({ coin, coinType: coin.coin_type, presaleId: coin.presale_id })), [found]);
  const { marketFor } = useListedMarkets(asked, active);
  return asked.flatMap(({ coin, ...ask }) => {
    const market = marketFor(ask);
    return market ? [foundFigures(coin, market)] : [];
  });
}

function usePickerSearch({ picking, active, marketFeedback }: ViewState) {
  const query = picking?.query.trim() ?? "";
  const settled = useSettledQuery(query, active && picking !== null);
  const search = useSearchResults(settled, active && query === settled);
  const found = query === settled && (search.isSuccess || search.data?.length) ? search.data : undefined;
  const searchResults = useMemo(() => found?.map(tradableCoinView) ?? null, [found]);
  const resultFigures = useFoundFigures(found ?? NOTHING_FOUND, active);
  const pickerFeedbackState = query === "" ? marketFeedback
    : query === settled && !search.isSuccess ? pickerFeedback(search, "Search didn’t load.") : undefined;
  return { searchResults, resultFigures, pickerFeedbackState };
}

const noShare = (controls: SwapControls) => controls.inBalancePending || (controls.inBalanceShown && !controls.inCoin.atoms);

/** `choosable`: a locked form whose missing coin can still be chosen. */
function SwapView({ controls, state, sale, choosable = false }: Readonly<{ controls: SwapControls; state: ViewState; sale?: OpenPresale; choosable?: boolean }>) {
  const { active, markets, trending, recent, onRecent, held, pair, field, setField, picking, setPicking } = state;
  const { amountsHidden } = useShellPrefs();
  const choosingLocked = controls.locked || controls.waiting;
  const canPick = (side: SwapSide) => !choosingLocked || (choosable && side === "get" && pair.get === null);

  const { searchResults, resultFigures, pickerFeedbackState } = usePickerSearch(state);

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
    state.choosePair(side, coin);
    onRecent(coin);
    setPicking(null);
  };

  const kind = swapKind(pair);
  const marketOf = (coin: WalletCoinView | null) => available.find((each) => each.coin.coin_type === coin?.coinType);
  const market = marketOf(pair.get);
  const price = useBuyPrice(active && kind === "buy" && !sale ? pair.get : null, market);
  const { action, error, notice } = actionView(pair, controls);
  const shownAmount = controls.successful ? "" : field.typed;
  const view: SwapDialogView = {
    title: swapTitle(pair, picking?.side ?? null),
    payLabel: kind === "sell" ? "You sell" : "You pay",
    price,
    picker: picking === null ? null : pickerView({ ...pairFor(picking.side), side: picking.side, query: picking.query, recent, held, markets, trending, trendingFeedback: state.trendingFeedback, results: searchResults, resultFigures, hidden: amountsHidden }),
    pay: payView(pair, controls, marketOf(pair.pay), shownAmount, amountsHidden),
    get: getSide(pair, controls.panels, market, amountTyped(shownAmount), picks, controls.successful),
    flip: { off: pair.get === null || choosingLocked },
    locked: choosingLocked,
    // A presale's own form takes this one's place, with an amount of its own.
    typing: choosable && presaleOf(pair.get) === null,
    picked: (percents) => controls.successful ? null : selectedSellPreset(field, controls.inCoin, percents),
    // No share to take of a zero balance, nor of one still being read: the amount known until then may be an old one.
    empty: noShare(controls),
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

  return state.children({
    view,
    form: sale && <SwapPresale sale={sale} state={state} />,
    onAmount: (text) => setField(typedAmount(text, controls.inCoin.decimals)),
    onBack: () => setPicking(null),
    onChoose: choose,
    onFlip: () => { if (!view.flip.off) controls.flip(); },
    onPick: (side) => { if (canPick(side)) setPicking({ side, query: "" }); },
    onPreset: (pick) => setField(presetField(pick, controls.inCoin, controls.usesExactBalance)),
    onPress,
    onQuery: (text) => setPicking((current) => current && { ...current, query: text }),
    onQueryEnter: () => {
      const first = view.picker?.groups[0]?.rows[0];
      if (first && picking?.query.trim()) choose(first.coin.key, picking.side);
    },
    onSlippage: (draft) => { if (!view.slippage.readOnly) state.setSlippage(draft); },
    onDetailsOpen: state.setDetailsOpen,
    onTrendingRetry: state.retryTrending,
    pickerFeedback: pickerFeedbackState,
  }, state.buyingSale || (choosingLocked && !choosable && !controls.successful));
}

/** The presale's form in place of Swap's own: its coin still opens Swap's list, and its button keeps Swap's place. */
function SwapPresale({ sale, state: { active, onClose, pair, setPicking, turn, saleDraft, setSaleDraft, setBuyingSale } }: Readonly<{ sale: OpenPresale; state: ViewState }>) {
  const form = `${turn}:${sale.presaleId}`;
  return pair.get && <PresaleForm active={active} coin={pair.get} draft={saleDraft?.form === form ? saleDraft.draft : undefined} key={form} onChangeCoin={() => setPicking({ side: "get", query: "" })}
    closes={onClose !== undefined} onClose={onClose ?? stay} onDraftChange={(draft) => setSaleDraft({ form, draft })} onPendingChange={setBuyingSale} payCoin={pair.pay} place={SWAP_PLACE} sale={sale} />;
}
const SWAP_PLACE = { dock: swapDock };
const stay = () => undefined;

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

const coinSearch = createSearchClient();

/** The header's own search, so both find the same coins. A failed one stays distinct from one that found nothing. */
function useSearchResults(query: string, active: boolean) {
  return useQuery({ ...coinSearch.coinsQuery(query), enabled: active && query !== "" }, useAppQueryClient());
}

function amountTyped(text: string): boolean {
  return text !== "" && Number(text.replace(/,/g, "")) > 0;
}

/** The pay line: what the trader typed, their balance (or a skeleton while it is read) and its dollar worth. */
function payView(pair: SwapPair, controls: SwapControls, market: SwapMarket | undefined, typed: string, hidden: boolean): SwapDialogView["pay"] {
  return {
    coin: swapCoinOf(pair.pay, market?.verified ?? false),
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
