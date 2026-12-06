/*
 * Home's portfolio as decisions: the shell's portfolio read moved by live prices, the coins the
 * price stream follows, and what a sell from the sheet takes and says. The hook (`use-portfolio.tsx`)
 * wires these to the read, the stream and the trade paths.
 */
import { cents, HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { PortfolioCoin, SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import type { SocialTradeCoin } from "@blast/core/modules/social/contracts/trades.ts";
import type { DeltaDir } from "#web/components/blast-ui/kit/Delta.tsx";
import type { PayCoin } from "#web/components/blast-ui/kit/icons-coin.tsx";
import type { PortfolioSellPct } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import type { PortfolioWalletBalance } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioWallet.tsx";
import type { PortfolioSummary, PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";

import { homeBuyRoute } from "../../coin-home/home-model.ts";
import { dollarCoin } from "../../coins/swap-model.ts";
import type { Board } from "../app-home-live.ts";
import { DEFAULT_QUICK_AMOUNT, type QuickBuy, type QuickPay } from "../app-home-model.ts";
import { coinUnits, sheetDollars } from "../desktop/desktop-home-model.ts";
import { payAtoms, type RowBuy } from "../phone-home-model.ts";

/** Live USD prices by normalized coin type. */
export type LivePrices = ReadonlyMap<string, number>;

/** `atoms` / 10^`decimals` as a number: a display estimate, never an amount to sign. */
export function atomsNumber(atoms: string, decimals: number): number {
  const value = BigInt(atoms);
  const scale = 10n ** BigInt(decimals);
  return Number(value / scale) + Number(value % scale) / Number(scale);
}

/** `atoms` / 10^`decimals` exactly, as a decimal string ("1234.5"): what a trade form takes. */
export function atomsDecimal(atoms: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const fraction = decimals === 0 ? "" : (atoms % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${atoms / scale}.${fraction}` : `${atoms / scale}`;
}

/**
 * The coins the stream prices for the portfolio: SUI (the wallet's own balance) and the held
 * coins, biggest first, within the tab's price budget. Sorted, so it changes only with the set.
 */
export function portfolioPriceCoins(portfolio: SocialPortfolio | null, key: (type: string) => string | null): readonly string[] {
  if (!portfolio?.coins) return [];
  const biggest = portfolio.coins.toSorted((a, b) => Number(b.value_usd ?? -1) - Number(a.value_usd ?? -1));
  const types = [SUI_COIN_TYPE, ...biggest.map((coin) => coin.coin_type)].flatMap((type) => {
    const normal = key(type);
    return normal ? [normal] : [];
  });
  return [...new Set(types)].slice(0, MARKET_STREAM_BUDGET.maxPriceCoinsPerClient).sort();
}

/** A held coin's worth at a live price; null without decimals or a price. */
function liveValue(coin: PortfolioCoin, price: number | undefined): number | null {
  if (price === undefined || typeof coin.decimals !== "number") return null;
  return atomsNumber(coin.balance, coin.decimals) * price;
}

/**
 * A held coin at its live price: value, and (when the cost is known in full) the gain against it.
 * Without a live price the coin keeps the read's figures.
 */
export function liveCoin(coin: PortfolioCoin, price: number | undefined): PortfolioCoin {
  const value = liveValue(coin, price);
  if (value === null) return coin;
  const basis = coin.basis_complete && coin.basis_usd !== null ? Number(coin.basis_usd) : null;
  return {
    ...coin,
    value_usd: value.toFixed(2),
    pnl_usd: basis === null ? coin.pnl_usd : (value - basis).toFixed(2),
    pnl_multiple: basis === null || !(basis > 0) ? coin.pnl_multiple : (value / basis).toFixed(4),
  };
}

/**
 * The shell's summary moved by live prices: each priced coin (and the wallet's SUI) adds what it
 * gained or lost since the read to the total and to today's change. A coin the read could not value
 * stays out, as it is in the read's total. The day's starting value does not move, so today's
 * percent scales with its dollars.
 */
export function liveSummary(state: PortfolioSummaryState, portfolio: SocialPortfolio | null, prices: LivePrices, key: (type: string) => string | null): PortfolioSummaryState {
  if (state.status !== "ready" || !portfolio || prices.size === 0) return state;
  const suiPrice = prices.get(key(SUI_COIN_TYPE) ?? SUI_COIN_TYPE);
  const moved = movedSinceRead(portfolio, prices, key, suiPrice);
  if (moved === 0) return state;
  const { summary } = state;
  const today = summary.today;
  return {
    status: "ready",
    summary: {
      ...summary,
      total_usd: summary.total_usd === null ? null : summary.total_usd + moved,
      ...(summary.known_value_usd === undefined ? {} : { known_value_usd: summary.known_value_usd + moved }),
      today: today === null ? null : { usd: today.usd + moved, pct: today.usd === 0 ? today.pct : today.pct * (today.usd + moved) / today.usd },
      ...(summary.wallet && suiPrice !== undefined ? { wallet: { ...summary.wallet, sui: { units: summary.wallet.sui.units, usd: summary.wallet.sui.units * suiPrice } } } : {}),
    },
  };
}

/** What the priced coins and the wallet's SUI gained or lost since the read, in dollars. */
function movedSinceRead(portfolio: SocialPortfolio, prices: LivePrices, key: (type: string) => string | null, suiPrice: number | undefined): number {
  let moved = 0;
  for (const coin of portfolio.coins ?? []) {
    const type = key(coin.coin_type);
    const value = liveValue(coin, type ? prices.get(type) : undefined);
    if (value !== null && coin.value_usd !== null) moved += value - Number(coin.value_usd);
  }
  const sui = portfolio.balances?.sui;
  if (sui && sui.usd !== null && suiPrice !== undefined) moved += atomsNumber(sui.atoms, 9) * suiPrice - Number(sui.usd);
  return moved;
}

/** Which way a figure went since the last frame: the flash's colour. */
export function moveOf(before: number | null, now: number | null): "up" | "down" | null {
  if (before === null || now === null || Math.abs(now - before) < 0.005) return null;
  return now > before ? "up" : "down";
}

/** The share of a balance a preset sells, in atoms: 100 % is the whole balance, exactly. */
export function sellAtoms(balance: string, pct: PortfolioSellPct): bigint {
  const atoms = BigInt(balance);
  return pct === 100 ? atoms : atoms * BigInt(pct) / 100n;
}

/** Sales this visit made from one balance read (`from`): until the read moves off it, `atoms` of it are gone. */
export type Spent = Readonly<{ from: string; atoms: bigint }>;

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

/** "1%", "0.5%": the slippage the quick buy uses, as the board's line says it. */
function slipText(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`;
}

/**
 * The sell row's line and button for a pick: about what it gets, in what, and how far the price may
 * move. Without a price (or with amounts hidden) no dollar figure is shown.
 */
export function sellCopy(input: Readonly<{ pct: PortfolioSellPct; symbol: string; valueUsd: number | null; out: string; slippageBps: number; hidden: boolean }>): Readonly<{ line: string; go: string }> {
  const { pct, symbol, valueUsd, out, slippageBps, hidden } = input;
  const get = valueUsd === null ? null : valueUsd * pct / 100;
  const slip = `Price can move ${slipText(slippageBps)} before it lands.`;
  if (get === null || hidden) {
    return { line: `You sell ${pct}% of your ${symbol} for ${out}. ${slip}`, go: hidden && get !== null ? `Sell ${HIDDEN_AMOUNT}` : `Sell ${pct}%` };
  }
  const money = sheetDollars(get);
  return { line: `You sell ${pct}% of your ${symbol} for about ${money} in ${out}. ${slip}`, go: `Sell ${money}` };
}

/**
 * How a sale from the sheet runs: on the coin's live curve (its quote coin comes back), through the
 * swap (into SUI), or in the trade sheet when one press cannot do it (a sale to join, another quote coin).
 */
export type SellPlan =
  | Readonly<{ route: "curve"; launchId: string; out: QuickPay }>
  | Readonly<{ route: "swap" }>
  | Readonly<{ route: "sheet" }>;

/** The pay coin of a quote coin type; null for any other quote. */
export function payOfQuote(type: string, key: (type: string) => string | null): QuickPay | null {
  const normal = key(type);
  if (normal === null) return null;
  if (normal === key(SUI_COIN_TYPE)) return "sui";
  if (normal === key(USDC_COIN_TYPE)) return "usdc";
  return null;
}

/** The Home board's row for a coin, when the board lists it. */
export function boardCoin(board: Board | null | undefined, coinType: string, key: (type: string) => string | null): AppHomeCoin | null {
  if (!board) return null;
  const wanted = key(coinType);
  if (wanted === null) return null;
  for (const column of Object.values(board)) {
    const found = column.find((coin) => key(coin.coin_type) === wanted);
    if (found) return found;
  }
  return null;
}

/** A board row's sell plan: its live curve, its swap, else the trade sheet. */
export function boardPlan(row: AppHomeCoin, nowMs: number, key: (type: string) => string | null): SellPlan {
  const route = homeBuyRoute(row as unknown as HomeCoin, nowMs);
  if (route === "swap") return { route: "swap" };
  const out = payOfQuote(row.quote.type, key);
  if (route === "curve" && row.launch_id !== null && out !== null) return { route: "curve", launchId: row.launch_id, out };
  return { route: "sheet" };
}

/** A held coin as the trade paths name it; null without its decimals. */
export function heldTradeCoin(coin: PortfolioCoin, plan?: SellPlan): SocialTradeCoin | null {
  if (typeof coin.decimals !== "number") return null;
  const base = { coin_type: coin.coin_type, symbol: coin.symbol, name: coin.name ?? coin.symbol, decimals: coin.decimals, icon_url: coin.icon_url ?? null, usd_price: null, presale_id: coin.presale_id ?? null };
  return plan?.route === "curve" ? { ...base, launch_id: plan.launchId } : base;
}

const PAY_COIN: Readonly<Record<QuickPay, PayCoin>> = { sui: "SUI", usdc: "USDC" };

/**
 * A holding's ⚡, as a board row's: a swap spends the saved amount in the saved coin; a curve is
 * paid in its quote coin (that coin's own saved amount). Null when one tap cannot buy it.
 */
export function heldBuy(coin: PortfolioCoin, plan: SellPlan, quick: QuickBuy, balances: Readonly<Record<QuickPay, string>> | null): RowBuy | null {
  const tradeCoin = heldTradeCoin(coin, plan);
  if (!tradeCoin || plan.route === "sheet") return null;
  const pay = plan.route === "swap" ? quick.pay : plan.out;
  const amount = pay === quick.pay ? quick.amount : quick.amounts?.[pay] ?? DEFAULT_QUICK_AMOUNT[pay];
  const action = plan.route === "swap"
    ? { side: "buy" as const, coin: tradeCoin, pay, amount, slippageBps: quick.slippageBps }
    : { side: "buy" as const, coin: tradeCoin, amount, slippageBps: quick.slippageBps };
  const want = payAtoms(amount, pay);
  const held = balances?.[pay];
  const enough = held === undefined || want === null || BigInt(held) >= want;
  return { route: plan.route, action, pay, amount, pill: { amount, coin: PAY_COIN[pay], enough } };
}

/** The out coin's word in the sell line. */
export function sellOut(plan: SellPlan): PayCoin | null {
  if (plan.route === "curve") return PAY_COIN[plan.out];
  return plan.route === "swap" ? "SUI" : null;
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

/**
 * How many held coins the wallet sheet lists before the rest become one line. The sheet owns the
 * finger (its pull-down gesture sets `touch-action: none`), so it cannot scroll: what it shows has
 * to fit one screen. Raise this once the sheet can scroll.
 */
const WALLET_COIN_ROWS = 5;

/** Presale funds count toward the headline, but are not coins available in the wallet. */
export function presaleFundsNote(state: PortfolioSummaryState, hidden: boolean): string | undefined {
  if (state.status !== "ready") return undefined;
  const { breakdown, known_breakdown: known } = state.summary;
  const committed = breakdown?.committed ?? known?.committed ?? 0;
  const claimable = breakdown?.claimable ?? known?.claimable ?? 0;
  if (committed <= 0 && claimable <= 0) return undefined;
  if (hidden) return "Total includes presale funds not listed as coins.";
  const parts = [
    ...(committed > 0 ? [`${cents(committed)} committed`] : []),
    ...(claimable > 0 ? [`${cents(claimable)} claimable`] : []),
  ];
  return `Includes ${parts.join(" and ")} in presales, not listed below.`;
}

/** A holding's dollars; a value served as a sub-cent zero keeps its exact figure. */
function heldUsd(coin: PortfolioCoin): number | null {
  return coin.value_usd === null ? null : Number(coin.value_usd) || Number(coin.value_usd_exact ?? 0);
}

/** One held coin as a wallet line; without its decimals the amount is unknown, so it reads as a dash. */
function walletHolding(coin: PortfolioCoin, hidden: boolean): PortfolioWalletBalance {
  const units = typeof coin.decimals === "number" ? atomsNumber(coin.balance, coin.decimals) : null;
  const usd = heldUsd(coin);
  return {
    key: coin.coin_type,
    symbol: coin.symbol,
    icon: coin.icon_url ?? null,
    amount: hidden ? HIDDEN_AMOUNT : units === null ? "—" : coinUnits(units),
    usd: hidden || usd === null ? null : cents(usd),
  };
}

/** The coins past the sheet's room, as one line that says how many and what they are worth together. */
function walletRest(rest: readonly PortfolioCoin[], hidden: boolean): readonly PortfolioWalletBalance[] {
  if (rest.length === 0) return [];
  const priced = rest.flatMap((coin) => {
    const usd = heldUsd(coin);
    return usd === null ? [] : [usd];
  });
  const total = priced.reduce((sum, usd) => sum + usd, 0);
  return [{
    key: "rest",
    symbol: "Other coins",
    amount: hidden ? HIDDEN_AMOUNT : `${rest.length} coins`,
    usd: hidden || priced.length === 0 ? null : cents(total),
  }];
}

/**
 * The wallet sheet's lines: SUI and USDC ("140.10", "$507.16"), then every coin you hold, biggest
 * first, so the lines add up to the total over them instead of leaving most of it unexplained.
 * Past the sheet's room the rest become one line, and the Portfolio link under them has them all.
 * Empty until the read has the balances; hidden amounts stay hidden.
 */
export function walletBalances(summary: PortfolioSummary | null, coins: readonly PortfolioCoin[] | null, hidden: boolean): readonly PortfolioWalletBalance[] {
  const wallet = summary?.wallet;
  if (!wallet) return [];
  const cash = (["sui", "usdc"] as const).map((pay): PortfolioWalletBalance => {
    const coin = wallet[pay];
    return {
      key: PAY_COIN[pay],
      symbol: PAY_COIN[pay],
      pay: PAY_COIN[pay],
      amount: hidden ? HIDDEN_AMOUNT : coinUnits(coin.units),
      usd: hidden || coin.usd === null ? null : cents(coin.usd),
    };
  });
  const held = coins ?? [];
  return [
    ...cash,
    ...held.slice(0, WALLET_COIN_ROWS).map((coin) => walletHolding(coin, hidden)),
    ...walletRest(held.slice(WALLET_COIN_ROWS), hidden),
  ];
}

/** Which group a holding sits in: the sheet's chips, and the order its list runs in. */
export type PortfolioGroup = "ecosystem" | "memes" | "stables";

/** The chips after All, in their order; each group's own word. */
export const PORTFOLIO_GROUPS: readonly PortfolioGroup[] = ["ecosystem", "memes", "stables"];
export const PORTFOLIO_GROUP_LABEL: Readonly<Record<PortfolioGroup, string>> = { ecosystem: "Ecosystem", memes: "Memes", stables: "Stables" };

/**
 * A holding's group, read from the curated coin catalog (`core-coins.ts`): a stablecoin is a
 * stable, any other curated coin is an ecosystem coin, and everything else is a meme. Blast's own
 * V1 coins are launches, so the catalog's `Legacy` category joins the memes.
 *
 * Memes is therefore everything the catalog does not name. Every Blast launch is in it, and so is
 * any coin somebody sent the wallet: `/me/portfolio`'s coin rows carry no launch id, so a launch
 * cannot be told from a stranger's airdrop here. The paged read's rows do carry `launch_id`
 * (`portfolioCoinPageRowSchema`); once this read carries it too, a launch can be named instead of
 * guessed by exclusion.
 */
export function coinGroup(coinType: string): PortfolioGroup {
  if (dollarCoin(coinType)) return "stables";
  const core = coreCoin(coinType);
  return core && core.category !== "Legacy" ? "ecosystem" : "memes";
}

const GROUP_ORDER: Readonly<Record<PortfolioGroup, number>> = { ecosystem: 0, stables: 1, memes: 2 };
const CASH_TYPES: readonly string[] = [SUI_COIN_TYPE, USDC_COIN_TYPE];

/** Cash first (it is money, not a position you took), then ecosystem coins, then stables, then memes. */
function groupRank(key: string): number {
  return CASH_TYPES.includes(key) ? 0 : 1 + GROUP_ORDER[coinGroup(key)];
}

/** One group chip: its word and how many coins it holds. */
export type PortfolioGroupChip = Readonly<{ id: string; label: string; count: number }>;

/**
 * The sheet's rows in their order, and the chips over them. `picked` is the group the visitor
 * chose; a group that holds nothing now falls back to All, so a chip can never leave the list
 * empty. One group needs no chips at all: the list already is that group.
 */
export function portfolioGrouping<Row extends Readonly<{ key: string }>>(rows: readonly Row[], picked: string): Readonly<{ chips: readonly PortfolioGroupChip[] | null; group: string; rows: readonly Row[] }> {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const group = coinGroup(row.key);
    const bucket = groups.get(group);
    if (bucket) bucket.push(row);
    else groups.set(group, [row]);
  }
  // `toSorted` is stable, so each group keeps the read's order: biggest first.
  const ordered = rows.toSorted((a, b) => groupRank(a.key) - groupRank(b.key));
  const held = PORTFOLIO_GROUPS.filter((group) => groups.has(group));
  if (held.length < 2) return { chips: null, group: "all", rows: ordered };
  const group = held.some((each) => each === picked) ? picked : "all";
  return {
    chips: [
      { id: "all", label: "All", count: rows.length },
      ...held.map((each) => ({ id: each, label: PORTFOLIO_GROUP_LABEL[each], count: groups.get(each)?.length ?? 0 })),
    ],
    group,
    rows: group === "all" ? ordered : groups.get(group) ?? [],
  };
}
