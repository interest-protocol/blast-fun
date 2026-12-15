/*
 * The phone Home's pure mapping: the wallet pill, the ticker's buy, the ⚡ pill per row, Trending's
 * read and the filter button's name. The phone and desktop trees share the coin mapper
 * (`home-coin-view.ts`) and the choices (`use-home-controller.ts`); these pieces are phone-only.
 */
import { buyerTone } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import type { TapeNames } from "../buy-alerts/tape-names";
import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_DEFAULT_QUERY, type HomeQuery, type HomeSort } from "@blast/core/modules/social/contracts/home.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { exactAtoms, exactText } from "@blast/core/lib/exact-amount.ts";
import { HIDDEN_AMOUNT, short, shortAddress, utc, venueName } from "@blast/core/lib/format.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { portfolioValue, type PortfolioSummaryState, type WalletCoin } from "#web/components/blast-ui/portfolio.ts";
import type { PayCoin } from "#web/components/blast-ui/kit/icons-coin.tsx";
import type { PhoneQuickBuy } from "#web/components/blast-ui/blocks/home/phone/coin.ts";
import type { PhoneWallet } from "#web/components/blast-ui/blocks/home/phone/PhoneHeader.tsx";
import type { PhoneQuickBuySheetProps } from "#web/components/blast-ui/blocks/home/phone/PhoneQuickBuySheet.tsx";
import { isQuickAmount, type QuickPreset } from "#web/components/blast-ui/blocks/home/quick-preset.ts";
import type { PhoneTickerBuy, PhoneTickerMover } from "#web/components/blast-ui/blocks/home/phone/PhoneTicker.tsx";
import { TRENDING_SORT } from "#web/components/blast-ui/blocks/home/phone/home-filters.ts";

import { homeBuyRoute, homeCoinHref, tradeCoinOf, type HomeBuyRoute } from "../coin-home/home-model";
import type { TradeAction } from "../coins/swap-model";
import { LANE_WORD, quickBuyAction, type QuickBuy, type QuickPay, type TrendingWindow } from "./app-home-model";
import { PRESETS, presetText } from "./wallet/wallet-model";
import { portfolioMove } from "./desktop/desktop-home-model";
import type { HomeCoinView } from "./home-coin-view";
import type { HomeTickerTrade } from "./use-home-board";

/**
 * Whole dollars from $100 ("$14,251"), cents under it ("$3.42"), and `short` from a million
 * ("$1.2M", "$1.25B").
 *
 * The header pill holds this figure beside the notifications bell on a 320px screen, and written
 * out in full a nine-figure wallet — "$1,284,000,000.75" — is wider than the phone. The pill gives
 * way before the bell does, so the figure would truncate; compact notation means a real wallet
 * never gets near that, and reads at a glance besides.
 *
 * A million, rather than `short`'s own thousand, because the board writes the pill as "$14,251" and
 * those are the sizes people hold. The exact figure stays in the pill's name and the wallet sheet.
 */
function dollars(usd: number): string {
  if (usd > 0 && usd < 0.005) return "<$0.01";
  const size = Math.abs(usd);
  // `short` takes a magnitude, and both callers pass one, so the sign is carried here rather
  // than left to it: a negative total printed as a positive one is a wrong money figure.
  if (size >= 1_000_000) return `${usd < 0 ? "−" : ""}${short(size)}`;
  const whole = size >= 100;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(usd);
}

/**
 * The header's wallet pill for a signed-in reader: the total and today's move. Before the read lands
 * (or with an unpriced holding and no known part) the value is null and the pill says "Wallet"; today's move shows only
 * once known. Hidden amounts stay hidden.
 */
export function phoneWallet(portfolio: PortfolioSummaryState, hidden: boolean): PhoneWallet {
  const summary = portfolio.status === "ready" ? portfolio.summary : null;
  if (hidden) return { value: HIDDEN_AMOUNT, today: null };
  const total = summary ? portfolioValue(summary) : null;
  const move = portfolioMove(summary?.today?.pct ?? null);
  const sign = move?.dir === "up" ? "+" : move?.dir === "down" ? "−" : "";
  return {
    value: total === null ? null : dollars(total),
    ...(total !== null && summary?.unpriced_assets ? { hasUnpricedAssets: true } : {}),
    today: total === null || move === null ? null : { text: `${sign}${move.amount}`, dir: move.dir },
  };
}

