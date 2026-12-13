import { atomsValue, servedText, shortCoinType, shortQty } from "@blast/core/web/format.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { positionProfit, type Profit } from "#web/components/blast-ui/blocks/figure/profit.ts";
import type { PortfolioCoin, SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";

/**
 * The profile's Positions tab: one row per coin the account holds, largest first.
 *
 * The rows come from the portfolio read the shell already made (`useShellPortfolio`, or the opt-in
 * public read on someone else's profile) — not a read of their own. `/me/portfolio` answers every
 * coin sorted by value (`portfolio/route.ts`), with the cost basis and P&L of each, so Positions
 * needs no request and cannot disagree with the pill above it.
 *
 * The basis is keyed by the **coin** on both `main` and `dev`
 * (`coalesce(launch.coin_type, r.coin_type, r.presale_id)` in `portfolio/cost-basis.ts`), so a
 * bonding or graduated coin that never had a presale still answers one. That is not true of the coin
 * page's holders read on `main`, which keys by the sale; the two reads are not interchangeable.
 */
export type PositionRow = Readonly<{
  /** The row's key and the value to copy in full: the coin type. */
  key: string;
  coinType: string;
  symbol: string;
  name: string | null;
  iconUrl: string | null;
  /** The coin page, so a position leads to the thing it is a position in. */
  path: string;
  verified: boolean;
  /** How much they hold, as a coin amount; null when the read gave no decimals to measure it by. */
  quantity: string | null;
  /** What it is worth now; null without a fresh price, which is a dash and not a zero. */
  value: string | null;
  /** What they paid for what they hold; null when the basis is incomplete, never a guess. */
  cost: string | null;
  profit: Profit | null;
}>;

/** The coin's name on screen: its own name, else the shortened type, never an empty cell. */
function positionName(coin: PortfolioCoin): string | null {
  const name = coin.name?.trim();
  if (name) return name;
  return coin.symbol.trim() ? null : shortCoinType(coin.coin_type);
}

/**
 * How much of the coin they hold.
 *
 * `decimals` is optional on the wire and null for a coin whose metadata the indexer has not read, and
 * atoms without decimals are not an amount — 10^9 atoms of an unknown coin could be a billion coins or
 * one. So the cell is empty rather than wrong, and the column stays for the rows that can answer.
 */
function positionQuantity(coin: PortfolioCoin): string | null {
  const whole = atomsValue(coin.balance, coin.decimals ?? null);
  return whole === null ? null : shortQty(whole);
}

/**
 * What the position is worth, as the rest of the app writes dollars (`readableUsd`).
 *
 * `servedText` is the shared rule for a holding worth less than the cent it would round to: it reads
 * "<$0.01" rather than "$0.00", so a real position never shows as nothing.
 */
function positionValue(coin: PortfolioCoin): string | null {
  if (coin.value_usd === null) return null;
  return servedText(coin.value_usd, coin.balance, readableUsd(coin.value_usd));
}

export function positionRows(coins: readonly PortfolioCoin[]): readonly PositionRow[] {
  return coins.map((coin) => ({
    key: coin.coin_type,
    coinType: coin.coin_type,
    symbol: coin.symbol,
    name: positionName(coin),
    iconUrl: coin.icon_url ?? null,
    path: coinPagePath(coin.coin_type),
    verified: coin.verified_team === true,
    quantity: positionQuantity(coin),
    value: positionValue(coin),
    cost: coin.basis_complete && coin.basis_usd !== null ? readableUsd(coin.basis_usd) : null,
    profit: coin.basis_complete ? positionProfit(coin.pnl_multiple, coin.pnl_usd, coin.basis_usd) : null,
  }));
}

/**
 * Which of the table's answered-or-not columns to draw at all.
 *
 * A dash is the honest mark for a figure one position is missing while the others have it. It is the
 * wrong mark for a figure the read cannot answer for anybody: a column of dashes under a heading
 * called P&L reads as a wallet of flat positions, and a heading over nothing says the page is broken
 * when the page is fine. So a column the whole page cannot answer is not drawn, and the ones that
 * remain take the width back. This is the coin page's rule (`holders-tape.ts`), applied to the same
 * figures.
 */
export type PositionColumns = Readonly<{ quantity: boolean; value: boolean; cost: boolean; profit: boolean }>;

export const NO_POSITION_COLUMNS: PositionColumns = Object.freeze({ quantity: false, value: false, cost: false, profit: false });

export function positionColumns(rows: readonly PositionRow[]): PositionColumns {
  return {
    quantity: rows.some((row) => row.quantity !== null),
    value: rows.some((row) => row.value !== null),
    cost: rows.some((row) => row.cost !== null),
    profit: rows.some((row) => row.profit !== null),
  };
}

/**
 * The set a reader keeps, once the page has answered one.
 *
 * What a read answers changes between reads: a price that goes stale takes Value away from every row
 * at once, and the table would re-lay itself under the eyes of someone reading it. A column vanishing
 * mid-read is worse than one that was never there, so the set only ever widens while the reader is on
 * this profile. It is keyed by callsign, so moving to another trader asks the question again rather
 * than carrying one profile's answer onto the next.
 */
export function settledPositionColumns(settled: PositionColumns, answered: PositionColumns): PositionColumns {
  return {
    quantity: settled.quantity || answered.quantity,
    value: settled.value || answered.value,
    cost: settled.cost || answered.cost,
    profit: settled.profit || answered.profit,
  };
}

/** Whether two sets name the same columns, so state is only written when the set really widened. */
export function samePositionColumns(one: PositionColumns, other: PositionColumns): boolean {
  return one.quantity === other.quantity && one.value === other.value && one.cost === other.cost && one.profit === other.profit;
}

/** How many columns a set draws, for the table's `data-cols` (the grid template reads it). */
export function columnCount(columns: PositionColumns): number {
  return 1 + Number(columns.quantity) + Number(columns.value) + Number(columns.cost) + Number(columns.profit);
}

/**
 * The coins of a portfolio answer as Positions shows them: everything with a balance, largest first.
 *
 * `coins` is null when blast-infra has not published the wallet-coins view (the read lists it in
 * `unavailable`), which is a different thing from an account holding nothing — the caller tells the
 * two apart, and this returns null for the first so it cannot be read as the second.
 */
export function portfolioPositions(portfolio: SocialPortfolio | null): readonly PositionRow[] | null {
  if (portfolio === null || portfolio.coins === null) return null;
  return positionRows(portfolio.coins.filter((coin) => coin.balance !== "0"));
}
