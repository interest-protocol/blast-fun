import { addExact, divideExact, exactAtoms, exactDecimal, exactNumber, exactText, multiplyExact, type Exact, unitsAt, ZERO_EXACT } from "@blast/core/lib/exact-amount.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import { PORTFOLIO_BALANCE_DECIMALS, type PortfolioCoin, type PortfolioCommitments, type PortfolioPosition, type SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import { PORTFOLIO_COIN_TYPES } from "@blast/core/modules/social/portfolio/read.ts";
import { todayMove } from "@blast/core/modules/social/portfolio/today.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { valueCommitments, type ValuedPosition } from "@blast/server/modules/social/portfolio/position-value.ts";
import { dayOpenAt, PORTFOLIO_PRICE_FIGURES_SQL } from "@blast/server/modules/social/prices/history.ts";

type PriceRow = Readonly<{ ord: number; price_usd: string | null; at_24h: string | null; at_day_open: string | null }>;
type Move = ReturnType<typeof todayMove>;
const NO_MOVE = { today: null, rolling: null };

/** Keep all-wallet totals without sending every holding or fetching their chart series. */
export async function summarizePortfolio(db: ReadableDatabase, portfolio: SocialPortfolio, nowMs: number, includeRollingMove = false): Promise<SocialPortfolio> {
  const coins = (portfolio.coins ?? []).filter((coin) => coin.balance !== "0");
  const priced = coins.filter((coin) => coin.value_usd !== null);
  const cents = priced.reduce((sum, coin) => sum + BigInt(coin.value_usd!.replace(".", "")), 0n);
  const known = `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;
  const hasFullPrices = portfolio.coins !== null && priced.length === coins.length;
  const exact = coins.reduce((sum, coin) => sum + (Number(coin.value_usd) || Number(coin.value_usd_exact ?? 0)), 0);
  const { today, rolling } = portfolio.coins !== null && (hasFullPrices || includeRollingMove)
    ? await portfolioMoves(db, portfolio, priced, known, nowMs, hasFullPrices, includeRollingMove)
    : NO_MOVE;
  return {
    ...portfolio,
    coins: portfolio.coins === null ? null : [],
    coin_summary: {
      value_usd: hasFullPrices ? known : null,
      known_value_usd: known,
      has_priced_holdings: priced.length > 0,
      ...(exact > Number(known) ? { known_value_usd_exact: exact } : {}),
      today,
      ...(includeRollingMove ? { move_24h: rolling } : {}),
    },
  };
}

async function portfolioMoves(
  db: ReadableDatabase, portfolio: SocialPortfolio, coins: readonly PortfolioCoin[], known: string,
  nowMs: number, hasFullPrices: boolean, includeRollingMove: boolean,
): Promise<{ today: Move; rolling: Move }> {
  const { balances, commitments } = portfolio;
  if (!balances || balances.sui.usd === null || !commitments) return NO_MOVE;
  const suiValue = Number(balances.sui.usd);
  // The legacy daily figure needs both commitment categories valued; the rolling one values the
  // positions itself, so an unvaluable category costs it that category rather than the whole move.
  const wholeTotal = commitments.committed_usd !== null && commitments.claimable_usd !== null;
  if (!(hasFullPrices && wholeTotal) && !includeRollingMove) return NO_MOVE;
  const total = Number(known) + suiValue + Number(balances.usdc.atoms) / 1e6 + Number(commitments.committed_usd) + Number(commitments.claimable_usd);
  try {
    const { rows } = await db.read<PriceRow>(PORTFOLIO_PRICE_FIGURES_SQL,
      [[PORTFOLIO_COIN_TYPES.sui, ...coins.map((coin) => coin.coin_type)], nowMs - 86_400_000, dayOpenAt(nowMs)]);
    const byOrder = new Map(rows.map((row) => [row.ord, row]));
    const sui = byOrder.get(1);
    const change = changeBps(sui?.price_usd ?? null, sui?.at_24h?.split(" ")[1] ?? null);
    const suiMove = change === null ? null : { usd: suiValue, change24hPct: change / 100 };
    return {
      today: hasFullPrices && wholeTotal ? todayMove(dayOpenMoves(coins, byOrder), suiMove, total) : null,
      rolling: includeRollingMove ? rollingMove(coins, balances, portfolio, byOrder, nowMs) : null,
    };
  } catch {
    // Missing history must not hide independently known portfolio totals.
    return NO_MOVE;
  }
}

function dayOpenMoves(coins: readonly PortfolioCoin[], prices: ReadonlyMap<number, PriceRow>) {
  const moves = coins.map((coin, index) => {
    const row = prices.get(index + 2);
    const current = Number(row?.price_usd ?? 0);
    const open = Number(row?.at_day_open?.split(" ")[1] ?? 0);
    return current > 0 && open > 0 ? { held: Number(coin.value_usd_exact ?? coin.value_usd) / current, now: current, dayOpen: open } : null;
  });
  return moves.every((move) => move !== null) ? moves : null;
}

/** Value the same holdings at the original wallet snapshot and at the 24-hour cutoff. */
function rollingMove(
  coins: readonly PortfolioCoin[], balances: NonNullable<SocialPortfolio["balances"]>,
  portfolio: SocialPortfolio, prices: ReadonlyMap<number, PriceRow>, nowMs: number,
): Move {
  const row = prices.get(1);
  const usdc = exactAtoms(balances.usdc.atoms, PORTFOLIO_BALANCE_DECIMALS.usdc);
  // Both sides of SUI come from the same atoms and the same price row, so one is not rounded to
  // cents while the other is exact --- an asymmetry worth up to half a cent, which showed as a
  // -28.6% move on a wallet holding a cent and a half of SUI and nothing else.
  const noSui = balances.sui.atoms === "0";
  const suiNow = noSui ? ZERO_EXACT : valueAtPrice(balances.sui.atoms, PORTFOLIO_BALANCE_DECIMALS.sui, row?.price_usd);
  const suiThen = noSui ? ZERO_EXACT : valueAtPrice(balances.sui.atoms, PORTFOLIO_BALANCE_DECIMALS.sui, row?.at_24h?.split(" ")[1]);
  const committed = commitmentSides(portfolio, row, nowMs);
  if (usdc === null || suiNow === null || committed === null) return null;
  let current = addExact(usdc, addExact(committed.current, suiNow));
  // Anything we cannot value a day ago is held at today's value on BOTH sides. It then contributes
  // nothing to the move while still counting in what the move is measured against, so the
  // percentage describes the whole wallet instead of the part that happens to be comparable. The
  // price read only takes a five-minute bucket from the hour before the cutoff, so "not comparable"
  // covers every coin younger than a day: measuring over the comparable part alone would have
  // reported +2.00% on a wallet that is 95% a coin launched this morning.
  let opening = addExact(usdc, addExact(committed.opening, suiThen ?? suiNow));
  for (const [index, coin] of coins.entries()) {
    // Test SUI has a fixed zero wallet valuation and needs no price history.
    if (TEST_SUI_COIN_TYPES.includes(coin.coin_type)) continue;
    const value = exactDecimal(coin.value_usd_exact ?? coin.value_usd);
    // A coin with no value now is in neither the wallet's total nor its move.
    if (value === null) continue;
    const previous = valueAtCutoff(coin.balance, coin.decimals, prices.get(index + 2));
    current = addExact(current, value);
    opening = addExact(opening, previous ?? value);
  }
  if (opening.n === 0n) return null;
  const scale = Math.max(current.scale, opening.scale);
  const delta = unitsAt(current, scale, "floor") - unitsAt(opening, scale, "floor");
  const sign = delta < 0n ? -1 : 1;
  const magnitude = { n: delta < 0n ? -delta : delta, scale };
  const fraction = divideExact(magnitude, opening, 18);
  if (fraction === null) return null;
  const usd = sign * Number(exactText(magnitude));
  const pct = sign * Number(exactText(fraction)) * 100;
  return Number.isFinite(usd) && Number.isFinite(pct) ? { usd, pct } : null;
}

/**
 * Commitments move with their quote, so the same positions are valued twice by the established
 * valuation — once at the quote's current price, once at its price 24 hours ago — instead of being
 * held at today's value on both sides, which reported no move at all on a wallet whose committed SUI
 * had doubled. A category either valuation cannot complete, such as claimable sale tokens, which
 * have no cutoff price in this read, sits out of both sides exactly as an unpriced holding does.
 */
function commitmentSides(
  portfolio: SocialPortfolio, sui: PriceRow | undefined, nowMs: number,
): Readonly<{ current: Exact; opening: Exact }> | null {
  const { positions, commitments } = portfolio;
  if (!commitments) return null;
  const flat = (part: "committed" | "claimable") =>
    valuedDollars(commitments[`${part}_usd`], commitments[`${part}_usd_subcent`]) ?? ZERO_EXACT;
  const held = () => {
    const both = addExact(flat("committed"), flat("claimable"));
    return { current: both, opening: both };
  };
  const live = positions === null ? [] : positions.filter((position) => position.status !== "delivered");
  const now = sui?.price_usd ?? null;
  const before = sui?.at_24h?.split(" ")[1] ?? null;
  // Nothing to revalue, or no pair of prices to revalue it with: whatever the response reports for
  // the commitments now is what both sides carry.
  if (positions === null || live.length === 0 || now === null || before === null) return held();
  const valued = live.map(commitmentPosition);
  // as_of_ms is the valuation's own instant, so the chosen price counts as fresh for it.
  const at = (price: string) => valueCommitments(valued, { sui: { usd_price: price, as_of_ms: nowMs } }, nowMs).commitments;
  return pairedCommitments(at(now), at(before), flat);
}

function commitmentPosition(position: PortfolioPosition): ValuedPosition {
  return {
    commitment: position.commitment,
    status: position.status,
    quote_symbol: position.quote_symbol,
    quote_decimals: position.quote_decimals,
    ...(position.status === "claimable"
      ? {
          claimable: {
            tokens: position.claimed_tokens,
            quote_refund: position.claimed_quote_refund,
            sale_decimals: position.sale_decimals,
            price: null,
          },
        }
      : {}),
  };
}

function pairedCommitments(
  now: PortfolioCommitments, before: PortfolioCommitments, flat: (part: "committed" | "claimable") => Exact,
) {
  let current = ZERO_EXACT;
  let opening = ZERO_EXACT;
  for (const part of ["committed", "claimable"] as const) {
    const a = valuedDollars(now[`${part}_usd`], now[`${part}_usd_subcent`]);
    const b = valuedDollars(before[`${part}_usd`], before[`${part}_usd_subcent`]);
    // A category with no cutoff value --- claimable sale tokens have no cutoff price in this read
    // --- is held at what the response reports for it now, on both sides.
    const [side, other] = a === null || b === null ? [flat(part), flat(part)] : [a, b];
    current = addExact(current, side);
    opening = addExact(opening, other);
  }
  return { current, opening };
}

function valuedDollars(cents: string | null, subcent: number | undefined) {
  return subcent === undefined ? exactDecimal(cents) : exactNumber(subcent);
}

function valueAtCutoff(atoms: string, decimals: number | null | undefined, row: PriceRow | undefined) {
  return valueAtPrice(atoms, decimals, row?.at_24h?.split(" ")[1]);
}

function valueAtPrice(atoms: string, decimals: number | null | undefined, price: string | null | undefined) {
  const held = exactAtoms(atoms, decimals);
  const rate = exactDecimal(price);
  return held !== null && rate !== null && rate.n > 0n ? multiplyExact(held, rate) : null;
}