/** The trade's fee as the ticker says it; none when the fill's fee is not known (a DEX trade), so the line is left out. */
function tickerFee(trade: HomeTickerTrade): string | undefined {
  const { coin, fees } = trade;
  if (!fees) return undefined;
  const quote = exactAtoms(fees.quote, fees.quoteDecimals);
  const meme = exactAtoms(fees.meme, coin.decimals);
  if (!quote || !meme) return undefined;
  const charged = [quote.n > 0n && `${exactText(quote)} ${fees.quoteSymbol}`, meme.n > 0n && `${exactText(meme)} ${coin.symbol}`].filter(Boolean);
  return `Trade fee ${charged.join(" + ") || "0"}`;
}

/**
 * The ticker shows the latest real trade and uses the reported wallet and venue when present. A wallet
 * `names` can name is a public Blast account: their callsign and face stand in for the short address.
 *
 * Named or not, the trader gets a ball, tinted from whatever identifies them, because a name can
 * arrive while their fill is still on the tape (`tape-names.ts`) and a ball appearing from nothing
 * at that moment would shove the pill sideways. The text still changes width — a callsign is not an
 * address — so the ticker crossfades it rather than snapping.
 */
export function tickerTrade(trade: HomeTickerTrade | null, names: TapeNames): PhoneTickerBuy | null {
  if (!trade) return null;
  const { actor, amount, atMs, big, coin, expiresAt, id, pay, side, venue } = trade;
  const fee = tickerFee(trade);
  const sellReturn = side === "sell" && venue === "blast_curve" && trade.position ? names.returns?.get(trade.position) : undefined;
  // This fill's own answer first: it was read for this trade at this trade's time, so it is the exact
  // one. Then the people the viewer follows, which names them on their very first fill, before any
  // read lands, and covers a fill the indexer holds no row for.
  const person = (trade.position ? names.trades.get(trade.position) : undefined) ?? (actor ? names.people.get(actor) : undefined);
  return {
    id,
    expiresAt,
    atMs,
    // Their callsign, face and tint, or the short wallet address for anybody no account names.
    who: person
      ? { name: person.callsign, avatar: person.avatar, tone: person.tone }
      : { name: actor ? shortAddress(actor, 4, 4) : "A trader", avatar: null, tone: buyerTone(actor ?? "a trader") },
    verb: side === "sell" ? "sold" : "bought",
    amount,
    pay,
    big,
    details: venue ? `${venueName(venue)} · ${utc(atMs)}` : utc(atMs),
    ...(fee && { fee }),
    ...(sellReturn && { sellReturn }),
    coin: { symbol: coin.symbol, name: coin.name, href: homeCoinHref(coin as unknown as HomeCoin) ?? coinPagePath(coin.coin_type), logo: coin.icon_url, toneKey: coin.coin_type },
  };
}

/** Coins the quiet ticker names at once: enough to read the market, few enough to read at a glance. */
export const TICKER_MOVERS = 6;
/**
 * How long the board read behind those movers counts as the market. Off Launches nothing refreshes
 * it, so past this the slot goes quiet instead of showing a move that ages in silence.
 */
export const TICKER_MOVERS_FRESH_MS = 60_000;

/**
 * What the ticker shows while no trade has landed: the board's coins ranked by the move the rows
 * already show, biggest rise first, then the smallest fall, then coins that have not moved in the
 * window (in the board's own order). The slot carries the market instead of reporting that nothing
 * happened, and the label names the window, so a figure never claims to be "now".
 *
 * Each coin once: the same coin can sit in two lanes while a lane stream and the read disagree.
 */
export function tickerMovers(views: readonly HomeCoinView[], limit = TICKER_MOVERS): readonly PhoneTickerMover[] {
  const seen = new Set<string>();
  const once = views.filter((view) => !seen.has(view.key) && seen.add(view.key));
  const moved = once.filter((view) => view.change !== null).sort((a, b) => b.change!.bps - a.change!.bps);
  const still = once.filter((view) => view.change === null);
  return [...moved, ...still].slice(0, limit).map((view) => ({
    key: view.key,
    symbol: view.symbol,
    href: view.href,
    logo: view.logo,
    change: view.change && { text: view.change.text, dir: view.change.dir },
  }));
}

const PAY_COIN: Readonly<Record<QuickPay, PayCoin>> = { sui: "SUI", usdc: "USDC" };
const PAY_DECIMALS: Readonly<Record<QuickPay, number>> = { sui: 9, usdc: 6 };

/** `amount` (a decimal string) in atoms of `pay`; null when it does not parse. */
export function payAtoms(amount: string, pay: QuickPay): bigint | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!match) return null;
  const decimals = PAY_DECIMALS[pay];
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
  const value = Number(BigInt(atoms)) / 10 ** PAY_DECIMALS[pay];
  return value > 0 && value < 0.01 ? "under 0.01" : units(value);
}

