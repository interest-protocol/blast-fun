/*
 * The V2 Swap dialog's decisions, as plain functions: which coins sit on each side, what the dialog
 * is called, the picker's groups and the button's words. Every amount and quote figure comes from
 * the V1 swap controller (`useSwapFormControls`); this file only words them as the board draws them.
 */
import { atomsValue, HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";
import { coreCoin, fromCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { realCoinsFirst } from "@blast/core/modules/social/trades/search-order.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { SOCIAL_TRADE_MAX_SLIPPAGE_BPS, SOCIAL_TRADE_MIN_SLIPPAGE_BPS, type SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";
import { parseTradeAmount } from "#web/components/launchpad/trade/amount.ts";
import { balanceFigure } from "#web/lib/market-format.ts";
import { BALANCE_FAILED, CANT_TRADE, type TradeBlock } from "../../trade/trade-ticket.ts";

import { coinBrand } from "#web/components/blast-ui/coin-brand.ts";
import { verifiedText } from "#web/components/blast-ui/verified-text.ts";
import type { HotCoinCard } from "#web/components/blast-ui/blocks/home/search/index.ts";
import type { SwapCoin, SwapDialogView, SwapDir, SwapPicker, SwapPickGroup, SwapPickRow, SwapSide } from "#web/components/blast-ui/blocks/home/swap/SwapDialog.tsx";
import type { QuoteRows } from "#web/components/blast-ui/blocks/coin/quote-rows.tsx";
import type { Move } from "#web/components/blast-ui/kit/Delta.tsx";
import { canTrade, openPresaleOf, presaleOf, spendableAtoms } from "../../coins/pay-route.ts";
import { coinQuantity, emptyCoinView, priceText, publicPreferredCoins, rowMarks, type WalletCoinView } from "../../coins/coin-model.ts";
import { ecosystemCoinViews, pickerFigures, pickerMatch, pickerQuery, tradableCoinView, type Review } from "../../coins/swap-model.ts";

/** A coin and the figures its row shows. */
export type CoinFigures = Readonly<{
  coin: SocialTradeCoin;
  marketCap: string | null;
  price: string | null;
  change: Move | null;
  verified?: boolean;
}>;

/** An eligible Home board market and its lane and displayed figures. */
export type SwapMarket = CoinFigures & Readonly<{
  column: AppHomeColumn;
  /** The coin's line over the change's window, for the Hot cards. */
  spark?: readonly number[];
  sparkTrend?: SwapDir;
}>;

/**
 * The two sides: what you pay, and what you get (none yet when opened from Swap). `onCurve`: the coin whose curve takes
 * the other one, once that is read, where the other is neither SUI nor USDC. The pair is about that coin.
 */
export type SwapPair = Readonly<{ pay: WalletCoinView; get: WalletCoinView | null; onCurve?: string }>;

/** What opens the dialog: a coin to buy (`to`), a coin to sell (`from`), or neither (Swap). `pair`: the sides an earlier form was left on. */
export type SwapOpen = Readonly<{ from?: SocialTradeCoin; to?: SocialTradeCoin; side?: SwapSide; pair?: SwapPair }>;

/** Every list has these two. */
export const suiCoin = fromCatalog(({ byType }) => emptyCoinView(byType.get(SUI_COIN_TYPE)!));
export const usdcCoin = fromCatalog(({ byType }) => emptyCoinView(byType.get(USDC_COIN_TYPE)!));

/** A cash row's coin (SUI or USDC by its type), as the Swap dialog takes it: the dialog fills in what you hold. */
export function cashTradeCoin(coinType: string): SocialTradeCoin {
  const coin = coinType === usdcCoin().coinType ? usdcCoin() : suiCoin();
  return { coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, decimals: coin.decimals, icon_url: null, usd_price: null, presale_id: null };
}

/** The board's amount when the dialog opens paying SUI. */
export const OPEN_AMOUNT = "10";
const OPEN_ATOMS = 10_000_000_000n;

export const heldSui = (held: readonly WalletCoinView[]) => held.find((coin) => coin.coinType === SUI_COIN_TYPE)?.atoms ?? 0n;

/** Whether this much SUI can pay the board's amount and still keep some for gas. */
export function affordsOpening(sui: bigint): boolean {
  return spendableAtoms({ coinType: SUI_COIN_TYPE, atoms: sui }) >= OPEN_ATOMS;
}

const SLIPPAGE_RANGE = `${SOCIAL_TRADE_MIN_SLIPPAGE_BPS / 100}–${SOCIAL_TRADE_MAX_SLIPPAGE_BPS / 100}%`;
/** The same on the button. */
export const SLIPPAGE_REASON = `Set slippage to ${SLIPPAGE_RANGE}`;

export function parseSwapSlippage(value: string): number | null {
  if (!/^(?:[0-9]+(?:\.[0-9]{0,2})?|\.[0-9]{1,2})$/.test(value)) return null;
  const parsed = parseTradeAmount(value.replace(/\.$/, ""), 2);
  if (!parsed.ok) return null;
  const bps = Number(parsed.atomic);
  return bps >= SOCIAL_TRADE_MIN_SLIPPAGE_BPS && bps <= SOCIAL_TRADE_MAX_SLIPPAGE_BPS ? bps : null;
}

export const isBaseCoin = (coinType: string) => coinType === SUI_COIN_TYPE || coinType === USDC_COIN_TYPE;

export type SwapKind = "buy" | "sell" | "swap";
export const SWAP_WORDS: Readonly<Record<SwapKind, readonly [string, string, string]>> = {
  buy: ["Buy", "Buying", "Bought"],
  sell: ["Sell", "Selling", "Sold"],
  swap: ["Swap", "Swapping", "Swapped"],
};

/** Getting a coin that is not SUI or USDC buys it; paying with one sells it; else it is a swap. */
export function swapKind({ pay, get, onCurve }: SwapPair): SwapKind {
  if (get === null) return "swap";
  if (pay.coinType === onCurve) return "sell";
  if (!isBaseCoin(get.coinType)) return "buy";
  return isBaseCoin(pay.coinType) ? "swap" : "sell";
}

/** The coin the V1 controller names its button after (`focus`): the one bought or sold. */
export function focusKey(pair: SwapPair): string | null {
  const kind = swapKind(pair);
  return kind === "buy" ? pair.get!.key : kind === "sell" ? pair.pay.key : null;
}

/** The coin a pair is about, and whether it is bought or sold. SUI against USDC is about SUI. */
export function tradedCoin(pair: SwapPair): Readonly<{ coin: WalletCoinView; side: "buy" | "sell" }> {
  const { pay, get } = pair;
  const kind = swapKind(pair);
  const buys = get !== null && (kind === "buy" || (kind === "swap" && get.coinType === SUI_COIN_TYPE));
  return buys ? { coin: get, side: "buy" } : { coin: pay, side: "sell" };
}

export function swapTitle(pair: SwapPair, picking: SwapSide | null): string {
  if (picking) return picking === "pay" ? "Pay with" : "Select coin";
  const kind = swapKind(pair);
  if (kind === "buy") return `Buy ${pair.get!.symbol}`;
  if (kind === "sell") return `Sell ${pair.pay.symbol}`;
  return "Swap";
}

/** The sides a dialog opens on: Swap pays SUI for a coin not picked yet; Buy pays SUI; Sell gets SUI. */
export function openingPair(open: SwapOpen, held: readonly WalletCoinView[]): SwapPair {
  const mine = (coinType: string) => held.find((each) => each.coinType === coinType);
  if (open.pair) {
    const { pay, get } = open.pair;
    return { ...open.pair, pay: mine(pay.coinType) ?? pay, get: get && (mine(get.coinType) ?? get) };
  }
  const own = (coin: SocialTradeCoin) => mine(coin.coin_type) ?? tradableCoinView(coin);
  if (open.from) {
    const pay = own(open.from);
    const get = open.to ? own(open.to) : pay.coinType === SUI_COIN_TYPE ? usdcCoin() : suiCoin();
    return { pay, get: get.coinType === pay.coinType ? null : get };
  }
  const pay = mine(SUI_COIN_TYPE) ?? suiCoin();
  return { pay, get: open.to ? (open.to.coin_type === SUI_COIN_TYPE ? usdcCoin() : own(open.to)) : null };
}

/**
 * Picking a coin for one side. Picking the other side's coin swaps the two (getting what you pay
 * with pays with what you got, else USDC for SUI and SUI for anything else). A new pay coin
 * empties the amount, which was in the old coin's units.
 */
export function choosePair(pair: SwapPair, side: SwapSide, coin: WalletCoinView): Readonly<{ pair: SwapPair; clear: boolean }> {
  if (side === "pay") {
    if (coin.coinType === pair.pay.coinType) return { pair, clear: false };
    const swapped = pair.get !== null && coin.coinType === pair.get.coinType;
    return { pair: { ...pair, pay: coin, get: swapped ? pair.pay : pair.get }, clear: true };
  }
  if (coin.coinType !== pair.pay.coinType) return { pair: { ...pair, get: coin }, clear: false };
  const pay = pair.get ?? (coin.coinType === SUI_COIN_TYPE ? usdcCoin() : suiCoin());
  return { pair: { ...pair, pay, get: coin }, clear: true };
}

/** The coin alone, without what a wallet held of it: another wallet can be here when it is used again. */
export function unheldCoin(coin: WalletCoinView): WalletCoinView {
  return { ...coin, atoms: 0n, amount: 0, value: null };
}

/** The recent picks, newest first, at most four kept. */
export function withRecent(recent: readonly WalletCoinView[], coin: WalletCoinView): readonly WalletCoinView[] {
  return [unheldCoin(coin), ...recent.filter((each) => each.coinType !== coin.coinType)].slice(0, 4);
}

export function swapCoinOf(coin: WalletCoinView, checked = false): SwapCoin {
  const logo = coinBrand(coin.coinType)?.src ?? coin.iconUrl;
  const { community, verified, warning } = rowMarks({ ...coin, verifiedTeam: checked || coin.verifiedTeam });
  return { key: coin.coinType, symbol: coin.symbol, name: coin.name, logo, verified, verifiedCommunity: community, warning };
}

/** What a picker row or card says for the mark it draws. */
function checkWords(coin: Pick<SwapCoin, "verified" | "verifiedCommunity" | "warning">): string {
  const words = coin.warning ? "Unverified" : verifiedText(coin);
  return words ? `, ${words}` : "";
}

/** The holdings the shell's portfolio read already has (SUI and USDC included), as swap coins. No new request. */
export function portfolioCoinViews(portfolio: SocialPortfolio | null): readonly WalletCoinView[] {
  if (portfolio === null) return [];
  const base = (coin: WalletCoinView, amount: Readonly<{ atoms: string; usd: string | null }> | undefined): WalletCoinView | null => {
    if (!amount || BigInt(amount.atoms) <= 0n) return null;
    const atoms = BigInt(amount.atoms);
    return { ...coin, atoms, amount: atomsValue(atoms, coin.decimals) ?? 0, value: amount.usd === null ? null : Number(amount.usd) };
  };
  const coins = (portfolio.coins ?? []).flatMap((coin): WalletCoinView[] => {
    if (typeof coin.decimals !== "number") return [];
    const atoms = BigInt(coin.balance);
    const view = tradableCoinView({ coin_type: coin.coin_type, symbol: coin.symbol, name: coin.name ?? coin.symbol, decimals: coin.decimals, icon_url: coin.icon_url ?? null, usd_price: null, presale_id: coin.presale_id ?? null, ...(coin.verified_team && { verified_team: true }) });
    const value = coin.value_usd === null ? null : Number(coin.value_usd);
    return [{ ...view, atoms, amount: atomsValue(atoms, coin.decimals) ?? 0, value, price: value !== null && atoms > 0n ? value / (atomsValue(atoms, coin.decimals) || 1) : null }];
  });
  const balances = portfolio.balances;
  return [base(suiCoin(), balances?.sui), base(usdcCoin(), balances?.usdc), ...coins].filter((coin): coin is WalletCoinView => coin !== null);
}

type PickerInput = Readonly<{
  side: SwapSide;
  query: string;
  current: string | null;
  opposite: string | null;
  oppositeQuote?: string;
  recent: readonly WalletCoinView[];
  held: readonly WalletCoinView[];
  markets: readonly SwapMarket[];
  trending: readonly SwapMarket[];
  trendingFeedback?: SwapPicker["trendingFeedback"];
  /** The coins route's answer for the query; null while it is asked. */
  results: readonly WalletCoinView[] | null;
  /** The figures of those coins, as they arrive. */
  resultFigures?: readonly CoinFigures[];
  hidden: boolean;
}>;

/** Your coins worth at least $1, most valuable first (the board's Yours). */
export function yoursOf(held: readonly WalletCoinView[]): readonly WalletCoinView[] {
  return held.filter((coin) => coin.atoms > 0n && (coin.value ?? 0) >= 1).toSorted((a, b) => (b.value ?? 0) - (a.value ?? 0));
}

function otherMarkets(markets: readonly SwapMarket[], held: readonly WalletCoinView[]): readonly SwapMarket[] {
  const owned = new Set(held.filter((coin) => coin.atoms > 0n).map((coin) => coin.coinType));
  return markets.filter(({ coin }) => !isBaseCoin(coin.coin_type) && !owned.has(coin.coin_type));
}

/** A move with what it covers when that is less than a day: "+1.2% 3h". */
const moveText = (change: Move | null | undefined): string => [change?.text, change?.period].filter(Boolean).join(" ");

/** One picker row: what you hold (worth over amount), else the market cap or price over the day's move. */
export function pickRow(coin: WalletCoinView, input: Pick<PickerInput, "held" | "hidden" | "current"> & Readonly<{ markets: readonly CoinFigures[] }>): SwapPickRow {
  const own = input.held.find((each) => each.coinType === coin.coinType && each.atoms > 0n);
  const market = input.markets.find((each) => each.coin.coin_type === coin.coinType);
  const swapCoin = swapCoinOf(own ?? coin, market?.verified ?? false);
  const current = coin.coinType === input.current;
  const check = checkWords(swapCoin);
  if (own) {
    const figures = pickerFigures(own, input.hidden);
    const sub = figures.amount === HIDDEN_AMOUNT ? HIDDEN_AMOUNT : `${figures.amount ?? coinQuantity(own.amount)} ${own.symbol}`;
    return { coin: swapCoin, top: figures.value, sub, dir: "flat", label: `${own.symbol}, ${own.name}, you hold ${figures.value ?? sub}${check}`, current };
  }
  if (openPresaleOf(coin)) return { coin: swapCoin, top: null, sub: "", dir: "flat", presale: true, label: `${coin.symbol}, ${coin.name}, in presale${check}`, current };
  if (presaleOf(coin)) return { coin: swapCoin, top: null, sub: "Not trading", dir: "flat", label: `${coin.symbol}, ${coin.name}, not trading${check}`, current };
  const top = market?.marketCap ?? market?.price ?? (coin.price === null ? null : priceText(coin.price));
  const what = market?.marketCap ? "market cap" : "price";
  const sub = moveText(market?.change);
  const label = [coin.symbol, coin.name, top && `${what} ${top}`, sub].filter(Boolean).join(", ") + check;
  return { coin: swapCoin, top, sub, dir: market?.change?.dir ?? "flat", label, current };
}

/** The coin keeps the check its market wears, so it still has it once picked, on either side. */
const marketCoin = ({ coin, verified }: SwapMarket): WalletCoinView => tradableCoinView(verified ? { ...coin, verified_team: true } : coin);

/**
 * A trending market as a Hot card: no href, since the picker takes the coin instead of opening it.
 * It carries what a picker row carries — the check or "Unverified", and the coin already on this side —
 * so the two ways of showing the same coin say the same things about it.
 */
export function hotPickCard(market: SwapMarket, checked: boolean, current: string | null): HotCoinCard {
  const coin = marketCoin(market);
  const value = market.marketCap ?? market.price;
  const marks = swapCoinOf(coin, checked);
  return {
    key: coin.coinType,
    name: coin.name,
    symbol: coin.symbol,
    logo: coin.iconUrl ?? null,
    toneKey: coin.coinType,
    verified: marks.verified,
    warning: marks.warning,
    current: coin.coinType === current ? true : undefined,
    spark: market.spark,
    sparkTrend: market.sparkTrend,
    value,
    change: market.change,
    label: [coin.name, coin.symbol, value ? `${market.marketCap ? "market cap" : "price"} ${value}` : null, moveText(market.change)].filter(Boolean).join(", ")
      + checkWords(marks),
  };
}
const pickerEcosystem = fromCatalog(() => ecosystemCoinViews().filter((coin) => {
  const category = coreCoin(coin.coinType)?.category;
  return !isBaseCoin(coin.coinType) && category !== "Legacy" && category !== "Community";
}));

/** Only a resolved curve restricts the opposite side to its quote coin. Picking the other side still flips the pair. */
export function canPickCoin(coinType: string, { opposite, oppositeQuote }: Pick<PickerInput, "opposite" | "oppositeQuote">): boolean {
  return oppositeQuote === undefined || coinType === oppositeQuote || coinType === opposite;
}

/** A coin with no market yet pays for nothing, so it is no choice on the pay side. One the trader holds is listed all the same, and the button says why it cannot be sold. */
const canPay = (coin: WalletCoinView): boolean => canTrade(coin) || coin.atoms > 0n;

/** A held coin's own read does not say that its presale is still open, and a coin picked earlier may have launched since; the coins route's answer says both. */
function withPresale(coin: WalletCoinView, results: PickerInput["results"]): WalletCoinView {
  const fresh = results?.find((each) => each.coinType === coin.coinType) ?? null;
  return fresh && (presaleOf(fresh) || presaleOf(coin)) ? { ...coin, presale: fresh.presale } : coin;
}

/** Resolve either picker's choices, including base coins the wallet does not hold. */
export function pickedCoin(coinType: string, pair: SwapPair, input: Pick<PickerInput, "held" | "recent" | "markets" | "results">): WalletCoinView | null {
  const available = [...input.held, suiCoin(), usdcCoin(), ...input.recent, ...publicPreferredCoins(), ...input.markets.map(marketCoin), ...(input.results ?? []), ...pickerEcosystem(), pair.pay, pair.get];
  const coin = available.find((each) => each?.coinType === coinType) ?? null;
  return coin && withPresale(coin, input.results);
}

/** The picker groups use the same eligible rows as Home, with base coins in their own shortcuts. */
export function pickerView(input: PickerInput): SwapPicker {
  const available = { ...input, markets: [...input.markets, ...input.trending] };
  const canPick = (coin: WalletCoinView) => canPickCoin(coin.coinType, input) && (input.side === "get" || canPay(coin));
  const markets = input.markets.filter(({ coin }) => !isBaseCoin(coin.coin_type) && canPickCoin(coin.coin_type, input));
  const trending = otherMarkets(input.trending, input.held).filter(({ coin }) => canPickCoin(coin.coin_type, input)).slice(0, 8);
  const chipCoins = [suiCoin(), usdcCoin()].filter(canPick);
  const chips = chipCoins.map((coin) => ({ coin: swapCoinOf(coin, input.markets.find((each) => each.coin.coin_type === coin.coinType)?.verified ?? false), current: coin.coinType === input.current }));
  const figures = { ...input, markets: [...available.markets, ...(input.resultFigures ?? [])] };
  const row = (coin: WalletCoinView) => pickRow(coin, figures);
  const query = pickerQuery(input.query);
  if (query !== "") {
    const rows = searchCoins(available, query, canPick).map(row);
    return { side: input.side, query: input.query, chips, groups: rows.length ? [{ id: "results", title: "Results", rows }] : [], empty: input.results !== null && rows.length === 0 };
  }
  const ecosystem = pickerEcosystem().filter(canPick);
  const ecosystemKeys = new Set(ecosystem.map((coin) => coin.coinType));
  const groups: SwapPickGroup[] = [
    { id: "trending", title: "Trending", rows: trending.map((market) => row(marketCoin(market))) },
    { id: "new", title: "New", rows: markets.filter((market) => market.column === "new").map((market) => row(marketCoin(market))) },
    { id: "graduating", title: "Graduating", rows: markets.filter((market) => market.column === "graduating").map((market) => row(marketCoin(market))) },
    { id: "graduated", title: "Graduated", rows: markets.filter((market) => market.column === "graduated").map((market) => row(marketCoin(market))) },
    { id: "recent", title: "Recent", rows: input.recent.filter(canPick).slice(0, 3).map(row) },
    { id: "yours", title: "Yours", rows: yoursOf(input.held).filter(canPick).map(row) },
    { id: "ecosystem", title: "Ecosystem", rows: ecosystem.map(row) },
    { id: "memes", title: "Memes", rows: markets.filter(({ coin }) => !ecosystemKeys.has(coin.coin_type)).map((market) => row(marketCoin(market))) },
  ];
  const { trendingFeedback } = input;
  return {
    side: input.side,
    query: input.query,
    chips,
    groups: groups.filter(({ id, rows }) => rows.length > 0 || (id === "trending" && (trendingFeedback?.fetching || trendingFeedback?.message))),
    hot: trending.map((market) => hotPickCard(market, market.verified ?? false, input.current)),
    empty: false,
    trendingFeedback,
  };
}

/** How many coins a search lists. */
export const SEARCH_ROWS = 12;

/** A search's coins: your coins, the screen's and the search's answer, real ones above their copies as in every search, twelve at most. */
function searchCoins(
  input: Pick<PickerInput, "held" | "markets" | "results">,
  query: string,
  canPick: (coin: WalletCoinView) => boolean,
): readonly WalletCoinView[] {
  const local = [...input.held, ...publicPreferredCoins(), ...input.markets.map(marketCoin)].filter((coin) => pickerMatch(coin, query));
  const seen = new Set<string>();
  const found = [...local.map((coin) => withPresale(coin, input.results)), ...(input.results ?? [])].filter((coin) => !seen.has(coin.coinType) && canPick(coin) && seen.add(coin.coinType));
  return realCoinsFirst(found, query.toLowerCase(), ({ symbol, name, coinType, verifiedTeam }) => ({ symbol, name, coinType, verified: verifiedTeam })).slice(0, SEARCH_ROWS);
}

/** Offer eligible base shortcuts and the first three eligible coins in Home's Trending order. */
export function quickPicks(
  pay: WalletCoinView,
  trending: readonly SwapMarket[],
  held: readonly WalletCoinView[],
  canPick: (coinType: string) => boolean,
): readonly WalletCoinView[] {
  const eligible = (coinType: string) => coinType !== pay.coinType && canPick(coinType);
  const bases = [suiCoin(), usdcCoin()].filter((coin) => eligible(coin.coinType));
  const ranked = otherMarkets(trending, held).filter(({ coin }) => eligible(coin.coin_type)).slice(0, 3).map(marketCoin);
  return [...bases, ...ranked];
}

/** A V1 panel's dollars (`≈ $32.00`) as the board writes them (`$32.00`); nothing typed is `$0.00`; no price is nothing. */
export function usdFigure(text: string | null, amountTyped: boolean): string | null {
  if (!amountTyped) return "$0.00";
  if (text === null || text === NO_VALUE) return null;
  return text.replace(/^≈\s*/, "");
}

/** What the V1 controller says about the trade, as `actionView` needs it. */
export type ControlsState = Readonly<{
  cta: Readonly<{ label: string; enabled: boolean; busy: boolean; action: "trade" | "sign-in" | "retry" | "page" | null; block?: TradeBlock }>;
  successful: boolean;
  pending: boolean;
  /** The sent trade is being looked for on Sui, and the form is free again soon. */
  checking?: string | null;
  waiting: boolean;
  review: Review | null;
  quoteError: string | null;
  /** `quoteError` is no error: the trader's own no in the wallet, or a last trade that may still go through. */
  cancelled?: boolean;
  /** A swap of this wallet was sent and may still go through. It is said whatever else there is to say. */
  late?: string | null;
  /** What the trade gives and costs. */
  rows: QuoteRows;
  /** The first quote for this amount is on its way. */
  reading: boolean;
  /** The pay balance is still being read (a failed or missing read is not pending). */
  inBalancePending?: boolean;
  /** Set when the pay balance could not be read. */
  retryBalance?: (() => void) | null;
}>;

/**
 * What the dialog reads from whichever controller trades the pair: the V1 swap controller
 * (`useSwapFormControls`) or the curve controller (`SwapCurve.tsx`).
 */
export type SwapControls = ControlsState & Readonly<{
  locked: boolean;
  curveQuote?: Readonly<{ side: SwapSide; coinType: string }>;
  /** The minimum payout shown when a curve trade is pressed. */
  curveMinimumOut?: bigint;
  inCoin: WalletCoinView;
  /** The paid coin with the balance to show: the last one read, while a new one is on its way. Display only. */
  shownCoin?: WalletCoinView;
  inBalanceShown: boolean;
  inBalancePending: boolean;
  usesExactBalance: boolean;
  panels: Readonly<{ inUsd: string | null; out: Readonly<{ text: string; muted: boolean }>; outUsd: string | null }>;
  press: (acceptedMinimumOut?: bigint) => void;
  flip: () => void;
}>;

/** The button and what the last press came to: the board's words over the V1 controller's state. */
export function actionView(pair: SwapPair, controls: ControlsState): Pick<SwapDialogView, "action" | "error" | "notice"> {
  const kind = swapKind(pair);
  const [, doing, done] = SWAP_WORDS[kind];
  const verb = swapTitle(pair, null).replace(/^Swap$/, SWAP_WORDS[kind][0]);
  const quiet = { error: null, notice: null };
  if (pair.get === null) return { ...quiet, notice: controls.late ?? null, action: { verb, block: { reason: "Select a coin", field: "get" } } };
  if (controls.successful) return { ...quiet, action: { verb, done } };
  if (controls.checking) return { ...quiet, action: { verb, working: controls.checking } };
  if (controls.pending) return {
    error: null, notice: "Check your wallet or explorer before submitting again.",
    action: { verb, block: { reason: "Status unknown", tone: "wrong" } },
  };
  if (controls.cta.busy || controls.waiting) return { ...quiet, action: { verb, working: `${doing}…` } };
  const { quoteError, cancelled = false } = controls;
  return { action: readyAction(controls, verb, kind === "buy"), ...withLate(controls.late, cancelled ? { error: null, notice: quoteError } : { error: quoteError, notice: null }) };
}

/** An error and a notice share one line, and the code of an error ends it. */
export function withLate(late: string | null | undefined, { error, notice }: Readonly<{ error: string | null; notice: string | null }>) {
  const said = (words: string | null) => [late, words].filter(Boolean).join(" ") || null;
  return error === null ? { error, notice: said(notice) } : { error: said(error), notice };
}

/** The button with nothing in flight: sign in, retry, the coin's page, why it is off, or the trade's verb. */
function readyAction({ cta, review, quoteError, inBalancePending, retryBalance }: ControlsState, verb: string, buys: boolean): SwapDialogView["action"] {
  if (cta.action === "sign-in") return { verb: "Sign in" };
  if (cta.action === "retry" || cta.action === "page") return { verb: cta.label, waiting: !cta.enabled };
  if (cta.enabled) return { verb: review?.verb ?? verb, buys };
  if (retryBalance) return { verb, block: { reason: BALANCE_FAILED, fix: retryBalance } };
  if (cta.block) return { verb, block: cta.block };
  // The message above says what failed, with its code. A balance being read again may clear it.
  return quoteError === null || inBalancePending ? { verb, waiting: true } : { verb, block: CANT_TRADE };
}

/** A press trades (or signs in, or asks again) only while the button shows its verb. */
export function canPress({ block, waiting, working, done }: SwapDialogView["action"]): boolean {
  return !block && !waiting && working === undefined && done === undefined;
}

/** The pay balance as the board shows it: hidden, the amount, or nothing while it is not read (never a dash). */
export function payBalance(coin: WalletCoinView, known: boolean, hidden: boolean): string | null {
  if (hidden) return HIDDEN_AMOUNT;
  return known ? balanceFigure(coin.atoms, coin.decimals) : null;
}
