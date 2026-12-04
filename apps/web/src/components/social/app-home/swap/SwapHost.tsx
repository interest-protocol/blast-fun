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
 * route once per settled query (250 ms) and shares the V1 picker's one-minute cache. A coin with no
 * launch id from its opener asks the shared curve-launch read once (cached per coin); a curve coin
 * reads its launch from Sui once per open (see `SwapCurve.tsx`).
 */
import { useQuery } from "@tanstack/react-query";
import { use, useCallback, useEffect, useEffectEvent, useMemo, useState, type Dispatch, type SetStateAction } from "react";

import { exactText, groupDigits } from "@blast/core/web/exact-amount.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { SwapDialog, type SwapDialogView, type SwapSide } from "#web/components/blast-ui/blocks/home/swap/SwapDialog.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import type { Curve } from "#web/components/launchpad/trade/curve-read.ts";

import { curveLaunchQuery } from "../../blast-mode/workspace/panels/curve-launch.ts";
import { priceText, type WalletCoinView } from "../../coins/coin-model.ts";
import { fetchListedTradeCoins } from "../../coins/swap-client.ts";
import { tradableCoinView } from "../../coins/swap-model.ts";
import { useSwapFormControls } from "../../coins/SwapForm.tsx";
import { useQuoteUsd } from "../../prices/use-quote-usd.ts";
import { useShellPortfolioContext } from "../../shell-portfolio-context.tsx";
import { useOpenSignIn, useSocialViewer } from "../../SignInGate.tsx";
import { selectedSellPreset, sellPresetAmount, typedAmount, type TradeAmount } from "../../trade/trade-ticket.ts";
import {
  actionView, choosePair, COUNT_SECONDS, DONE_CLOSE_MS, focusKey, OPEN_AMOUNT, openingPair, payBalance, pickerView, portfolioCoinViews, PRESETS,
  quickPicks, swapCoinOf, swapKind, swapTitle, usdFigure, withRecent, type SwapControls, type SwapMarket, type SwapOpen, type SwapPair,
} from "./swap-dialog-model.ts";
import { CurveSwap } from "./SwapCurve.tsx";
import { curveCandidate, curveRoute, givenLaunchId, quoteCoinOf, switchedAmount, withQuoteCoin, type CurveRoute } from "./swap-curve-model.ts";
import { useSwapTrading, type SwapTradeEnd } from "./use-swap-trading.ts";

type SwapRequest = SwapOpen & Readonly<{ id: number }>;
export type SwapHostProps = Readonly<{
  request: SwapRequest | null;
  onClose: () => void;
  /** The screen's trending coins with their live figures: the picker's Trending and the bought coin's price line. */
  markets?: readonly SwapMarket[];
  /** A trade filled: the screen's celebration. */
  onTraded?: (end: SwapTradeEnd) => void;
}>;

/**
 * Opens the Swap dialog: `open()` (Swap), `open({ to })` (buy that coin), `open({ from })` (sell it).
 * Signed out, it runs the shell's sign-in instead. Pass `host` to `<SwapHost />`.
 */
export function useSwap() {
  const viewer = useSocialViewer();
  const signIn = useOpenSignIn();
  const [request, setRequest] = useState<SwapRequest | null>(null);
  const open = useCallback((what: SwapOpen = {}) => {
    if (!viewer.signedIn) {
      signIn();
      return;
    }
    setRequest({ ...what, id: Date.now() });
  }, [viewer.signedIn, signIn]);
  const onClose = useCallback(() => setRequest(null), []);
  return { open, host: { request, onClose } } as const;
}

export function SwapHost({ request, onClose, markets = [], onTraded }: SwapHostProps) {
  // The last request stays drawn while the dialog closes; a new one starts afresh.
  const [shown, setShown] = useState(request);
  if (request !== null && request !== shown) setShown(request);
  const [recent, setRecent] = useState<readonly WalletCoinView[]>([]);
  if (shown === null) return null;
  return <SwapSession key={shown.id} active={request !== null} markets={markets} onClose={onClose} onRecent={(coin) => setRecent((list) => withRecent(list, coin))} onTraded={onTraded} recent={recent} request={shown} />;
}

type Picking = Readonly<{ side: SwapSide; query: string }>;

type SessionProps = Readonly<{
  request: SwapRequest;
  active: boolean;
  onClose: () => void;
  markets: readonly SwapMarket[];
  recent: readonly WalletCoinView[];
  onRecent: (coin: WalletCoinView) => void;
  onTraded?: (end: SwapTradeEnd) => void;
}>;

