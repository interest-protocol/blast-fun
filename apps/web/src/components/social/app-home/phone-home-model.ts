/*
 * The phone Home's pure mapping: the wallet pill, the ticker's buy, the ⚡ pill per row, Trending's
 * read and the filter button's name. The phone and desktop trees share the coin mapper
 * (`home-coin-view.ts`) and the choices (`use-home-controller.ts`); these pieces are phone-only.
 */
import { buyerTone } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import type { TapeNames } from "../buy-alerts/tape-names";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_DEFAULT_QUERY, type HomeQuery, type HomeSort } from "@blast/core/modules/social/contracts/home.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { exactAtoms, exactText } from "@blast/core/lib/exact-amount.ts";
import { HIDDEN_AMOUNT, shortAddress, utc, venueName } from "@blast/core/lib/format.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { isMigratorVenue } from "@blast/core/modules/launchpad-contract/venues.ts";
import { headerWallet } from "#web/components/blast-ui/header-figures.ts";
import type { PortfolioSummaryState, WalletCoin } from "#web/components/blast-ui/portfolio.ts";
import { quickPayCoin } from "#web/components/blast-ui/coin-brand.ts";
import type { PhoneQuickBuy } from "#web/components/blast-ui/blocks/home/phone/coin.ts";
import type { PhoneQuickBuySheetProps } from "#web/components/blast-ui/blocks/home/phone/PhoneQuickBuySheet.tsx";
import { isQuickAmount, quickAmount, type QuickPreset } from "#web/components/blast-ui/blocks/home/quick-preset.ts";
import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";
import type { PhoneTickerBuy } from "#web/components/blast-ui/blocks/home/phone/PhoneTicker.tsx";
import { trendingListOf, trendingSortOf, type RankedListKey } from "#web/components/blast-ui/blocks/home/trending-orders.ts";

import { diagnosticMessage, publicErrorCopy } from "#web/lib/errors.ts";
import { homeBuyRoute, homeCoinHref, tradeCoinOf, type HomeBuyRoute } from "../coin-home/home-model";
import type { TradeAction } from "../coins/swap-model";
import { quickBuyAction, type QuickBuy, type QuickPay, type TrendingWindow } from "./app-home-model";
import { presetText } from "./wallet/wallet-model";
import type { PresetPrefs } from "#web/components/blast-ui/preset-prefs.ts";
import { numberDecimal, readableUsd, readableUsdWhole } from "#web/lib/market-format.ts";
import { liveTradeId, whoOf, worthOf, type LiveTrade } from "./live-trades-model";
import { heldUsd, smallHolding } from "./portfolio/portfolio-model.ts";
import type { Portfolio } from "./portfolio/use-portfolio";
import type { HomeTickerTrade, SettledTickerTrade } from "./use-home-board";

export function phoneWallet(portfolio: PortfolioSummaryState, hidden: boolean) {
  return headerWallet(portfolio, hidden, true);
}

/** The trade's fee as the ticker says it; none when the fill's fee is not known (a DEX trade), so the line is left out. */
function tickerFee(trade: SettledTickerTrade): string | undefined {
  const { coin, fees } = trade;
  if (!fees) return undefined;
  const quote = exactAtoms(fees.quote, fees.quoteDecimals);
  const meme = exactAtoms(fees.meme, coin.decimals);
  if (!quote || !meme) return undefined;
  const charged = [quote.n > 0n && `${exactText(quote)} ${fees.quoteSymbol}`, meme.n > 0n && `${exactText(meme)} ${coin.symbol}`].filter(Boolean);
  return `Trade fee ${charged.join(" + ") || "0"}`;
}

/** What the ticker says a trade paid. */
export const tickerPaid = ({ amount, pay, usd }: Pick<SettledTickerTrade, "amount" | "pay" | "usd">) =>
  ({ amount, pay, worth: usd != null && Number(usd) > 0 ? readableUsd(usd) : undefined });

/** The trade's id in the server's list. */
export const tickerTradeId = ({ coin, id, position, side }: SettledTickerTrade) => liveTradeId(position ?? id, coin.coin_type, side);

