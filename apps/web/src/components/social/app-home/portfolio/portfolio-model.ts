/*
 * Home's portfolio as decisions: the shell's portfolio read moved by live prices, the coins the
 * price stream follows, and what a sell from the sheet takes and says. The hook (`use-portfolio.tsx`)
 * wires these to the read, the stream and the trade paths.
 */
import { addExact, exactAtoms, exactDecimal, exactNumber, exactText, fixedExact, multiplyExact, ZERO_EXACT } from "@blast/core/lib/exact-amount.ts";
import { cents, HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { PortfolioCoin, SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import type { SocialTradeCoin } from "@blast/core/modules/social/contracts/trades.ts";
import type { DeltaDir } from "#web/components/blast-ui/kit/Delta.tsx";
import { quickPayCoin } from "#web/components/blast-ui/coin-brand.ts";
import type { PortfolioSellPct } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import { amountWithReceived, RECEIVED } from "#web/components/blast-ui/blocks/coin/holder-line.ts";
import type { PortfolioWalletBalance } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioWallet.tsx";
import { portfolioValue, type PortfolioSummary, type PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";

import { homeBuyRoute } from "../../coin-home/home-model.ts";
import { spendableAtoms } from "../../coins/pay-route.ts";
import { currentWalletSync, valuationHoldingsReady } from "../../portfolio/portfolio-model.ts";
import { shellPortfolioSummary } from "../../use-shell-portfolio.ts";
import type { Board } from "../app-home-live.ts";
import { quickBuyAction, type QuickBuy, type QuickPay } from "../app-home-model.ts";
import { boughtValue, neverBought, notableReceived } from "#web/lib/bought-part.ts";
import { cashIdentity, coinGain, coinUnits, holdingIdentity, knownCost } from "../desktop/desktop-home-model.ts";
import { buySigns, quickPayFacts, type RowBuy } from "../phone-home-model.ts";
import { DUST_USD } from "./sell-all-model.ts";

/** Live USD prices by normalized coin type. Null clears a value, absence keeps the snapshot. */
export type LivePrices = ReadonlyMap<string, number | null>;

/** `atoms` / 10^`decimals` as a number: a display estimate, never an amount to sign. */
export function atomsNumber(atoms: string, decimals: number): number {
  const value = BigInt(atoms);
  const scale = 10n ** BigInt(decimals);
  return Number(value / scale) + Number(value % scale) / Number(scale);
}

/** Match walletHoldingValue on the server. Test SUI and empty holdings have a fixed value of zero. */
function needsQuote(coin: PortfolioCoin): boolean {
  return coin.balance !== "0" && !TEST_SUI_COIN_TYPES.includes(coin.coin_type);
}

/** What a price subscription needs of a read: an account's portfolio, or one wallet's coins. */
export type HeldCoins = Pick<SocialPortfolio, "coins">;

/**
 * The coins the stream prices for the portfolio: SUI (the wallet's own balance) and the held
 * coins, biggest first, within the tab's price budget. Sorted, so it changes only with the set.
 */
export function portfolioPriceCoins(portfolio: HeldCoins | null, key: (type: string) => string | null, dockQuote = false): readonly string[] {
  if (!portfolio?.coins && !dockQuote) return [];
  const biggest = (portfolio?.coins ?? []).filter(needsQuote).toSorted((a, b) => Number(b.value_usd ?? -1) - Number(a.value_usd ?? -1));
  const types = [SUI_COIN_TYPE, ...biggest.map((coin) => coin.coin_type)].flatMap((type) => {
    const normal = key(type);
    return normal ? [normal] : [];
  });
  return [...new Set(types)].slice(0, MARKET_STREAM_BUDGET.maxPriceCoinsPerClient).sort();
}

/** What a held coin is worth at a live price; null without decimals or a price. */
function liveValue(coin: PortfolioCoin, price: number | null | undefined): number | null {
  if (!needsQuote(coin) || price == null || typeof coin.decimals !== "number") return null;
  return atomsNumber(coin.balance, coin.decimals) * price;
}

/**
 * A held coin at its live price: value, and (when the cost is known in full) the gain of the bought part against it.
 * Without a live price the coin keeps the read's figures.
 */
export function liveCoin(coin: PortfolioCoin, price: number | null | undefined): PortfolioCoin {
  if (!needsQuote(coin)) return coin;
  if (price === null) return { ...coin, value_usd: null, value_usd_exact: null, pnl_usd: null, pnl_multiple: null };
  const held = exactAtoms(coin.balance, coin.decimals);
  const quoted = price === undefined ? null : exactNumber(price);
  if (!held || !quoted) return coin;
  // Exact, with the digits the price prints as: three coins at $0.10 are $0.30, never a hair more.
  const value = multiplyExact(held, quoted);
  // The snapshot's price can have more digits than a double keeps, which is no move.
  const snapshot = coin.value_usd_exact == null ? null : Number(coin.value_usd_exact);
  if (snapshot !== null && Math.abs(Number(exactText(value)) - snapshot) <= 4 * Number.EPSILON * snapshot) return coin;
  const cost = knownCost(coin);
  return {
    ...coin,
    value_usd: fixedExact(value, 2),
    value_usd_exact: exactText(value),
    // Keep the API cent field for legacy consumers. The gain display uses both exact figures when available.
    pnl_usd: cost === null ? null : (Number(exactText(boughtValue(coin, value))) - cost).toFixed(2),
    pnl_multiple: null,
  };
}

/**
 * The balances are read but not their prices: the wallet's SUI has none, or nothing it holds does. What is left to
 * count (presale money, some USDC) would pass for the whole wallet, so its total waits for the full read.
 */
export function walletUnpriced(portfolio: SocialPortfolio | null): boolean {
  if (!valuationHoldingsReady(portfolio)) return false;
  const { balances, coins, coin_summary: compact } = portfolio;
  if (balances.sui.atoms !== "0") return balances.sui.usd === null;
  if (balances.usdc.atoms !== "0") return false;
  if (compact) return compact.value_usd === null && !compact.has_priced_holdings;
  const held = coins.filter(needsQuote);
  return held.length > 0 && held.every((coin) => coin.value_usd === null);
}

/** The full read failed and the prices never came: no total, rather than one that leaves the wallet out. */
export function withoutSubtotal(state: PortfolioSummaryState): PortfolioSummaryState {
  if (state.status !== "ready") return state;
  return { status: "ready", summary: { ...state.summary, total_usd: null, known_value_usd: undefined, known_breakdown: undefined, today: null } };
}

/** The figures of a read that could not be repeated: they stay, and say that they are old. */
export function outdatedFigures(state: PortfolioSummaryState): PortfolioSummaryState {
  return state.status === "ready" && portfolioValue(state.summary) !== null ? { status: "ready", summary: { ...state.summary, outdated: true } } : state;
}

type HoldingsRead = Readonly<{ portfolio: SocialPortfolio | null; updatedAt: number; summaryUpdatedAt: number | undefined }>;

/** A full wallet read can price its own rows when it is as new as the short read, or newer. */
function liveValuation(snapshot: SocialPortfolio, read: HoldingsRead | undefined): SocialPortfolio | null {
  if (read?.summaryUpdatedAt === undefined || read.updatedAt < read.summaryUpdatedAt) return null;
  const { portfolio: holdings } = read;
  if (!snapshot.coin_summary || !snapshot.wallet_sync?.checkpoint || !holdings?.wallet_sync?.checkpoint || !currentWalletSync(snapshot, holdings) || holdings.coin_summary
    || snapshot.prices_as_of_ms === null || holdings.prices_as_of_ms === null || !valuationHoldingsReady(holdings)) return null;
  return holdings;
}

/**
 * Reprice a wallet using the values and coin rows from one read. The 24-hour figure is the
 * compact snapshot's, moved by the same dollars as the total.
 */
export function liveSummary(state: PortfolioSummaryState, portfolio: SocialPortfolio | null, prices: LivePrices, key: (type: string) => string | null, holdings?: HoldingsRead): PortfolioSummaryState {
  if (state.status !== "ready" || !portfolio) return state;
  const full = liveValuation(portfolio, holdings);
  const source = full ?? portfolio;
  const sui = prices.get(key(SUI_COIN_TYPE) ?? SUI_COIN_TYPE);
  const { wallet } = state.summary;
  const missingSui = sui === null && Number(source.balances?.sui.atoms ?? wallet?.sui.units) > 0;
  const missingCoin = source.coins?.some(coin => needsQuote(coin) && coin.value_usd != null && prices.get(key(coin.coin_type) ?? "") === null);
  if (missingSui || missingCoin) {
    return { status: "ready", summary: remainingSummary(source, prices, key, sui, wallet) };
  }
  const suiPrice = sui ?? undefined;
  const marked = priceMissing(source, prices, key, suiPrice);
  const summary = full || marked !== source ? shellPortfolioSummary(marked, new Map()) : state.summary;
  const moved = movedSinceRead(marked, prices, key, suiPrice);
  const today = portfolio.coin_summary?.move_24h ?? null;
  const total = portfolioValue(summary);
  const base = today === null || total === null ? null : total - today.usd;
  const move = today === null || moved === 0 || base === null || base <= 0
    ? today : { usd: today.usd + moved, pct: (today.usd + moved) / base * 100 };
  return {
    status: "ready",
    summary: {
      ...summary,
      total_usd: summary.total_usd === null ? null : summary.total_usd + moved,
      ...(summary.known_value_usd === undefined ? {} : { known_value_usd: summary.known_value_usd + moved }),
      ...(summary.breakdown?.coins == null ? {} : { breakdown: { ...summary.breakdown, coins: summary.breakdown.coins + moved } }),
      ...(summary.known_breakdown ? { known_breakdown: { ...summary.known_breakdown, coins: summary.known_breakdown.coins + moved } } : {}),
      today: move,
      ...(summary.wallet && suiPrice !== undefined ? { wallet: { ...summary.wallet, sui: { units: summary.wallet.sui.units, usd: summary.wallet.sui.units * suiPrice } } } : {}),
    },
  };
}

/** A withdrawn quote invalidates the combined move. Rebuild only the priced
 * subtotal when the matching wallet read has individual holdings. */
function remainingSummary(source: SocialPortfolio, prices: LivePrices, key: (type: string) => string | null,
  sui: number | null | undefined, wallet: PortfolioSummary["wallet"]): PortfolioSummary {
  if (!valuationHoldingsReady(source) || (source.coin_summary && source.coins.length > 0)) {
    return {
      total_usd: null, today: null, unpriced_assets: true,
      wallet: sui === null && wallet ? { ...wallet, sui: { ...wallet.sui, usd: null } } : wallet,
    };
  }
  const balances = sui === undefined || source.balances.sui.atoms === "0" ? source.balances
    : { ...source.balances, sui: { ...source.balances.sui, usd: null, usd_subcent: undefined } };
  const coins = source.coins.map(coin => liveCoin(coin, prices.get(key(coin.coin_type) ?? "")));
  const marked = priceMissing({ ...source, balances, coins }, prices, key, sui ?? undefined);
  return { ...shellPortfolioSummary(marked, new Map()), today: null };
}

/** A first quote can complete a full valuation. A compact read has no rows to reconcile. */
function priceMissing(source: SocialPortfolio, prices: LivePrices, key: (type: string) => string | null, suiPrice?: number) {
  if (source.coin_summary || !valuationHoldingsReady(source)) return source;
  const sui = source.balances.sui;
  const value = sui.usd === null && suiPrice !== undefined ? atomsNumber(sui.atoms, 9) * suiPrice : null;
  const balances = value === null ? source.balances : { ...source.balances, sui: {
    ...sui, usd: value.toFixed(2), usd_subcent: value > 0 && value < 0.005 ? value : undefined,
  } };
  if (value === null && !source.coins.some(coin => coin.value_usd === null && prices.has(key(coin.coin_type) ?? ""))) return source;
  const coins = source.coins.map(coin => coin.value_usd === null ? liveCoin(coin, prices.get(key(coin.coin_type) ?? "")) : coin);
  return { ...source, balances, coins };
}

/** What the priced coins and the wallet's SUI gained or lost since the read, in dollars. */
function movedSinceRead(portfolio: SocialPortfolio, prices: LivePrices, key: (type: string) => string | null, suiPrice: number | undefined): number {
  let moved = 0;
  for (const coin of portfolio.coins ?? []) {
    const type = key(coin.coin_type);
    const value = liveValue(coin, type ? prices.get(type) : undefined);
    if (value !== null && coin.value_usd !== null) moved += value - (Number(coin.value_usd) || Number(coin.value_usd_exact ?? 0));
  }
  const sui = portfolio.balances?.sui;
  if (sui && sui.usd !== null && suiPrice !== undefined) moved += atomsNumber(sui.atoms, 9) * suiPrice - (sui.usd_subcent ?? Number(sui.usd));
  return moved;
}

/** Which way a figure went since the last frame: the flash's colour. */
export function moveOf(before: number | null, now: number | null): "up" | "down" | null {
  if (before === null || now === null || Math.abs(now - before) < 0.005) return null;
  return now > before ? "up" : "down";
}

/** The share of a balance a preset sells, in atoms: 100 % is the whole balance, exactly. SUI keeps the network fee. */
export function sellAtoms(balance: string, pct: PortfolioSellPct, coinType: string): bigint {
  const atoms = spendableAtoms({ coinType, atoms: BigInt(balance) });
  return pct === 100 ? atoms : atoms * BigInt(pct) / 100n;
}

/**
 * The moment the wallet stood as its last finished read lists it. That read counts while the next one runs, as for Sell
 * itself. Undefined before the first one, once a read failed and once one came back
 * without the coins: then nobody can say that a coin is not held.
 */
export function walletReadAt(finished: SocialPortfolio | null, latest: SocialPortfolio | undefined, failed: boolean): number | undefined {
  return finished?.coins && latest?.coins && !failed ? finished.wallet_sync?.as_of_ms ?? 0 : undefined;
}

/** Sales this visit made from one balance read (`from`): until the read moves off it, `atoms` of it are gone. */
export type Spent = Readonly<{ from: string; atoms: bigint }>;

export const saleKey = (owner: string, coin: string) => JSON.stringify([owner, coin]);

/** The balance left to sell: the read's, less the sales it does not show yet. */
export function unsold(balance: string, spent: Spent | undefined): string {
  if (!spent || spent.from !== balance) return balance;
  const left = BigInt(balance) - spent.atoms;
  return (left > 0n ? left : 0n).toString();
}

/** Adds a sale cut from `from` to what was spent; a newer read starts over. */
export function spend(spent: Spent | undefined, from: string, atoms: bigint): Spent {
  return spent?.from === from ? { from, atoms: spent.atoms + atoms } : { from, atoms };
}

/** A quick sale uses the coin's live curve or a swap and pays out in the selected currency; `none` says why it has neither. */
export type SellPlan =
  | Readonly<{ route: "curve"; launchId: string }>
  | Readonly<{ route: "swap" }>
  | Readonly<{ route: "none"; why: string }>;

/** Prefer the live board. Trending and Theses can also list coins outside it. */
export function boardCoin(board: Board | null | undefined, coinType: string, key: (type: string) => string | null, source?: AppHomeCoin): AppHomeCoin | null {
  if (!board && !source) return null;
  const wanted = key(coinType);
  if (wanted === null) return null;
  if (board) {
    for (const column of Object.values(board)) {
      const found = column.find((coin) => key(coin.coin_type) === wanted);
      if (found) return found;
    }
  }
  return source && key(source.coin_type) === wanted ? source : null;
}

/** Why a coin has nowhere to trade now. */
function noMarket({ symbol, lifecycle, presale_id, curve }: AppHomeCoin | HomeCoin): string {
  if (lifecycle === "cancelled") return `The ${symbol} presale was cancelled.`;
  if (lifecycle === "migrated" || curve?.lifecycle === "migration_ready") return `${symbol} is moving to its pool. Try again soon.`;
  if (presale_id !== null) return `${symbol} is still a presale, with no pool yet.`;
  return `${symbol} is not trading yet.`;
}

/** A coin's sell plan from its board row or its page's read: its live curve, its swap, else why there is neither. */
export function boardPlan(row: AppHomeCoin | HomeCoin, nowMs: number): SellPlan {
  const route = homeBuyRoute(row as unknown as HomeCoin, nowMs);
  if (route === "swap") return { route: "swap" };
  if (route === "curve" && row.launch_id !== null) return { route: "curve", launchId: row.launch_id };
  return { route: "none", why: noMarket(row) };
}

/** The plans read so far with this one. A coin with no market is not kept: the next press asks again, and it may have one by then. */
export function keptPlans(plans: ReadonlyMap<string, SellPlan>, coinType: string, plan: SellPlan): ReadonlyMap<string, SellPlan> {
  const next = new Map(plans);
  if (plan.route === "none") next.delete(coinType);
  else next.set(coinType, plan);
  return next;
}

/** A held coin as the trade paths name it; null without its decimals. */
export function heldTradeCoin(coin: PortfolioCoin, plan?: SellPlan): SocialTradeCoin | null {
  if (typeof coin.decimals !== "number") return null;
  const base = { coin_type: coin.coin_type, symbol: coin.symbol, name: coin.name ?? coin.symbol, decimals: coin.decimals, icon_url: coin.icon_url ?? null, usd_price: null, presale_id: coin.presale_id ?? null };
  return plan?.route === "curve" ? { ...base, launch_id: plan.launchId } : base;
}

/** The holding uses the same amount, currency and balance as every other Home quick buy. */
export function heldBuy(coin: PortfolioCoin, plan: SellPlan, quick: QuickBuy, balances: Readonly<Record<QuickPay, string>> | null): RowBuy | null {
  const tradeCoin = heldTradeCoin(coin, plan);
  if (!tradeCoin || plan.route === "none") return null;
  const { action, spend: { pay, amount } } = quickBuyAction(plan.route, tradeCoin, quick);
  return { route: plan.route, action, pay, amount, pill: { amount, coin: quickPayCoin(pay).symbol, ...quickPayFacts(plan.route, { amount, pay }, balances?.[pay]), signs: buySigns(plan.route) } };
}

/** Each figure's last flashed value and its flash: the update count and which way it went. */
export type Ticks = Readonly<{ values: Readonly<Record<string, number>>; marks: Readonly<Record<string, Readonly<{ tick: number; fx: DeltaDir }>>> }>;
export const NO_TICKS: Ticks = Object.freeze({ values: Object.freeze({}), marks: Object.freeze({}) });

/**
 * The flashes after a new set of figures: a figure that moved (by a cent or more) counts one more
 * update, in its direction. A figure seen for the first time does not flash. Unchanged: the same object.
 */
export function nextTicks(seen: Ticks, figures: Readonly<Record<string, number | null>>): Ticks {
  let values: Record<string, number> | null = null;
  let marks: Record<string, Readonly<{ tick: number; fx: DeltaDir }>> | null = null;
  for (const [key, now] of Object.entries(figures)) {
    if (now === null) continue;
    const before = seen.values[key];
    if (before === undefined) {
      values ??= { ...seen.values };
      values[key] = now;
      continue;
    }
    const dir = moveOf(before, now);
    if (!dir) continue;
    values ??= { ...seen.values };
    marks ??= { ...seen.marks };
    values[key] = now;
    marks[key] = { tick: (seen.marks[key]?.tick ?? 0) + 1, fx: dir };
  }
  return values ? { values, marks: marks ?? seen.marks } : seen;
}

/** Presale funds count toward the headline, but are not coins available in the wallet. */
export function presaleFundsNote(state: PortfolioSummaryState, hidden: boolean): string | undefined {
  if (state.status !== "ready") return undefined;
  const { breakdown } = state.summary;
  const committed = breakdown?.committed ?? 0;
  const claimable = breakdown?.claimable ?? 0;
  if (committed <= 0 && claimable <= 0) return undefined;
  if (hidden) return state.summary.total_usd === null ? `Presales · ${HIDDEN_AMOUNT}` : "Total includes presale funds not listed as coins.";
  const parts = [
    ...(committed > 0 ? [`${cents(committed)} committed`] : []),
    ...(claimable > 0 ? [`${cents(claimable)} claimable`] : []),
  ];
  if (state.summary.total_usd === null) return `Presales · ${parts.join(" · ")}`;
  return `Includes ${parts.join(" and ")} in presales, not listed below.`;
}

/** A holding's dollars, from its exact figure when it has one: the cents alone call $0.004 nothing and $0.096 ten cents. */
export function heldUsd(coin: PortfolioCoin): number | null {
  return coin.value_usd === null ? null : Number(coin.value_usd_exact ?? coin.value_usd);
}

/** A coin only in the way: worth something, but less than the ten cents Sell all clears it at. An unknown worth is never small. */
export function smallHolding(coin: PortfolioCoin): boolean {
  const usd = heldUsd(coin);
  return usd !== null && usd < DUST_USD;
}

/** Whether a listed coin still counts at the price its read came with: no live price has taken over, or cleared it. */
export function atReadPrice(coin: PortfolioCoin, price: number | null | undefined): boolean {
  return price === undefined && needsQuote(coin) && heldUsd(coin) !== null && !smallHolding(coin);
}

/** What the small coins add up to, for the one line that stands for them: from their exact figures, since each is a cent or two. */
export function smallTotal(coins: readonly PortfolioCoin[] | null, hidden: boolean): string | undefined {
  const small = coins?.filter(smallHolding) ?? [];
  if (small.length === 0) return undefined;
  if (hidden) return HIDDEN_AMOUNT;
  const total = small.reduce((sum, coin) => addExact(sum, exactDecimal(coin.value_usd_exact ?? coin.value_usd) ?? ZERO_EXACT), ZERO_EXACT);
  const rounded = Number(fixedExact(total, 2));
  // Under half a cent rounds to nothing, which `cents` writes as "<$0.01".
  return cents(rounded || Number(exactText(total)));
}

/** One held coin as a wallet line; without its decimals the amount is unknown, so it shows nothing (never a dash). */
function walletHolding(coin: PortfolioCoin, hidden: boolean): PortfolioWalletBalance {
  const units = (atoms: bigint | string) => typeof coin.decimals === "number" ? coinUnits(atomsNumber(atoms.toString(), coin.decimals)) : "";
  const usd = heldUsd(coin);
  const gain = hidden ? null : coinGain(coin);
  const received = notableReceived(coin);
  return {
    ...holdingIdentity(coin),
    amount: hidden ? HIDDEN_AMOUNT : amountWithReceived(units(coin.balance), received === null ? null : units(received)),
    usd: hidden || usd === null ? null : cents(usd),
    ...(gain?.pct ? { gain: { pct: gain.pct, dir: gain.dir } } : {}),
    ...(!hidden && neverBought(coin) ? { note: RECEIVED } : {}),
    ...(smallHolding(coin) ? { dust: true } : {}),
  };
}

/** The cash balances and all holdings. Empty until the read has the wallet. */
export function walletBalances(summary: PortfolioSummary | null, coins: readonly PortfolioCoin[] | null, hidden: boolean): readonly PortfolioWalletBalance[] {
  const wallet = summary?.wallet;
  if (!wallet) return [];
  const cash = (["sui", "usdc"] as const).map((pay): PortfolioWalletBalance => {
    const coin = wallet[pay];
    const identity = cashIdentity(pay);
    return {
      ...identity,
      pay: identity.symbol,
      amount: hidden ? HIDDEN_AMOUNT : coinUnits(coin.units),
      usd: hidden || coin.usd === null ? null : cents(coin.usd),
    };
  });
  return [...cash, ...(coins ?? []).map((coin) => walletHolding(coin, hidden))];
}

/** Positions can request membership, and a wallet read without its prices asks for them. Only a visible wallet or trading rows need its live prices. */
export function holdingsDemand(open: boolean, walletOpen: boolean, rowTrades: boolean, filterPositions: boolean, unpriced = false) {
  const prices = open || walletOpen || rowTrades;
  return { prices, read: prices || filterPositions || unpriced, refresh: rowTrades || filterPositions };
}