/** A decimal cut (never rounded up) to six places, without trailing zeros: `1.2345678` reads `1.234567`. */
const sixPlaces = (text: string) => text.replace(/(\.\d{6})\d+$/, "$1").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");

/**
 * The Quick buy presets (the phone sheet and the desktop popover): 25, 50, 75% and Max of the pay coin held (Jose, 2026-11-28: trade
 * presets are shares of the balance), each with the amount it writes into the field. Blast pays the
 * fee, so the last one is the whole balance and reads Max. When Blast cannot pay the fee and the pay coin is SUI,
 * the wallet needs gas on top, so Max cannot be sent: the trade is refused with its reason (`walletFeeOffer`), as 100% was. The shares read as the wallet's own presets do (`presetText`: 3 places
 * for SUI, 2 for USDC, cut down, so a share never spends more than its percent; a share too small for
 * those places keeps up to six), and Max is the balance cut to the six places a bolt keeps. With no balance read yet, or nothing held, a preset has no amount and is not pickable; nor is a share that comes to
 * the same amount as the one before it (a wallet of a cent), so one tap never lights two chips.
 */
export function quickPercentPresets(pay: QuickPay, held: string | undefined): readonly QuickPreset[] {
  const max = held === undefined ? 0n : BigInt(held);
  const amounts = PRESETS.map((share) => {
    const text = max > 0n ? sixPlaces(presetText({ key: pay, decimals: PAY_DECIMALS[pay] }, max, share)) : null;
    return text !== null && isQuickAmount(text) ? text : null;
  });
  return PRESETS.map((share, at) => {
    const amount = amounts[at] ?? null;
    const before = at > 0 ? amounts[at - 1] : null;
    return { label: share === 100 ? "Max" : `${share}%`, amount: amount !== null && before !== null && Number(before) === Number(amount) ? null : amount };
  });
}

/**
 * The Quick buy sheet's figures for the typed amount: each coin's balance, whether the wallet holds
 * less (by atoms, exact), the line under the presets, and the receipt (what one buy costs at the
 * wallet's own SUI price, and how many buys the balance covers) once the amount is good and the
 * wallet known.
 */
export function quickBuySheetView(typed: string, pay: QuickPay, wallet: Readonly<{ sui: WalletCoin; usdc: WalletCoin }> | null, atoms: Readonly<Record<QuickPay, string>> | null):
Pick<PhoneQuickBuySheetProps, "balances" | "low" | "note" | "receipt" | "presets"> {
  const amount = Number(typed);
  const want = payAtoms(typed, pay);
  const held = atoms?.[pay];
  const low = held !== undefined && want !== null && BigInt(held) < want;
  const good = typed.trim() !== "" && Number.isFinite(amount) && amount > 0;
  const coin = PAY_COIN[pay];
  const mine = wallet?.[pay] ?? null;
  const price = pay === "usdc" ? 1 : mine && mine.usd !== null && mine.units > 0 ? mine.usd / mine.units : null;
  return {
    balances: { SUI: wallet ? units(wallet.sui.units) : null, USDC: wallet ? units(wallet.usdc.units) : null },
    presets: quickPercentPresets(pay, held),
    low,
    note: !good ? { text: "Enter an amount.", low: false } : low ? { text: `Not enough ${coin}. Lower the amount or switch coin.`, low: true } : null,
    receipt: good && !low && mine ? {
      each: price === null ? null : `$${units(amount * price)}`,
      left: String(Math.floor(mine.units / amount)),
    } : null,
  };
}

/** A press on this route signs a trade (a presale join only opens its sheet), so it waits for the signing wallet. */
export function buySigns(route: HomeBuyRoute): boolean {
  return route !== "join";
}

/** What one row's ⚡ does and shows: the route, the trade it starts, and its pill (null: no ⚡). */
export type RowBuy = Readonly<{ route: HomeBuyRoute; curveQuoteType?: string; action: TradeAction; pay: QuickPay; amount: string; pill: PhoneQuickBuy }>;

/**
 * The Launches rows' and cards' Sell needs the held coins: the full holdings read, as desktop Home
 * loads it. It runs only while a trader has the Launches tab showing.
 */
export function launchHoldings(trading: boolean, home: Readonly<{ tab: string }>): boolean {
  return trading && home.tab === "launches";
}

/** A Launches row or card offers Sell when its coin trades on the curve or a pool. */
export function rowSell(buy: RowBuy | null): boolean {
  return buy?.route === "curve" || buy?.route === "swap";
}