/**
 * The ticker shows the latest real trade and uses the reported wallet and venue when present. A wallet
 * `names` can name is a public Blast account: their callsign and face stand in for the short address.
 *
 * Named or not, the trader gets a ball, tinted from whatever identifies them, because a name can
 * arrive while their fill is still on the tape (`tape-names.ts`) and a ball appearing from nothing
 * at that moment would shove the pill sideways. The text still changes width — a callsign is not an
 * address — so the ticker crossfades it rather than snapping.
 */
export function tickerTrade(trade: SettledTickerTrade | null, names: TapeNames): PhoneTickerBuy | null {
  if (!trade) return null;
  const { actor, atMs, big, coin, expiresAt, id, side, venue } = trade;
  const fee = tickerFee(trade);
  const sellReturn = side === "sell" && venue === "blast_curve" && trade.position ? names.returns?.get(trade.position) : undefined;
  // Only the server's answer for this very trade names its trader: whose a wallet is today says nothing about it.
  const person = trade.position ? names.trades.get(trade.position) : undefined;
  return {
    id,
    trade: tickerTradeId(trade),
    expiresAt,
    atMs,
    // Their callsign, face and tint, or the short wallet address for anybody no account names.
    who: person
      ? { name: person.callsign, avatar: person.avatar, tone: person.tone }
      : { name: actor ? shortAddress(actor, 4, 4) : "A trader", avatar: null, tone: buyerTone(actor ?? "a trader") },
    verb: side === "sell" ? "sold" : "bought",
    ...tickerPaid(trade),
    big,
    details: venue ? `${venueName(venue)} · ${utc(atMs)}` : utc(atMs),
    ...(fee && { fee }),
    ...(sellReturn && { sellReturn }),
    coin: { symbol: coin.symbol, name: coin.name, href: homeCoinHref(coin as unknown as HomeCoin) ?? coinPagePath(coin.coin_type), logo: coin.icon_url, toneKey: coin.coin_type, kind: tradedKind(venue) },
  };
}

const VERB = { buy: "bought", sell: "sold", join: "backed" } as const;

/**
 * The newest trade from before the page opened, for the live line until one lands. Its trader is named by the tape alone,
 * never by the read that brought the trade: the tape drops a name with the device's switch and when its answer lapses.
 */
export function lastTickerTrade(trade: LiveTrade | null, names: TapeNames): PhoneTickerBuy | null {
  if (!trade) return null;
  const { atMs, coin, id, side } = trade;
  const who = whoOf({ ...trade, account: undefined }, names, 0);
  return {
    id, atMs, big: false, verb: VERB[side], worth: worthOf(trade) ?? undefined, details: utc(atMs),
    who: { name: who?.name ?? "A trader", avatar: who?.src ?? null, tone: buyerTone(who?.toneKey ?? "a trader") },
    coin: { symbol: coin.symbol, name: coin.name, href: homeCoinHref({ ...coin, launch_id: coin.coin_type }) ?? coinPagePath(coin.coin_type), logo: coin.icon_url, toneKey: coin.coin_type },
  };
}

/** What the coins add up to, and whether that is the whole of it. Coins that all lack a price have no total: it is unknown, not zero. */
function coinsTotal({ coins, holdingsCurrent, holdingsMessage, state }: Pick<Portfolio, "coins" | "holdingsCurrent" | "holdingsMessage" | "state">): Readonly<{ usd: number | null; whole: boolean }> {
  const worths = coins?.filter((coin) => !smallHolding(coin)).map(heldUsd) ?? [];
  const known = worths.filter((usd) => usd !== null);
  if (worths.length && !known.length) return { usd: null, whole: false };
  const outdated = !holdingsCurrent || Boolean(holdingsMessage) || (state.status === "ready" && state.summary.outdated === true);
  return { usd: known.reduce((sum, usd) => sum + usd, 0), whole: !outdated && known.length === worths.length };
}

/** What the viewer's coins are worth, for the Positions filter, starred like the balance when it is not the whole of it; null while they load, and undefined when nobody can say. */
export function positionsWorth(portfolio: Pick<Portfolio, "coins" | "hidden" | "holdingsCurrent" | "holdingsMessage" | "state">): string | null | undefined {
  const { coins, hidden, holdingsMessage, state } = portfolio;
  if (coins) {
    const { usd, whole } = coinsTotal(portfolio);
    if (usd === null) return undefined;
    return `${hidden ? HIDDEN_AMOUNT : readableUsdWhole(numberDecimal(usd))}${whole ? "" : "*"}`;
  }
  return holdingsMessage || state.status === "unavailable" ? undefined : null;
}

