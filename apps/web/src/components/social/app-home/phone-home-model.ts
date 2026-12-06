/*
 * The phone Home's pure mapping: the wallet pill, the ticker's buy, the ⚡ pill per row, Trending's
 * read and the filter button's name. The phone and desktop trees share the coin mapper
 * (`home-coin-view.ts`) and the choices (`use-home-controller.ts`); these pieces are phone-only.
 */
import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_DEFAULT_QUERY, type HomeQuery, type HomeSort } from "@blast/core/modules/social/contracts/home.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { cents, HIDDEN_AMOUNT, short, shortAddress } from "@blast/core/lib/format.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { PortfolioSummaryState, WalletCoin } from "#web/components/blast-ui/portfolio.ts";
import { PARTIAL_BALANCE_NOTE } from "#web/components/blast-ui/account-balance-model.ts";
import type { PayCoin } from "#web/components/blast-ui/kit/icons-coin.tsx";
import type { PhoneQuickBuy } from "#web/components/blast-ui/blocks/home/phone/coin.ts";
import type { PhoneWallet } from "#web/components/blast-ui/blocks/home/phone/PhoneHeader.tsx";
import type { PhoneQuickBuySheetProps } from "#web/components/blast-ui/blocks/home/phone/PhoneQuickBuySheet.tsx";
import type { PhoneTickerBuy } from "#web/components/blast-ui/blocks/home/phone/PhoneTicker.tsx";
import { TRENDING_SORT } from "#web/components/blast-ui/blocks/home/phone/home-filters.ts";

import { homeBuyRoute, homeCoinHref, tradeCoinOf, type HomeBuyRoute } from "../coin-home/home-model";
import type { TradeAction } from "../coins/swap-model";
import { LANE_WORD, quickBuyAction, type QuickBuy, type QuickPay, type TrendingWindow } from "./app-home-model";
import type { HomeBuy } from "./use-home-board";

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
  const size = Math.abs(usd);
  // `short` takes a magnitude, and both callers pass one, so the sign is carried here rather
  // than left to it: a negative total printed as a positive one is a wrong money figure.
  if (size >= 1_000_000) return `${usd < 0 ? "−" : ""}${short(size)}`;
  const whole = size >= 100;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(usd);
}

/**
 * The header's wallet pill for a signed-in reader: the total and today's move. Before the read lands
 * (or with an unpriced holding and no known part) the pill says "Wallet"; today's move shows only
 * once known. Hidden amounts stay hidden.
 */
export function phoneWallet(portfolio: PortfolioSummaryState, hidden: boolean): PhoneWallet {
  const summary = portfolio.status === "ready" ? portfolio.summary : null;
  if (hidden) return { value: HIDDEN_AMOUNT, today: null };
  const total = summary?.total_usd ?? summary?.known_value_usd ?? null;
  const today = summary?.today ?? null;
  return {
    value: total === null ? "Wallet" : dollars(total),
    // The same rule the dock uses: a figure standing in for a total nobody could add up says so.
    ...summary?.total_usd === null && summary?.unpriced_assets === true ? { partial: PARTIAL_BALANCE_NOTE } : {},
    // Today's move in cents, the same figure the dock shows. The total rounds above $100 to keep the
    // pill short, but the move is the figure a reader watches all day: rounded, the phone said
    // "+$121" for the same move the desktop called "+$120.50", and neither could be checked against
    // the other. Three characters at the worst width, and the move gives up its room first anyway.
    today: today === null || total === null ? null : Math.abs(today.usd) < 0.005
      ? { text: "$0", dir: "flat" }
      : { text: `${today.usd > 0 ? "+" : "−"}${cents(Math.abs(today.usd))}`, dir: today.usd > 0 ? "up" : "down" },
  };
}

