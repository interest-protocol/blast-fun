/*
 * The V2 Swap dialog's decisions, as plain functions: which coins sit on each side, what the dialog
 * is called, the picker's groups and the button's words. Every amount and quote figure comes from
 * the V1 swap controller (`useSwapFormControls`); this file only words them as the board draws them.
 */
import { atomsValue, HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";
import { communityMarks, coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { SOCIAL_TRADE_MAX_SLIPPAGE_BPS, SOCIAL_TRADE_MIN_SLIPPAGE_BPS, type SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";
import { parseTradeAmount } from "#web/components/launchpad/trade/amount.ts";

import { coinBrand } from "#web/components/blast-ui/coin-brand.ts";
import type { HotCoinCard } from "#web/components/blast-ui/blocks/home/search/index.ts";
import type { SwapCoin, SwapDialogView, SwapDir, SwapPicker, SwapPickGroup, SwapPickRow, SwapSide } from "#web/components/blast-ui/blocks/home/swap/SwapDialog.tsx";
import type { Move } from "#web/components/blast-ui/kit/Delta.tsx";
import { coinQuantity, priceText, PUBLIC_PREFERRED_COINS, type WalletCoinView } from "../../coins/coin-model.ts";
import { ECOSYSTEM_COIN_VIEWS, pickerFigures, pickerMatch, pickerQuery, tradableCoinView } from "../../coins/swap-model.ts";

/** An eligible Home board market and its lane and displayed figures. */
export type SwapMarket = Readonly<{
  coin: SocialTradeCoin;
  column: AppHomeColumn;
  marketCap: string | null;
  price: string | null;
  change: Move | null;
  verified?: boolean;
  /** The coin's line over the change's window, for the Hot cards. */
  spark?: readonly number[];
  sparkTrend?: SwapDir;
}>;

/** The two sides: what you pay, and what you get (none yet when opened from Swap). */
export type SwapPair = Readonly<{ pay: WalletCoinView; get: WalletCoinView | null }>;

/** What opens the dialog: a coin to buy (`to`), a coin to sell (`from`), or neither (Swap). */
export type SwapOpen = Readonly<{ from?: SocialTradeCoin; to?: SocialTradeCoin; side?: SwapSide }>;

export const SUI_COIN = PUBLIC_PREFERRED_COINS.find((coin) => coin.coinType === SUI_COIN_TYPE)!;
export const USDC_COIN = PUBLIC_PREFERRED_COINS.find((coin) => coin.coinType === USDC_COIN_TYPE)!;

/** A cash row's coin (SUI or USDC by its type), as the Swap dialog takes it: the dialog fills in what you hold. */
export function cashTradeCoin(coinType: string): SocialTradeCoin {
  const coin = coinType === USDC_COIN.coinType ? USDC_COIN : SUI_COIN;
  return { coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, decimals: coin.decimals, icon_url: null, usd_price: null, presale_id: null };
}

/** The board's amount when the dialog opens paying SUI. */
export const OPEN_AMOUNT = "10";
export const PRESETS = [["25%", "25"], ["50%", "50"], ["75%", "75"], ["Max", "max"]] as const;

const SLIPPAGE_RANGE = `${SOCIAL_TRADE_MIN_SLIPPAGE_BPS / 100}–${SOCIAL_TRADE_MAX_SLIPPAGE_BPS / 100}%`;
export const SLIPPAGE_ERROR = `Enter ${SLIPPAGE_RANGE}.`;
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
export function swapKind({ pay, get }: SwapPair): SwapKind {
  if (get === null) return "swap";
  if (!isBaseCoin(get.coinType)) return "buy";
  return isBaseCoin(pay.coinType) ? "swap" : "sell";
}

/** The coin the V1 controller names its button after (`focus`): the one bought or sold. */
export function focusKey(pair: SwapPair): string | null {
  const kind = swapKind(pair);
  return kind === "buy" ? pair.get!.key : kind === "sell" ? pair.pay.key : null;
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
  const own = (coin: SocialTradeCoin) => held.find((each) => each.coinType === coin.coin_type) ?? tradableCoinView(coin);
  if (open.from) {
    const pay = own(open.from);
    const get = open.to ? own(open.to) : pay.coinType === SUI_COIN_TYPE ? USDC_COIN : SUI_COIN;
    return { pay, get: get.coinType === pay.coinType ? null : get };
  }
  const pay = held.find((each) => each.coinType === SUI_COIN_TYPE) ?? SUI_COIN;
  return { pay, get: open.to ? (open.to.coin_type === SUI_COIN_TYPE ? USDC_COIN : own(open.to)) : null };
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
    return { pair: { pay: coin, get: swapped ? pair.pay : pair.get }, clear: true };
  }
  if (coin.coinType !== pair.pay.coinType) return { pair: { pay: pair.pay, get: coin }, clear: false };
  const pay = pair.get ?? (coin.coinType === SUI_COIN_TYPE ? USDC_COIN : SUI_COIN);
  return { pair: { pay, get: coin }, clear: true };
}

/** The recent picks, newest first, at most four kept. */
export function withRecent(recent: readonly WalletCoinView[], coin: WalletCoinView): readonly WalletCoinView[] {
  return [coin, ...recent.filter((each) => each.coinType !== coin.coinType)].slice(0, 4);
}

export function swapCoinOf(coin: WalletCoinView, verified = false): SwapCoin {
  const logo = coinBrand(coin.coinType)?.src ?? coin.iconUrl;
  return { key: coin.coinType, symbol: coin.symbol, name: coin.name, logo, verified, verifiedCommunity: communityMarks(coin.coinType)?.verifiedCommunity };
}

/** What a picker row or card says for the check it draws. */
function checkWords({ verified, verifiedCommunity }: Pick<SwapCoin, "verified" | "verifiedCommunity">): string {
  if (verifiedCommunity) return ", Verified community";
  return verified ? ", verified" : "";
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
    const view = tradableCoinView({ coin_type: coin.coin_type, symbol: coin.symbol, name: coin.name ?? coin.symbol, decimals: coin.decimals, icon_url: coin.icon_url ?? null, usd_price: null, presale_id: coin.presale_id ?? null });
    const value = coin.value_usd === null ? null : Number(coin.value_usd);
    return [{ ...view, atoms, amount: atomsValue(atoms, coin.decimals) ?? 0, value, price: value !== null && atoms > 0n ? value / (atomsValue(atoms, coin.decimals) || 1) : null }];
  });
  const balances = portfolio.balances;
  return [base(SUI_COIN, balances?.sui), base(USDC_COIN, balances?.usdc), ...coins].filter((coin): coin is WalletCoinView => coin !== null);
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
export function pickRow(coin: WalletCoinView, input: Pick<PickerInput, "held" | "markets" | "hidden" | "current">): SwapPickRow {
  const own = input.held.find((each) => each.coinType === coin.coinType && each.atoms > 0n);
  const market = input.markets.find((each) => each.coin.coin_type === coin.coinType);
  const swapCoin = swapCoinOf(own ?? coin, market?.verified ?? false);
  const current = coin.coinType === input.current;
  const check = checkWords(swapCoin);
  if (own) {
    const figures = pickerFigures(own, input.hidden);
    const sub = figures.amount === HIDDEN_AMOUNT ? HIDDEN_AMOUNT : `${figures.amount ?? coinQuantity(own.amount)} ${own.symbol}`;
    return { coin: swapCoin, top: figures.value, sub, dir: "flat", label: `${own.name}, ${own.symbol}, you hold ${figures.value ?? sub}${check}`, current };
  }
  const top = market?.marketCap ?? market?.price ?? (coin.price === null ? null : priceText(coin.price));
  const what = market?.marketCap ? "market cap" : "price";
  const sub = moveText(market?.change);
  const label = [coin.name, coin.symbol, top && `${what} ${top}`, sub].filter(Boolean).join(", ") + check;
  return { coin: swapCoin, top, sub, dir: market?.change?.dir ?? "flat", label, current };
}

const marketCoin = (market: SwapMarket) => tradableCoinView(market.coin);

/**
 * A trending market as a Hot card: no href, since the picker takes the coin instead of opening it.
 * It carries what a picker row carries — the verified check and the coin already on this side —
 * so the two ways of showing the same coin say the same things about it.
 */
export function hotPickCard(market: SwapMarket, verified: boolean, current: string | null): HotCoinCard {
  const coin = marketCoin(market);
  const value = market.marketCap ?? market.price;
  const verifiedCommunity = communityMarks(coin.coinType)?.verifiedCommunity;
  return {
    key: coin.coinType,
    name: coin.name,
    symbol: coin.symbol,
    logo: coin.iconUrl ?? null,
    toneKey: coin.coinType,
    verified: verified || verifiedCommunity,
    current: coin.coinType === current ? true : undefined,
    spark: market.spark,
    sparkTrend: market.sparkTrend,
    value,
    change: market.change,
    label: [coin.name, coin.symbol, value ? `${market.marketCap ? "market cap" : "price"} ${value}` : null, moveText(market.change)].filter(Boolean).join(", ")
      + checkWords({ verified, verifiedCommunity }),
  };
}
const PICKER_ECOSYSTEM = ECOSYSTEM_COIN_VIEWS.filter((coin) => {
  const category = coreCoin(coin.coinType)?.category;
  return !isBaseCoin(coin.coinType) && category !== "Legacy" && category !== "Community";
});

/** Only a resolved curve restricts the opposite side to its quote coin. Picking the other side still flips the pair. */
export function canPickCoin(coinType: string, { opposite, oppositeQuote }: Pick<PickerInput, "opposite" | "oppositeQuote">): boolean {
  return oppositeQuote === undefined || coinType === oppositeQuote || coinType === opposite;
}

/** Resolve either picker's choices, including base coins the wallet does not hold. */
export function pickedCoin(coinType: string, pair: SwapPair, input: Pick<PickerInput, "held" | "recent" | "markets" | "results">): WalletCoinView | null {
  const available = [...input.held, SUI_COIN, USDC_COIN, ...input.recent, ...PUBLIC_PREFERRED_COINS, ...input.markets.map(marketCoin), ...(input.results ?? []), ...PICKER_ECOSYSTEM, pair.pay, pair.get];
  return available.find((coin) => coin?.coinType === coinType) ?? null;
}

/** The picker groups use the same eligible rows as Home, with base coins in their own shortcuts. */
export function pickerView(input: PickerInput): SwapPicker {
  const available = { ...input, markets: [...input.markets, ...input.trending] };
  const canPick = (coin: WalletCoinView) => canPickCoin(coin.coinType, input);
  const markets = input.markets.filter(({ coin }) => !isBaseCoin(coin.coin_type) && canPickCoin(coin.coin_type, input));
  const trending = otherMarkets(input.trending, input.held).filter(({ coin }) => canPickCoin(coin.coin_type, input)).slice(0, 8);
  const chipCoins = [SUI_COIN, USDC_COIN].filter(canPick);
  const chips = chipCoins.map((coin) => ({ coin: swapCoinOf(coin, input.markets.find((each) => each.coin.coin_type === coin.coinType)?.verified ?? false), current: coin.coinType === input.current }));
  const row = (coin: WalletCoinView) => pickRow(coin, available);
  const query = pickerQuery(input.query);
  if (query !== "") {
    const rows = searchCoins(available, query, canPick).map(row);
    return { side: input.side, query: input.query, chips, groups: rows.length ? [{ id: "results", title: "Results", rows }] : [], empty: input.results !== null && rows.length === 0 };
  }
  const ecosystem = PICKER_ECOSYSTEM.filter(canPick);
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

/** A search's coins: your coins and the screen's that match, then the coins route's answer, twelve at most. */
function searchCoins(
  input: Pick<PickerInput, "held" | "markets" | "results">,
  query: string,
  canPick: (coin: WalletCoinView) => boolean,
): readonly WalletCoinView[] {
  const local = [...input.held, ...PUBLIC_PREFERRED_COINS, ...input.markets.map(marketCoin)].filter((coin) => pickerMatch(coin, query));
  const seen = new Set<string>();
  return [...local, ...(input.results ?? [])].filter((coin) => !seen.has(coin.coinType) && canPick(coin) && seen.add(coin.coinType)).slice(0, 12);
}

/** Offer eligible base shortcuts and the first three eligible coins in Home's Trending order. */
export function quickPicks(
  pay: WalletCoinView,
  trending: readonly SwapMarket[],
  held: readonly WalletCoinView[],
  canPick: (coinType: string) => boolean,
): readonly WalletCoinView[] {
  const eligible = (coinType: string) => coinType !== pay.coinType && canPick(coinType);
  const bases = [SUI_COIN, USDC_COIN].filter((coin) => eligible(coin.coinType));
  const ranked = otherMarkets(trending, held).filter(({ coin }) => eligible(coin.coin_type)).slice(0, 3).map(marketCoin);
  return [...bases, ...ranked];
}

/** A V1 panel's dollars (`≈ $32.00`) as the board writes them (`$32.00`); nothing typed is `$0.00`; no price is nothing. */
export function usdFigure(text: string | null, amountTyped: boolean): string | null {
  if (!amountTyped) return "$0.00";
  if (text === null || text === NO_VALUE) return null;
  return text.replace(/^≈\s*/, "");
}

/**
 * The V1 money sentence (`Pay 10 SUI for at least 655,290 STONE. Blast fee 0.3%.`) in the board's
 * order (`Buy at least 655,290 STONE for 10 SUI. Blast fee 0.3%.`). Any other line is kept as it is.
 */
export function boardLine(cost: string, kind: SwapKind): string {
  const parsed = /^(?:Pay|Sell) (.+?) for at least (.+?)\.((?: .*)?)$/.exec(cost);
  if (!parsed) return cost;
  const [, spend, least, rest] = parsed;
  return kind === "buy" ? `Buy at least ${least} for ${spend}.${rest}` : `${SWAP_WORDS[kind][0]} ${spend} for at least ${least}.${rest}`;
}

/** What the V1 controller says about the trade, as `actionView` needs it. */
export type ControlsState = Readonly<{
  cta: Readonly<{ label: string; enabled: boolean; busy: boolean; action: "trade" | "sign-in" | "retry" | null; reason?: string; /** The field that solves the reason. */ field?: "pay" | "get" }>;
  successful: boolean;
  pending: boolean;
  waiting: boolean;
  review: string | null;
  warning: string | null;
  quoteError: string | null;
  cost: string | null;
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
  inBalanceShown: boolean;
  inBalancePending: boolean;
  usesExactBalance: boolean;
  panels: Readonly<{ inUsd: string | null; out: Readonly<{ text: string; muted: boolean }>; outUsd: string | null }>;
  press: (acceptedMinimumOut?: bigint) => void;
  flip: () => void;
}>;

const ENTER_AMOUNT = "Enter an amount.";
const NO_MARKET = "No market for this trade yet. Choose a different token.";

/** The button's own words for reasons the V1 controllers write as a sentence. */
const SHORT_REASONS: Readonly<Record<string, string>> = {
  "This trade wouldn’t go through right now.": "This trade won’t go through now",
};

/** The button and its line: the board's words over the V1 controller's state. */
export function actionView(pair: SwapPair, controls: ControlsState): Pick<SwapDialogView, "action" | "line"> {
  const kind = swapKind(pair);
  const [, doing, done] = SWAP_WORDS[kind];
  const verb = swapTitle(pair, null).replace(/^Swap$/, SWAP_WORDS[kind][0]);
  if (pair.get === null) return { action: { verb, block: { reason: "Select a coin", field: "get" } }, line: null };
  if (controls.successful) return { action: { verb, done }, line: null };
  if (controls.pending) return {
    action: { verb, block: { reason: "Status unknown", tone: "wrong" } },
    line: { text: "Check your wallet or explorer before submitting again.", strong: false },
  };
  if (controls.cta.busy || controls.waiting) return { action: { verb, working: `${doing}…` }, line: null };
  return { action: readyAction(pair, controls, verb), line: actionLine(controls, kind) };
}

/** The line under the amounts: a quote error, review or warning first, else the money sentence. The button says why it is off, so the line does not. */
function actionLine(controls: ControlsState, kind: SwapKind): SwapDialogView["line"] {
  if (controls.quoteError !== null) return { text: controls.quoteError, strong: true };
  if (controls.review !== null) {
    const warning = controls.warning ?? "The minimum changed.";
    const cost = controls.cost === null ? "" : ` ${boardLine(controls.cost, kind)}`;
    return { text: `${warning}${cost} Press again to trade.`, strong: true };
  }
  if (controls.warning !== null) return { text: controls.warning, strong: true };
  if (controls.cta.reason !== undefined) return null;
  return controls.cost === null ? null : { text: boardLine(controls.cost, kind), strong: false };
}

/** The button with nothing in flight: sign in, retry, why it is off, or the trade's verb. */
function readyAction(pair: SwapPair, { cta, quoteError, inBalancePending, retryBalance }: ControlsState, verb: string): SwapDialogView["action"] {
  if (cta.action === "sign-in") return { verb: "Sign in" };
  if (cta.action === "retry") return { verb: cta.label, waiting: !cta.enabled };
  if (cta.enabled) return { verb };
  if (cta.reason === ENTER_AMOUNT) return { verb, block: { reason: "Enter an amount", field: "pay" } };
  // Off with no action is the V1 controller's: it blames the wallet while the balance is still being read.
  if (inBalancePending && cta.action === null) return { verb, waiting: true };
  if (retryBalance) return { verb, block: { reason: "Balance didn’t load. Try again", fix: retryBalance } };
  if (cta.reason === `Not enough ${pair.pay.symbol} for this amount.`) return { verb, block: { reason: `Not enough ${pair.pay.symbol}`, tone: "wrong", field: "pay" } };
  if (cta.reason === NO_MARKET) return { verb, block: { reason: "No market yet. Pick another coin", tone: "wrong", field: "get" } };
  if (cta.reason !== undefined) return { verb, block: { reason: SHORT_REASONS[cta.reason] ?? cta.reason.replace(/\.$/, ""), tone: "wrong", ...(cta.field && { field: cta.field }) } };
  // The line above says what failed, with its code.
  return quoteError === null ? { verb, waiting: true } : { verb, block: { reason: "Can’t trade right now", tone: "wrong" } };
}

/** A press trades (or signs in, or asks again) only while the button shows its verb. */
export function canPress({ block, waiting, working, done }: SwapDialogView["action"]): boolean {
  return !block && !waiting && working === undefined && done === undefined;
}

/** The pay balance as the board shows it: hidden, the amount, or nothing while it is not read (never a dash). */
export function payBalance(coin: WalletCoinView, known: boolean, hidden: boolean): string | null {
  if (hidden) return HIDDEN_AMOUNT;
  return known ? coinQuantity(atomsValue(coin.atoms, coin.decimals) ?? 0) : null;
}