/** Where a trade landed says where its coin is; an order routed through other markets says neither. */
function tradedKind(venue: HomeTickerTrade["venue"]): OpeningCoin["kind"] {
  if (venue === "blast_curve") return "bonding";
  return venue && isMigratorVenue(venue) ? "graduated" : undefined;
}

/** `amount` (a decimal string) in atoms of `pay`; null when it does not parse. */
export function payAtoms(amount: string, pay: QuickPay): bigint | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!match) return null;
  const { decimals } = quickPayCoin(pay);
  const fraction = (match[2] ?? "").slice(0, decimals).padEnd(decimals, "0");
  return BigInt(match[1]!) * 10n ** BigInt(decimals) + BigInt(fraction || "0");
}

/** A balance as the Quick buy sheet shows it: grouped, two decimals ("1,930.12"). */
const units = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * A balance in atoms as a bolt says it. Two decimals everywhere else would turn a real holding into
 * "0.00" and read as nothing at all, so anything under a cent says so in words instead.
 */
function heldText(atoms: string, pay: QuickPay): string {
  const value = Number(BigInt(atoms)) / 10 ** quickPayCoin(pay).decimals;
  return value > 0 && value < 0.01 ? "under 0.01" : units(value);
}

/** A decimal cut (never rounded up) to six places, without trailing zeros: `1.2345678` reads `1.234567`. */
const sixPlaces = (text: string) => text.replace(/(\.\d{6})\d+$/, "$1").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");

/**
 * The Quick buy presets (the phone sheet and the desktop popover): the trader's own percents and Max of the pay coin held (Jose, 2026-11-28: trade
 * presets are shares of the balance), each with the amount it writes into the field. Blast pays the
 * fee, so the last one is the whole balance and reads Max. When Blast cannot pay the fee and the pay coin is SUI,
 * the wallet needs gas on top, so Max cannot be sent: the trade is refused with its reason (`walletFeeOffer`), as 100% was. The shares read as the wallet's own presets do (`presetText`: 3 places
 * for SUI, 2 for USDC, cut down, so a share never spends more than its percent; a share too small for
 * those places keeps up to six), and Max is the balance cut to the six places a bolt keeps. With no balance read yet, or nothing held, a preset has no amount and is not pickable; nor is a share that comes to
 * the same amount as one before it (a wallet of a cent), so one tap never lights two chips.
 */
export function quickPercentPresets({ pay, percents }: Pick<PresetPrefs, "pay" | "percents">, held: string | undefined): readonly QuickPreset[] {
  const shares = [...percents, 100];
  const max = held === undefined ? 0n : BigInt(held);
  const amounts = shares.map((share) => {
    const text = max > 0n ? sixPlaces(presetText({ key: pay, decimals: quickPayCoin(pay).decimals }, max, share)) : null;
    return text !== null && isQuickAmount(text) ? text : null;
  });
  return shares.map((share, at) => {
    const amount = amounts[at] ?? null;
    const twin = amount !== null && amounts.slice(0, at).some((before) => before !== null && Number(before) === Number(amount));
    return { label: share === 100 ? "Max" : `${share}%`, amount: twin ? null : amount };
  });
}

/** The line under a Quick buy amount that cannot be used: red once something was typed that is no amount. */
function noAmountNote(typed: string, mistyped: boolean) {
  if (mistyped) return { text: diagnosticMessage(publicErrorCopy("invalid_preset_amount"), { code: "invalid_preset_amount" }), low: true };
  return { text: /[1-9]/.test(typed) ? "Finish the amount, or remove the point." : "Enter an amount.", low: false };
}

/** The line under one the wallet cannot cover. */
const shortNote = (low: boolean, coin: string) => low ? { text: `Not enough ${coin}. Lower the amount or switch coin.`, low: true } : null;

/** What one buy costs, to the cent; never "$0.00" for a buy that costs something. */
const costText = (usd: number) => (usd > 0 && usd < 0.01 ? "< $0.01" : `$${units(usd)}`);

