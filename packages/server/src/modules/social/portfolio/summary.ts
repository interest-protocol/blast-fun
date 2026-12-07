import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { PortfolioCoin, SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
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
    const rollingSui = suiValue === 0 ? { usd: 0, change24hPct: 0 } : suiMove;
    return {
      today: hasFullPrices ? todayMove(holdingMoves(coins, byOrder, "at_day_open"), suiMove, total) : null,
      rolling: includeRollingMove && total > 0 ? todayMove(holdingMoves(coins, byOrder, "at_24h"), rollingSui, total) : null,
    };
  } catch {
    // Missing history must not hide independently known portfolio totals.
    return NO_MOVE;
  }
}

function holdingMoves(coins: readonly PortfolioCoin[], prices: ReadonlyMap<number, PriceRow>, start: "at_24h" | "at_day_open") {
  const moves = coins.map((coin, index) => {
    const row = prices.get(index + 2);
    const current = Number(row?.price_usd ?? 0);
    const open = Number(row?.[start]?.split(" ")[1] ?? 0);
    return current > 0 && open > 0 ? { held: Number(coin.value_usd_exact ?? coin.value_usd) / current, now: current, dayOpen: open } : null;
  });
  return moves.every((move) => move !== null) ? moves : null;
}
