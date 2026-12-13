import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";

/**
 * The data cases the profile board is judged against, at every width (Jose's standing rule: a
 * fixture or a screenshot at every width and data case before UI is judged).
 *
 * It lives under `test/fixtures` rather than beside the components: a file named for a fixture inside
 * `src` fails `test/production-boundaries.test.ts`, which keeps test data out of the shipped bundle.
 *
 * These are plain portfolio coins, so they go through `positionRows` and `positionColumns` exactly as
 * a real read does — the pictures are of the real model's output, not of hand-written rows.
 *
 * No coin id, symbol or address here special-cases anything in the product: these are fixture coins,
 * generated from an index, and nothing outside a test reads them.
 */

function typeOf(index: number, symbol: string): string {
  return `0x${String(index + 1).padStart(64, "0")}::${symbol.toLowerCase()}::${symbol}`;
}

function coin(index: number, over: Partial<PortfolioCoin> & Pick<PortfolioCoin, "symbol">): PortfolioCoin {
  return {
    coin_type: typeOf(index, over.symbol),
    name: over.symbol,
    decimals: 9,
    icon_url: null,
    balance: "1000000000000",
    value_usd: "0.00",
    basis_usd: null,
    basis_complete: true,
    pnl_usd: null,
    pnl_multiple: null,
    ...over,
  } as PortfolioCoin;
}

/** One ordinary position, up a fifth. */
export const ONE_POSITION: readonly PortfolioCoin[] = [
  coin(0, { symbol: "FLUFF", name: "Fluff", balance: "1240000000000", value_usd: "1480.20", basis_usd: "1230.00", pnl_usd: "250.20", pnl_multiple: "1.2034", verified_team: true }),
];

/**
 * A big loser, rendered in full and in red.
 *
 * Down 94% on four figures, beside a position that is fine: the picture has to show that the page
 * does not soften one and does not recolour the other.
 */
export const BIG_LOSER: readonly PortfolioCoin[] = [
  coin(0, { symbol: "RUGGD", name: "Ruggd", balance: "8400000000000", value_usd: "214.68", basis_usd: "3620.00", pnl_usd: "-3405.32", pnl_multiple: "0.0593" }),
  coin(1, { symbol: "FLUFF", name: "Fluff", balance: "1240000000000", value_usd: "1480.20", basis_usd: "1230.00", pnl_usd: "250.20", pnl_multiple: "1.2034" }),
  coin(2, { symbol: "MOON", name: "Moonshot", balance: "92000000000", value_usd: "18420.00", basis_usd: "240.00", pnl_usd: "18180.00", pnl_multiple: "76.7500" }),
];

/**
 * A position whose basis the indexer could not complete, beside two that are known: the dash case.
 * Cost and P&L keep their columns because other rows answer them.
 */
export const MIXED_BASIS: readonly PortfolioCoin[] = [
  coin(0, { symbol: "FLUFF", name: "Fluff", balance: "1240000000000", value_usd: "1480.20", basis_usd: "1230.00", pnl_usd: "250.20", pnl_multiple: "1.2034" }),
  coin(1, { symbol: "AIRDRP", name: "Airdropped", balance: "500000000000", value_usd: "62.10", basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null }),
  coin(2, { symbol: "NOPRICE", name: "No price yet", balance: "70000000000", value_usd: null, basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null }),
];

/**
 * Every position missing both cost and P&L: neither column is drawn and Value takes the width back.
 * This is what a wallet of coins the ledger never priced looks like.
 */
export const NO_BASIS_AT_ALL: readonly PortfolioCoin[] = [
  coin(0, { symbol: "FLUFF", name: "Fluff", value_usd: "1480.20", basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null }),
  coin(1, { symbol: "RUGGD", name: "Ruggd", value_usd: "214.68", basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null }),
];

/** The longest plausible row: a long name, a long symbol, a big quantity and a big win at once. */
export const LONG_TEXT: readonly PortfolioCoin[] = [
  coin(0, { symbol: "WAGMIWAGMI", name: "Wonderfully Long Coin Name That Keeps Going", balance: "184000000000000000", value_usd: "1284320.55", basis_usd: "1420.00", pnl_usd: "1282900.55", pnl_multiple: "904.4511", verified_team: true }),
];

const SYMBOLS = ["FLUFF", "RUGGD", "MOON", "BLAZE", "PONY", "GRILL", "TURBO", "SUNNY", "NOVA", "ZAP"];

/** Fifty positions, so paging is decided here rather than discovered by a trader who has fifty. */
export const FIFTY_POSITIONS: readonly PortfolioCoin[] = Array.from({ length: 50 }, (_, index) => {
  const symbol = `${SYMBOLS[index % SYMBOLS.length]}${index < SYMBOLS.length ? "" : Math.floor(index / SYMBOLS.length)}`;
  const value = (50 - index) * 137.5;
  const basis = value * (index % 3 === 0 ? 1.8 : 0.6);
  return coin(index, {
    symbol,
    name: symbol.toLowerCase(),
    balance: String(BigInt(index + 1) * 10_000_000_000n),
    value_usd: value.toFixed(2),
    basis_usd: basis.toFixed(2),
    pnl_usd: (value - basis).toFixed(2),
    pnl_multiple: (value / basis).toFixed(4),
  });
});