/**
 * A row's ⚡: none while trading is off or the coin has nothing to buy now. `enough` is false only when the wallet's balance is known and short.
 */
export function rowBuy(coin: AppHomeCoin, quick: QuickBuy, nowMs: number, trading: boolean, balances: Readonly<Record<QuickPay, string>> | null): RowBuy | null {
  const home = coin as unknown as HomeCoin;
  const route = trading ? homeBuyRoute(home, nowMs) : null;
  if (route === null) return null;
  const { action, spend } = quickBuyAction(route, tradeCoinOf(home, route), quick);
  const want = payAtoms(spend.amount, spend.pay);
  const held = balances?.[spend.pay];
  const enough = held === undefined || want === null || BigInt(held) >= want;
  return {
    route, action, pay: spend.pay, amount: spend.amount,
    ...(route === "curve" && home.quote?.type ? { curveQuoteType: home.quote.type } : {}),
    pill: { amount: spend.amount, coin: PAY_COIN[spend.pay], enough, held: held === undefined ? null : heldText(held, spend.pay), signs: buySigns(route) },
  };
}

/**
 * The Filters sheet's Sort by chips, as the Home read orders them; Gainers sorts the read by its move.
 * Trending is the window's dollars ("trending means volume"): the one figure every coin has, Blast or
 * outside, so the Volume column explains each row's place. A saved "volume" choice reads as Trending.
 */
export const TRENDING_ORDER: Readonly<Record<string, HomeSort>> = {
  trending: "trending",
  gainers: "trending",
  marketCap: "market_cap",
  newest: "newest",
  // The List's header-only sorts: Trending's read, ranked in the browser.
  holders: "trending",
  tx: "trending",
  net: "trending",
  top10: "trending",
  dev: "trending",
};

export function trendingSort(sort: string): string {
  return Object.hasOwn(TRENDING_ORDER, sort) ? sort : "trending";
}

/** Trending's Home read, the same on the phone, the desktop and the server's first paint. */
export function trendingQuery(window: TrendingWindow, sort: string, limit: number): HomeQuery {
  // Include live traded curves and presales that have not started trading.
  return { ...HOME_DEFAULT_QUERY, window, sort: TRENDING_ORDER[trendingSort(sort)]!, limit, presales: true };
}

/**
 * The sort Trending applies: a browser-ranked sort (Gainers, a List header's) whose figure no row has
 * falls back to Trending, the order its read already has, so an empty column never shows as the
 * order. The chosen sort stays stored and applies again once a row has its figure.
 */
export function shownTrendingSort<T>(rows: readonly T[], sort: string, figure: (row: T, sort: string) => number | null): string {
  if (sort === "trending" || TRENDING_ORDER[sort] !== "trending" || rows.length === 0) return sort;
  return rows.some((row) => figure(row, sort) !== null) ? sort : "trending";
}

/**
 * A sort that rides Trending's read but is not Trending (Gainers, a List header's): the read's coins by
 * that figure, highest first, rows with no figure last; ties keep the read's order. Each row's figure
 * is worked out once. Every other sort keeps the read's order.
 */
export function trendingRows<T>(rows: readonly T[], sort: string, figure: (row: T, sort: string) => number | null): readonly T[] {
  if (sort === "trending" || TRENDING_ORDER[sort] !== "trending") return rows;
  return rows
    .map((row) => ({ row, value: figure(row, sort) ?? -Infinity }))
    .toSorted((a, b) => b.value - a.value)
    .map(({ row }) => row);
}

/** The phone's sort: a Filters chip. A List header's sort (Net, Holders...) has no chip there and reads as Trending. */
export function chipSort(sort: string): string {
  const shown = trendingSort(sort);
  return TRENDING_SORT.options.some((option) => option.value === shown) ? shown : "trending";
}

/**
 * The sort a Trending view ranks by: the List takes a header's own sort when one is set, else the
 * chip; Grid has no headers, so it keeps its chip's sort.
 */
export function viewSort(view: "list" | "grid", sort: string, headerSort: string | null = null): string {
  return view === "list" && headerSort !== null ? trendingSort(headerSort) : chipSort(sort);
}

/** The filter button's name: "New filters, set"; Trending says its sort. */
export function filterLabel(tab: "launches" | "trending", on: boolean, lane: AppHomeColumn, sort: string): string {
  if (tab === "launches") return `${LANE_WORD[lane]} filters${on ? ", set" : ""}`;
  if (!on) return "Filters";
  const chip = chipSort(sort);
  return `Filters: sorted by ${TRENDING_SORT.options.find((option) => option.value === chip)?.label ?? "Trending"}`;
}
