import { addExact, divideExact, exactAtoms, exactDecimal, exactNumber, exactText, multiplyExact, unitsAt, ZERO_EXACT } from "@blast/core/lib/exact-amount.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import { PORTFOLIO_BALANCE_DECIMALS, type PortfolioCoin, type SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import { PORTFOLIO_COIN_TYPES } from "@blast/core/modules/social/portfolio/read.ts";
import { todayMove } from "@blast/core/modules/social/portfolio/today.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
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
  if (!balances || balances.sui.usd === null || !commitments || commitments.committed_usd === null || commitments.claimable_usd === null) return NO_MOVE;
  const suiValue = Number(balances.sui.usd);
  const total = Number(known) + suiValue + Number(balances.usdc.atoms) / 1e6 + Number(commitments.committed_usd) + Number(commitments.claimable_usd);
  try {
    const { rows } = await db.read<PriceRow>(PORTFOLIO_PRICE_FIGURES_SQL,
      [[PORTFOLIO_COIN_TYPES.sui, ...coins.map((coin) => coin.coin_type)], nowMs - 86_400_000, dayOpenAt(nowMs)]);
    const byOrder = new Map(rows.map((row) => [row.ord, row]));
    const sui = byOrder.get(1);
    const change = changeBps(sui?.price_usd ?? null, sui?.at_24h?.split(" ")[1] ?? null);
    const suiMove = change === null ? null : { usd: suiValue, change24hPct: change / 100 };
    return {
      today: hasFullPrices ? todayMove(dayOpenMoves(coins, byOrder), suiMove, total) : null,
      rolling: includeRollingMove ? rollingMove(coins, balances, commitments, byOrder) : null,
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
  commitments: NonNullable<SocialPortfolio["commitments"]>, prices: ReadonlyMap<number, PriceRow>,
): Move {
  const sui = valuedDollars(balances.sui.usd, balances.sui.usd_subcent);
  const usdc = exactAtoms(balances.usdc.atoms, PORTFOLIO_BALANCE_DECIMALS.usdc);
  const committed = valuedDollars(commitments.committed_usd, commitments.committed_usd_subcent);
  const claimable = valuedDollars(commitments.claimable_usd, commitments.claimable_usd_subcent);
  const openingSui = balances.sui.atoms === "0" ? ZERO_EXACT : valueAtCutoff(balances.sui.atoms, PORTFOLIO_BALANCE_DECIMALS.sui, prices.get(1));
  if (sui === null || usdc === null || committed === null || claimable === null) return null;
  const fixed = addExact(usdc, addExact(committed, claimable));
  // SUI with no price a day ago leaves the wallet's own SUI out of both sides, as a held coin does.
  let current = openingSui === null ? fixed : addExact(fixed, sui);
  let opening = addExact(fixed, openingSui ?? ZERO_EXACT);
  for (const [index, coin] of coins.entries()) {
    // Test SUI has a fixed zero wallet valuation and needs no price history.
    if (TEST_SUI_COIN_TYPES.includes(coin.coin_type)) continue;
    const value = exactDecimal(coin.value_usd_exact ?? coin.value_usd);
    const previous = valueAtCutoff(coin.balance, coin.decimals, prices.get(index + 2));
    // A coin with no price a day ago cannot be compared with itself, so it counts on neither side.
    // It must not take the whole move down with it: a wallet holding one coin that nobody has
    // priced in 24 hours still has a move over everything else in it, and the response already
    // says that unpriced assets are left out of these figures.
    if (value === null || previous === null) continue;
    current = addExact(current, value);
    opening = addExact(opening, previous);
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

function valuedDollars(cents: string | null, subcent: number | undefined) {
  return subcent === undefined ? exactDecimal(cents) : exactNumber(subcent);
}

function valueAtCutoff(atoms: string, decimals: number | null | undefined, row: PriceRow | undefined) {
  const held = exactAtoms(atoms, decimals);
  const price = exactDecimal(row?.at_24h?.split(" ")[1]);
  return held !== null && price !== null && price.n > 0n ? multiplyExact(held, price) : null;
}
