import { atomsGrouped, cents, dollarsText, HIDDEN_AMOUNT, signPct, usd } from "@blast/core/web/format.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import { goldFigures, moneyParts } from "../profile/profile-model";

/** The gate's hidden total. */
export const HIDDEN_TOTAL = "$••••••";

/**
 * The hero's numbers in dollars, null when unknown: the total and the three
 * figures that say where it is — Coins (USDC, SUI and the sale coins held),
 * In presales (`commitments.committed_usd`) and To claim
 * (`commitments.claimable_usd`). The three add up to the total, as the gate's
 * do (`pfValue = committed + claimable + coins`), because the total is
 * `goldFigures`' own sum of the same parts.
 */
export type PortfolioFigures = Readonly<{ total: number | null; coins: number | null; committed: number | null; claimable: number | null }>;

/** The same readiness rule for the header and Blast mode. */
export function valuationHoldingsReady(portfolio: SocialPortfolio | null): portfolio is SocialPortfolio & {
  balances: NonNullable<SocialPortfolio["balances"]>;
  coins: NonNullable<SocialPortfolio["coins"]>;
  commitments: NonNullable<SocialPortfolio["commitments"]>;
} {
  return Boolean(portfolio && portfolio.balances && portfolio.coins && portfolio.positions && portfolio.commitments &&
    (portfolio.wallet_sync === undefined || portfolio.wallet_sync.status === "ready") &&
    !portfolio.unavailable.some((part) => part === "balances" || part === "coins" || part === "positions"));
}

export function portfolioFigures(portfolio: SocialPortfolio | null): PortfolioFigures {
  const gold = goldFigures(portfolio);
  const tokens = gold.tokens;
  const coins = gold.usdc !== null && gold.sui !== null && tokens !== null ? gold.usdc + gold.sui + tokens : null;
  return { total: valuationHoldingsReady(portfolio) ? gold.total : null, coins, committed: gold.committed, claimable: gold.claimable };
}

/**
 * The hero's figures while the total is incomplete (every holding read, some
 * without a price): each figure's priced part, from the priced rows and the
 * server's known parts beside its null totals (`coin_summary.known_value_usd`,
 * `commitments.known_committed_usd` and `known_claimable_usd`); `total` is
 * their sum, the priced subtotal. Under "Priced subtotal" the tiles and the
 * allocation bar read these, so they add up to it. Null when the total is
 * complete or a holding is unread.
 */
export function pricedFigures(portfolio: SocialPortfolio | null): Readonly<{ total: number; coins: number; committed: number; claimable: number }> | null {
  if (!valuationHoldingsReady(portfolio) || portfolioFigures(portfolio).total !== null) return null;
  const amount = (value: string | number | null | undefined) => Number(value ?? 0);
  const balances = portfolio.balances;
  const sui = balances.sui.atoms === "0" ? 0 : amount(balances.sui.usd_subcent ?? balances.sui.usd);
  const summary = portfolio.coin_summary;
  const tokens = summary ? amount(summary.known_value_usd_exact ?? summary.known_value_usd) : portfolio.coins.reduce(
    (sum, coin) => coin.balance === "0" || coin.value_usd === null ? sum : sum + (Number(coin.value_usd) || amount(coin.value_usd_exact)), 0,
  );
  const coins = Number(balances.usdc.atoms) / 1e6 + sui + tokens;
  const committed = amount(portfolio.commitments.committed_usd_subcent ?? portfolio.commitments.known_committed_usd ?? portfolio.commitments.committed_usd);
  const claimable = amount(portfolio.commitments.claimable_usd_subcent ?? portfolio.commitments.known_claimable_usd ?? portfolio.commitments.claimable_usd);
  const total = coins + committed + claimable;
  const hasPricedCoins = summary?.has_priced_holdings ?? portfolio.coins.some(coin => coin.balance !== "0" && coin.value_usd !== null);
  const hasPricedSui = balances.sui.atoms !== "0" && balances.sui.usd !== null;
  const hasPrices = total > 0 || hasPricedCoins || hasPricedSui || portfolio.commitments.has_priced_holdings;
  return hasPrices ? { total, coins, committed, claimable } : null;
}

/** A figure's text: whole dollars, cents under a dollar (to the cent with `precise`, the Portfolio board's), `••••` when hidden, empty when unknown (the gate's `hidden(usd0(v))`). */
export function figureText(value: number | null, hidden: boolean, precise = false): string {
  if (hidden) return HIDDEN_AMOUNT;
  return value === null ? "" : precise ? cents(value) : dollarsText(value);
}

/** The total as the gate's `money()` draws it: `$4,760` and `.34` at half size; `$••••••` hidden; null when unknown. */
export function totalParts(total: number | null, hidden: boolean): Readonly<{ whole: string; cents: string }> | null {
  if (hidden) return { whole: HIDDEN_TOTAL, cents: "" };
  if (total === null) return null;
  return total > 0 && total < 0.005 ? { whole: "<$0.01", cents: "" } : moneyParts(total);
}

export type PortfolioFigureKey = "coins" | "presales" | "claim";

/** The three categories show their priced value when a complete total is unavailable. */
export function heroFigures(figures: PortfolioFigures, hidden: boolean, precise = false, priced: PortfolioFigures | null = null): readonly Readonly<{ key: PortfolioFigureKey; label: string; value: string }>[] {
  const row = (key: PortfolioFigureKey, label: string, value: number | null, known: number | null | undefined) => {
    if (hidden || value !== null || known == null) return { key, label, value: figureText(value, hidden, precise) };
    return known > 0 ? { key, label, value: figureText(known, false, precise) } : { key, label, value: "No price" };
  };
  const rows = [
    row("coins", "Coins", figures.coins, priced?.coins),
    row("presales", "In presales", figures.committed, priced?.committed),
    row("claim", "To claim", figures.claimable, priced?.claimable),
  ];
  return rows.filter(row => row.value !== "");
}

/**
 * "+$224.84 (+4.96%) today" (the gate's `pfChgLine`): the move from the
 * shared today model (`dockToday`, the dock's and the rail's), dollars to the
 * cent with a true minus, then the percentage. Hidden, the gate reads
 * "Hidden today". Null when the move is unknown: the line is omitted.
 */
export function todayChange(
  move: Readonly<{ usd: number; pct: number }> | null,
  hidden: boolean,
  bare = false,
): Readonly<{ text: string; tone: "up" | "down" | null }> | null {
  if (move === null) return null;
  if (hidden) return { text: "Hidden", tone: null };
  const up = move.usd >= 0;
  // `bare`: the sign is the dollars' and the percentage reads without one, as the Portfolio board writes "+$312.40 (2.57%)".
  const pct = bare ? signPct(Math.abs(move.pct)).slice(1) : signPct(move.pct);
  return { text: `${up ? "+" : "−"}${usd(Math.abs(move.usd), 2)} (${pct})`, tone: up ? "up" : "down" };
}

/** Wallet amounts remain exact, including high-precision coins and missing metadata. */
export function walletAmount(atoms: string, decimals: number | null | undefined): string {
  return decimals == null ? `${atomsGrouped(atoms, 0)}\u00a0base units` : atomsGrouped(atoms, decimals);
}
