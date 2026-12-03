"use client";

/*
 * The V2 Swap dialog, wired: the board's dialog (`blocks/home/swap`) over the V1 swap controller
 * (`useSwapFormControls`), so the quote, the sealed press, the review and the trade are the one V1
 * swap path. Only the words and the steps around the press are new: the board counts three seconds
 * with Undo before the press, then shows Buying while it signs and Bought when it fills.
 *
 * Requests: none while closed. Open, the identity read (cached 5 s) and the V1 controller's quotes
 * (the browser's route while typing, one sealed server quote per press); a search asks the coins
 * route once per settled query (250 ms) and shares the V1 picker's one-minute cache.
 */
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useEffectEvent, useMemo, useState } from "react";

import { exactText, groupDigits } from "@blast/core/web/exact-amount.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { SwapDialog, type SwapDialogView, type SwapSide } from "#web/components/blast-ui/blocks/home/swap/SwapDialog.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";

import { priceText, type WalletCoinView } from "../../coins/coin-model.ts";
import { fetchListedTradeCoins } from "../../coins/swap-client.ts";
import { tradableCoinView } from "../../coins/swap-model.ts";
import { useSwapFormControls } from "../../coins/SwapForm.tsx";
import { useQuoteUsd } from "../../prices/use-quote-usd.ts";
import { useShellPortfolioContext } from "../../shell-portfolio-context.tsx";
import { useSocialViewer } from "../../SignInGate.tsx";
import { selectedSellPreset, sellPresetAmount, typedAmount, type TradeAmount } from "../../trade/trade-ticket.ts";
import {
  actionView, choosePair, COUNT_SECONDS, DONE_CLOSE_MS, focusKey, OPEN_AMOUNT, openingPair, payBalance, pickerView, portfolioCoinViews, PRESETS,
  quickPicks, swapCoinOf, swapKind, swapTitle, usdFigure, withRecent, type SwapMarket, type SwapOpen, type SwapPair,
} from "./swap-dialog-model.ts";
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
  const run = useShellActions();
  const [request, setRequest] = useState<SwapRequest | null>(null);
  const open = useCallback((what: SwapOpen = {}) => {
    if (!viewer.signedIn) {
      run("openSignIn");
      return;
    }
    setRequest({ ...what, id: Date.now() });
  }, [viewer.signedIn, run]);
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

function SwapSession({ request, active, onClose, markets, recent, onRecent, onTraded }: Readonly<{
  request: SwapRequest;
  active: boolean;
  onClose: () => void;
  markets: readonly SwapMarket[];
  recent: readonly WalletCoinView[];
  onRecent: (coin: WalletCoinView) => void;
  onTraded?: (end: SwapTradeEnd) => void;
}>) {
  const { amountsHidden } = useShellPrefs();
  const { portfolio } = useShellPortfolioContext();
  const held = useMemo(() => portfolioCoinViews(portfolio), [portfolio]);
  const [pair, setPair] = useState<SwapPair>(() => openingPair(request, held));
  const [field, setField] = useState<TradeAmount>(() => typedAmount(pair.pay.key === "sui" && !request.from ? OPEN_AMOUNT : "", pair.pay.decimals));
  const [picking, setPicking] = useState<Picking | null>(request.side ? { side: request.side, query: "" } : null);
  const [turns, setTurns] = useState(0);
  const [counting, setCounting] = useState<number | null>(null);
  const query = useSettledQuery(picking?.query ?? "", active && picking !== null);

  const ended = (end: SwapTradeEnd) => {
    if (end.status === "pending") onClose();
    else onTraded?.(end);
  };
  const { trading, walletFee } = useSwapTrading(active, ended);
  // With no coin to get yet, the controller reads the pay side only (a pair of one coin asks no quote).
  const controls = useSwapFormControls({
    active, inCoin: pair.pay, outCoin: pair.get ?? pair.pay, field, onField: setField, detail: false, onDetail: () => undefined,
    focus: focusKey(pair), onFlip: (next) => {
      setPair((current) => current.get === null ? current : { pay: current.get, get: current.pay });
      setField(next);
      setTurns((count) => count + 1);
    }, onPick: () => undefined, trading, walletFee, hidden: amountsHidden, focusAmount: false,
  });

  const press = useEffectEvent(() => controls.press());
  useEffect(() => {
    if (counting === null) return;
    const timer = setTimeout(() => {
      setCounting(counting > 1 ? counting - 1 : null);
      if (counting === 1) press();
    }, 1000);
    return () => clearTimeout(timer);
  }, [counting]);
  useEffect(() => {
    if (!controls.successful) return;
    const timer = setTimeout(onClose, DONE_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [controls.successful, onClose]);

  const results = useQuery({
    queryKey: queryKeys.tradeCoins(query, null),
    queryFn: ({ signal }) => fetchListedTradeCoins({ q: query }, signal),
    staleTime: 60_000,
    retry: false,
    enabled: active && query !== "",
    select: (page) => page.coins.map(tradableCoinView),
  }, useAppQueryClient());
  const searchResults = query === "" ? [] : results.data ?? (results.isError ? [] : null);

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
  const typed = field.typed !== "" && Number(field.typed.replace(/,/g, "")) > 0;
  const view: SwapDialogView = {
    title: swapTitle(pair, picking?.side ?? null),
    price,
    picker: picking === null ? null : pickerView({ side: picking.side, query: picking.query, current: picking.side === "pay" ? pair.pay.coinType : pair.get?.coinType ?? null, recent, held, markets, results: searchResults, hidden: amountsHidden }),
    pay: { coin: swapCoinOf(pair.pay), amount: field.typed, balance: payBalance(controls.inCoin, controls.inBalanceShown, amountsHidden), usd: usdFigure(controls.panels.inUsd, typed) },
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

type Panels = ReturnType<typeof useSwapFormControls>["panels"];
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