/** The dialog's own state (the pair, the amount, the picker), and the controller that trades the pair. */
type ViewState = SessionProps & Readonly<{
  held: readonly WalletCoinView[];
  pair: SwapPair;
  setPair: (pair: SwapPair) => void;
  field: TradeAmount;
  setField: (field: TradeAmount) => void;
  picking: Picking | null;
  setPicking: Dispatch<SetStateAction<Picking | null>>;
  turns: number;
}>;

/**
 * A coin on its bonding curve trades on the curve controller (the path quick buy uses); everything
 * else, graduated coins and sale coins with a pool included, on the V1 swap controller.
 */
function SwapSession(props: SessionProps) {
  const { request, active, onTraded, onClose } = props;
  const { portfolio } = useShellPortfolioContext();
  const held = useMemo(() => portfolioCoinViews(portfolio), [portfolio]);
  const [pair, setPair] = useState<SwapPair>(() => openingPair(request, held));
  const [field, setField] = useState<TradeAmount>(() => typedAmount(pair.pay.key === "sui" && !request.from ? OPEN_AMOUNT : "", pair.pay.decimals));
  const [picking, setPicking] = useState<Picking | null>(request.side ? { side: request.side, query: "" } : null);
  const [turns, setTurns] = useState(0);
  const [migrated, setMigrated] = useState<ReadonlySet<string>>(() => new Set());
  const route = useCurveRoute(pair, request, active, migrated);

  const ended = (end: SwapTradeEnd) => {
    if (end.status === "pending") onClose();
    else onTraded?.(end);
  };
  const flipTo = (next: TradeAmount) => {
    setPair((current) => current.get === null ? current : { pay: current.get, get: current.pay });
    setField(next);
    setTurns((count) => count + 1);
  };
  const state: ViewState = { ...props, held, pair, setPair, field, setField, picking, setPicking, turns };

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
      <CurveSwap coin={route.coin} direction={route.direction} field={field} key={route.launchId} launchId={route.launchId} onCurve={onCurve} onEnd={ended} onFlip={flipTo} pair={pair}>
        {(controls) => <SwapView controls={controls} state={state} />}
      </CurveSwap>
    );
  }
  if (route.kind === "pending") return <SwapView controls={waitingControls(pair)} state={state} />;
  return <AggregatorSwap ended={ended} flipTo={flipTo} state={state} />;
}

/** The route: the coin's curve when it has a live launch, read once per coin (the opener's launch id needs no read). */
function useCurveRoute(pair: SwapPair, request: SwapOpen, active: boolean, migrated: ReadonlySet<string>): CurveRoute {
  const setup = use(CurveTradeSetupContext);
  const client = useAppQueryClient();
  const candidate = curveCandidate(pair);
  const given = candidate === null ? null : givenLaunchId(request, candidate.coin.coinType);
  const enabled = setup?.availability.status === "available";
  const lookup = useQuery({
    ...curveLaunchQuery(client, { chain: "sui", network: "mainnet", coin_type: candidate?.coin.coinType ?? "", presale_id: null }),
    enabled: active && enabled && candidate !== null && given === null && !migrated.has(candidate.coin.coinType),
  }, client);
  return curveRoute({ candidate, enabled, given, lookup: { status: lookup.status, data: lookup.data }, migrated });
}

/** While the coin's launch is looked up: the pair drawn, nothing to press. */
function waitingControls(pair: SwapPair): SwapControls {
  return {
    cta: { label: "", enabled: false, busy: false, action: "trade" }, successful: false, waiting: false, review: null, warning: null, quoteError: null, cost: null,
    locked: false, inCoin: pair.pay, inBalanceShown: pair.pay.atoms > 0n, inBalancePending: false, usesExactBalance: false,
    panels: { inUsd: null, out: { text: "0", muted: true }, outUsd: null }, press: () => undefined, flip: () => undefined,
  };
}

/** The V1 swap controller over the dialog's pair: the aggregator's quotes and the one trade path. */
function AggregatorSwap({ state, ended, flipTo }: Readonly<{ state: ViewState; ended: (end: SwapTradeEnd) => void; flipTo: (next: TradeAmount) => void }>) {
  const { amountsHidden } = useShellPrefs();
  const { active, pair, field, setField } = state;
  const { trading, walletFee } = useSwapTrading(active, ended);
  // With no coin to get yet, the controller reads the pay side only (a pair of one coin asks no quote).
  const controls = useSwapFormControls({
    active, inCoin: pair.pay, outCoin: pair.get ?? pair.pay, field, onField: setField, detail: false, onDetail: () => undefined,
    focus: focusKey(pair), onFlip: flipTo, onPick: () => undefined, trading, walletFee, hidden: amountsHidden, focusAmount: false,
  });
  return <SwapView controls={controls} state={state} />;
}

