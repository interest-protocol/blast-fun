import type { PortfolioCoin, SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";

/**
 * The profile's CSV export (Jose, 2026-11-28).
 *
 * It exports the **figures the read gave**, not the figures on screen: full atoms rather than `2.1M`,
 * unrounded dollars rather than `$1.2K`, the whole coin type rather than its shortened form. A
 * spreadsheet is where someone checks our arithmetic against their own, so rounding it first defeats
 * the point of exporting it. Addresses and coin types are written out in full for the same reason —
 * the same rule as the copy control, which shortens on screen and copies whole.
 *
 * An unknown figure is an **empty cell**, never a zero: a position whose basis the indexer could not
 * complete has no cost, and a zero there would be a number we made up, which a spreadsheet would then
 * sum.
 */

const POSITION_HEADER = [
  "coin_type",
  "symbol",
  "name",
  "balance_atoms",
  "decimals",
  "value_usd",
  "basis_usd",
  "basis_complete",
  "pnl_usd",
  "pnl_multiple",
] as const;

/**
 * One CSV field, quoted as RFC 4180 asks.
 *
 * Every field is quoted rather than only the ones that need it: a coin type carries `::`, a name can
 * carry a comma, a quote, a newline or a leading `=`, and deciding per field is how one of them gets
 * through unquoted. A `"` inside doubles.
 */
function field(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '""';
  return `"${String(value).replace(/"/g, '""')}"`;
}

function row(values: readonly (string | number | boolean | null | undefined)[]): string {
  return values.map(field).join(",");
}

/** One position as its row of figures, straight from the read. */
function positionRow(coin: PortfolioCoin): string {
  return row([
    coin.coin_type,
    coin.symbol,
    coin.name ?? null,
    coin.balance,
    coin.decimals ?? null,
    coin.value_usd,
    coin.basis_usd,
    coin.basis_complete,
    coin.pnl_usd,
    coin.pnl_multiple,
  ]);
}

/**
 * The positions of a portfolio answer as a CSV document, header first.
 *
 * CRLF line endings, as RFC 4180 specifies and as Excel expects; a trailing newline so the last row
 * is a row and not a fragment. Returns null when the read gave no coins at all (the part was
 * unavailable), so the caller can refuse the download rather than hand someone an empty file that
 * reads as "you hold nothing".
 */
export function positionsCsv(portfolio: SocialPortfolio | null): string | null {
  if (portfolio === null || portfolio.coins === null) return null;
  const held = portfolio.coins.filter((coin) => coin.balance !== "0");
  return [row(POSITION_HEADER), ...held.map(positionRow)].join("\r\n") + "\r\n";
}

/** `blast-positions-<callsign>-<UTC day>.csv`: whose it is and when it was taken, from the filename alone. */
export function positionsCsvName(callsign: string, nowMs: number): string {
  return `blast-positions-${callsign}-${new Date(nowMs).toISOString().slice(0, 10)}.csv`;
}