/** The ticker's pill for the latest real buy: the buyer's short address (no names on the hint yet). */
export function tickerBuy(buy: HomeBuy | null): PhoneTickerBuy | null {
  if (!buy) return null;
  const { coin } = buy;
  return {
    id: buy.id,
    who: { name: buy.actor ? shortAddress(buy.actor, 4, 4) : "A trader", avatar: null },
    verb: "bought",
    amount: buy.amount,
    pay: buy.pay,
    big: buy.big,
    coin: { symbol: coin.symbol, name: coin.name, href: homeCoinHref(coin as unknown as HomeCoin) ?? coinPagePath(coin.coin_type), logo: coin.icon_url },
  };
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

/**
 * The presets the wallet cannot cover. Each is still shown, so the amounts stay in the same places,
 * but it is not pickable: tapping one only ever filled the field with an amount no bolt could spend.
 * With no balance read yet, nothing is switched off.
 */
function overPresets(presets: readonly string[], pay: QuickPay, held: string | undefined): readonly string[] {
  if (held === undefined) return [];
  return presets.filter((preset) => {
    const want = payAtoms(preset, pay);
    return want !== null && BigInt(held) < want;
  });
}

/**
 * The Quick buy sheet's figures for the typed amount: each coin's balance, whether the wallet holds
 * less (by atoms, exact), the line under the presets, and the receipt (what one buy costs at the
 * wallet's own SUI price, and how many buys the balance covers) once the amount is good and the
 * wallet known.
 */
export function quickBuySheetView(typed: string, pay: QuickPay, wallet: Readonly<{ sui: WalletCoin; usdc: WalletCoin }> | null, atoms: Readonly<Record<QuickPay, string>> | null, presets: readonly string[] = []):
Pick<PhoneQuickBuySheetProps, "balances" | "low" | "note" | "receipt" | "over"> {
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
    over: overPresets(presets, pay, held),
    low,
    note: !good ? { text: "Enter an amount.", low: false } : low ? { text: `Not enough ${coin}. Lower the amount or switch coin.`, low: true } : null,
    receipt: good && !low && mine ? {
      each: price === null ? null : `$${units(amount * price)}`,
      left: String(Math.floor(mine.units / amount)),
    } : null,
  };
}

/** What one row's ⚡ does and shows: the route, the trade it starts, and its pill (null: no ⚡). */
export type RowBuy = Readonly<{ route: HomeBuyRoute; action: TradeAction; pay: QuickPay; amount: string; pill: PhoneQuickBuy }>;

/**
 * A row's ⚡: none while trading is off or the coin has nothing to buy now, or when its quote coin is
 * neither SUI nor USDC. `enough` is false only when the wallet's balance is known and short.
 */
export function rowBuy(coin: AppHomeCoin, quick: QuickBuy, nowMs: number, trading: boolean, balances: Readonly<Record<QuickPay, string>> | null): RowBuy | null {
  const home = coin as unknown as HomeCoin;
  const route = trading ? homeBuyRoute(home, nowMs) : null;
  if (route === null) return null;
  const { action, spend } = quickBuyAction(coin, route, tradeCoinOf(home, route), quick);
  if (!spend) return null;
  const want = payAtoms(spend.amount, spend.pay);
  const held = balances?.[spend.pay];
  const enough = held === undefined || want === null || BigInt(held) >= want;
  return {
    route, action, pay: spend.pay, amount: spend.amount,
    pill: { amount: spend.amount, coin: PAY_COIN[spend.pay], enough, held: held === undefined ? null : heldText(held, spend.pay) },
  };
}

/** The Filters sheet's Sort by chips, as the Home read orders them; Gainers sorts the read by its move. */
export const TRENDING_ORDER: Readonly<Record<string, HomeSort>> = {
  trending: "relevant",
  gainers: "relevant",
  volume: "trending",
  marketCap: "market_cap",
  newest: "newest",
};

export function trendingSort(sort: string): string {
  return Object.hasOwn(TRENDING_ORDER, sort) ? sort : "trending";
}

/** Trending's Home read, the same on the phone, the desktop and the server's first paint. */
export function trendingQuery(window: TrendingWindow, sort: string, limit: number): HomeQuery {
  // Include live traded curves and presales that have not started trading.
  return { ...HOME_DEFAULT_QUERY, window, sort: TRENDING_ORDER[trendingSort(sort)]!, limit, presales: true };
}

/** Gainers: the read's coins by their move over the window, best first; the rest keep the read's order. */
export function trendingRows<T>(rows: readonly T[], sort: string, change: (row: T) => number | null): readonly T[] {
  if (sort !== "gainers") return rows;
  return rows.toSorted((a, b) => (change(b) ?? -Infinity) - (change(a) ?? -Infinity));
}

/** The filter button's name: "New filters, set"; Trending says its sort; Following its switch. */
export function filterLabel(tab: "launches" | "trending" | "following", on: boolean, lane: AppHomeColumn, sort: string): string {
  if (tab === "launches") return `${LANE_WORD[lane]} filters${on ? ", set" : ""}`;
  if (!on) return "Filters";
  if (tab === "following") return "Filters: verified teams only";
  return `Filters: sorted by ${TRENDING_SORT.options.find((option) => option.value === sort)?.label ?? ""}`;
}