function SwapView({ controls, state }: Readonly<{ controls: SwapControls; state: ViewState }>) {
  const { active, onClose, markets, recent, onRecent, held, pair, setPair, field, setField, picking, setPicking, turns } = state;
  const { amountsHidden } = useShellPrefs();
  const [counting, setCounting] = useCountdown(active, controls, onClose);
  const searchResults = useSearchResults(useSettledQuery(picking?.query ?? "", active && picking !== null), active);

  const known = new Map([...held, ...recent, ...markets.map((market) => tradableCoinView(market.coin)), ...(searchResults ?? []), ...quickPicks(pair.pay, markets, held)].map((coin) => [coin.coinType, coin]));
  const choose = (key: string, side: SwapSide) => {
    const coin = known.get(key) ?? (key === pair.pay.coinType ? pair.pay : key === pair.get?.coinType ? pair.get : undefined);
    if (!coin) return;
    const next = choosePair(pair, side, held.find((each) => each.coinType === coin.coinType) ?? coin);
    setPair(next.pair);
    if (next.clear) setField(typedAmount("", next.pair.pay.decimals));
    onRecent(coin);
    setPicking(null);
  };

  const pickPreset = (label: string) => {
    const value = PRESETS.find(([shown]) => shown === label)?.[1];
    if (value) setField(presetField(value, controls.inCoin, controls.usesExactBalance));
  };
  const selected = selectedSellPreset(field, controls.inCoin);

  const kind = swapKind(pair);
  const market = pair.get ? markets.find((each) => each.coin.coin_type === pair.get!.coinType) : undefined;
  const price = useBuyPrice(active && kind === "buy" ? pair.get : null, market);
  const { action, line, announce } = actionView(pair, controls, counting);
  const typed = amountTyped(field.typed);
  const view: SwapDialogView = {
    title: swapTitle(pair, picking?.side ?? null),
    price,
    picker: picking === null ? null : pickerView({ side: picking.side, query: picking.query, current: picking.side === "pay" ? pair.pay.coinType : pair.get?.coinType ?? null, recent, held, markets, results: searchResults, hidden: amountsHidden }),
    pay: payView(pair, controls, field.typed, amountsHidden),
    get: getSide(pair, controls.panels, market, typed, quickPicks(pair.pay, markets, held)),
    flip: { off: pair.get === null || counting !== null || controls.locked, turns },
    presets: PRESETS.map(([label]) => label),
    preset: PRESETS.find(([, value]) => value === selected)?.[0] ?? null,
    line,
    action,
    announce,
  };

  const onPress = () => {
    if (action.off || action.status !== "idle" || counting !== null) return;
    // Sign-in and a review's Confirm press at once; a trade counts down first, with Undo.
    if (controls.cta.action !== "trade" || controls.review !== null) controls.press();
    else setCounting(COUNT_SECONDS);
  };

  return (
    <SwapDialog
      onAmount={(text) => setField(typedAmount(text, controls.inCoin.decimals))}
      onBack={() => setPicking(null)}
      onChoose={choose}
      onFlip={() => { if (!view.flip.off) controls.flip(); }}
      onOpenChange={(open) => { if (!open) onClose(); }}
      onPick={(side) => { if (counting === null && !controls.locked) setPicking({ side, query: "" }); }}
      onPreset={pickPreset}
      onPress={onPress}
      onQuery={(text) => setPicking((current) => current && { ...current, query: text })}
      onQueryEnter={() => {
        const first = view.picker?.groups[0]?.rows[0];
        if (first && picking) choose(first.coin.key, picking.side);
      }}
      onUndo={() => setCounting(null)}
      open={active}
      view={view}
    />
  );
}

/** The trade countdown: it ticks once a second and presses at zero; closing cancels it, and a done trade closes the dialog. */
function useCountdown(active: boolean, controls: SwapControls, onClose: () => void) {
  const [counting, setCounting] = useState<number | null>(null);
  // Closing the dialog (Escape, backdrop, close) cancels a countdown still running: nothing trades unseen.
  if (!active && counting !== null) setCounting(null);
  const press = useEffectEvent(() => controls.press());
  useEffect(() => {
    if (counting === null || !active) return;
    const timer = setTimeout(() => {
      setCounting(counting > 1 ? counting - 1 : null);
      if (counting === 1) press();
    }, 1000);
    return () => clearTimeout(timer);
  }, [counting, active]);
  useEffect(() => {
    if (!controls.successful) return;
    const timer = setTimeout(onClose, DONE_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [controls.successful, onClose]);
  return [counting, setCounting] as const;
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