/**
 * The Quick buy sheet's figures for the typed amount: each coin's balance, whether the wallet holds
 * less (by atoms, exact), the line under the presets, and the receipt (what one buy costs at the
 * wallet's own SUI price, and how many buys the balance covers) once the amount is good and the
 * wallet known.
 */
export function quickBuySheetView(typed: string, quick: Pick<PresetPrefs, "pay" | "percents">, wallet: Readonly<{ sui: WalletCoin; usdc: WalletCoin }> | null, atoms: Readonly<Record<QuickPay, string>> | null):
Pick<PhoneQuickBuySheetProps, "balances" | "low" | "note" | "receipt" | "presets"> {
  const { pay } = quick;
  const text = quickAmount(typed);
  const want = text === null ? null : payAtoms(text, pay);
  const held = atoms?.[pay];
  const low = held !== undefined && want !== null && BigInt(held) < want;
  const good = text !== null;
  // Nothing yet, and "0." or "2." on its way to 2.5, are only missing.
  const mistyped = !good && !/^(?:[0.]*|\d{1,9}\.)$/.test(typed.trim());
  const coin = quickPayCoin(pay).symbol;
  const mine = wallet?.[pay] ?? null;
  const price = pay === "usdc" ? 1 : mine && mine.usd !== null && mine.units > 0 ? mine.usd / mine.units : null;
  return {
    balances: { SUI: wallet ? units(wallet.sui.units) : null, USDC: wallet ? units(wallet.usdc.units) : null },
    presets: quickPercentPresets(quick, held),
    low: low || mistyped,
    note: good ? shortNote(low, coin) : noAmountNote(typed, mistyped),
    receipt: want !== null && !low && mine && held !== undefined ? {
      each: price === null ? null : costText(Number(text) * price),
      left: String(BigInt(held) / want),
    } : null,
  };
}

/** A press on this route signs a trade (a presale join only opens its sheet), so it waits for the signing wallet. */
export function buySigns(route: HomeBuyRoute): boolean {
  return route !== "join";
}

/**
 * Whether the pill reads as affordable. A presale join opens the sale's own sheet, which pays from
 * whichever coin covers it, so the ⚡ coin's balance never blocks it; a trade spends that coin, so
 * the pill is short only when its balance is known and below the amount.
 */
export function quickBuyEnough(route: HomeBuyRoute, held: string | undefined, want: bigint | null): boolean {
  return route === "join" || held === undefined || want === null || BigInt(held) >= want;
}

/** What one row's ⚡ does and shows: the route, the trade it starts, and its pill (null: no ⚡). */
export type RowBuy = Readonly<{ route: HomeBuyRoute; curveQuoteType?: string; action: TradeAction; pay: QuickPay; amount: string; pill: PhoneQuickBuy }>;

/** A Home row or card offers Sell when its coin trades on the curve or a pool. */
export function rowSell(buy: RowBuy | null): boolean {
  return buy?.route === "curve" || buy?.route === "swap";
}

/**
 * A row's ⚡: none while trading is off or the coin has nothing to buy now. `enough` is false only when a trade's coin is known and short (`quickBuyEnough`).
 */
export function rowBuy(coin: AppHomeCoin, quick: QuickBuy, nowMs: number, trading: boolean, balances: Readonly<Record<QuickPay, string>> | null): RowBuy | null {
  const home = coin as unknown as HomeCoin;
  const route = trading ? homeBuyRoute(home, nowMs) : null;
  if (route === null) return null;
  const { action, spend } = quickBuyAction(route, tradeCoinOf(home, route), quick);
  const held = balances?.[spend.pay];
  const said = quick.balancesHidden ? HIDDEN_AMOUNT : held && heldText(held, spend.pay);
  return {
    route, action, pay: spend.pay, amount: spend.amount,
    ...(route === "curve" && home.quote?.type ? { curveQuoteType: home.quote.type } : {}),
    pill: { amount: spend.amount, coin: quickPayCoin(spend.pay).symbol, ...quickPayFacts(route, spend, held), held: held === undefined ? null : said, signs: buySigns(route) },
  };
}

/**
 * Whether the Quick Buy coin covers one buy, and whether a buy it does not cover may still go:
 * a curve or pool buy pays from another wallet coin when the Quick Buy coin is short (Jose: "route
 * from any coin to the coin that you need"). `enough` stays the Quick Buy coin's own balance fact
 * (it is optimistic while the balance is unread); the tap reads the wallet again before it routes.
 */
export function quickPayFacts(route: HomeBuyRoute, spend: Readonly<{ amount: string; pay: QuickPay }>, held: string | undefined): Readonly<{ enough: boolean; routes?: true }> {
  const want = payAtoms(spend.amount, spend.pay);
  const enough = quickBuyEnough(route, held, want);
  return !enough && want !== null && want > 0n && (route === "curve" || route === "swap") ? { enough, routes: true } : { enough };
}

/** Daily Trending requests the mixed order. The Volume header always requests pure volume. */
export const TRENDING_ORDER: Readonly<Record<string, HomeSort>> = {
  trending: "trending",
  volume: "trending",
  gainers: "trending",
  marketCap: "market_cap",
  newest: "newest",
  /** Most holders: every coin with a holder count, the most first. Curves still filling are not in this read. */
  mostHeld: "held",
  // The List's header-only sorts: Trending's read, ranked in the browser.
  tx: "trending",
  net: "trending",
  top10: "trending",
  dev: "trending",
};

export function trendingSort(sort: string): string {
  return Object.hasOwn(TRENDING_ORDER, sort) ? sort : "trending";
}

// The daily publisher seed and browser read share server-side eligibility.
export const HIDE_ZERO_TRADES_24H = true;

/** Trending's Home read, the same on the phone, the desktop and the server's first paint. */
export function trendingQuery(window: TrendingWindow, sort: string, limit: number, hideZeroTrades = HIDE_ZERO_TRADES_24H): HomeQuery {
  const selected = trendingSort(sort);
  const order = TRENDING_ORDER[selected]!;
  return {
    ...HOME_DEFAULT_QUERY, window, sort: order, limit, presales: true, communityOnly: true,
    ...(window === "1m" && { minuteChange: true }),
    // Money moves only the list Home opens on, never an order the trader picked.
    ...(selected === "trending" && { promoted: true }),
    ...((window === "5m" || window === "6h") && { windowOpen: true }),
    ...(window === "24h" && selected === "trending" ? { dailyGainers: true } : {}),
    ...(hideZeroTrades && window === "24h" && order === "trending" ? { hideZeroTrades: true } : {}),
  };
}

/**
 * The sort Trending applies: a browser-ranked sort (Gainers, a List header's) whose figure no row has
 * falls back to Trending, the order its read already has, so an empty column never shows as the
 * order. The chosen sort stays stored and applies again once a row has its figure.
 */
export function shownTrendingSort<T>(rows: readonly T[], sort: string, figure: (row: T, sort: string) => number | null): string {
  if (sort === "trending" || sort === "volume" || TRENDING_ORDER[sort] !== "trending" || rows.length === 0) return sort;
  return rows.some((row) => figure(row, sort) !== null) ? sort : "trending";
}

/**
 * A sort that rides Trending's read but is not Trending (Gainers, a List header's): the read's coins by
 * that figure, highest first, rows with no figure last; ties keep the read's order. Each row's figure
 * is worked out once. Every other sort keeps the read's order.
 */
export function trendingRows<T>(rows: readonly T[], sort: string, figure: (row: T, sort: string) => number | null): readonly T[] {
  if (sort === "trending" || sort === "volume" || TRENDING_ORDER[sort] !== "trending") return rows;
  return rows
    .map((row) => ({ row, value: figure(row, sort) ?? -Infinity }))
    .toSorted((a, b) => b.value - a.value)
    .map(({ row }) => row);
}

/** Movers or Most holders, when that is the list a saved order names; null for Trending itself. */
export function rankedListOf(sort: string): RankedListKey | null {
  const list = trendingListOf(sort);
  return list === "trending" ? null : list;
}

/** The picked order without a List header's own (Net, Trades...): Movers, Most holders, or Trending in its Sort. */
export function chipSort(sort: string): string {
  return rankedListOf(sort) ?? trendingSortOf(sort);
}

/**
 * The sort a Trending view ranks by: the List takes a header's own sort when one is set, else the
 * chip; Grid has no headers, so it keeps its chip's sort.
 */
export function viewSort(view: "list" | "grid", sort: string, headerSort: string | null = null): string {
  return view === "list" && headerSort !== null ? trendingSort(headerSort) : chipSort(sort);
}
