import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { NO_COST_BASIS, type CostBasisFigures } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { SocialPortfolioPosition } from "@blast/core/modules/social/contracts/portfolio-position.ts";
import { costBasisFiguresOf, isAccounted, UNKNOWN_BASIS, type CostBasisLedger, type CostBasisRow } from "./cost-basis.ts";
import { readSettledBasis } from "./pnl-ledger.ts";
import { readWalletHoldings } from "./wallet-holdings.ts";

/** $1 the account's wallets, $2 the coin: each wallet's positive balance, as `readWalletHoldings` reads it. */
const WALLET_BALANCES_SQL = `SELECT owner AS address, balance::text AS balance
  FROM chain_read_v1.wallet_balances
  WHERE owner = ANY($1::text[]) AND coin_type = $2 AND balance > 0
  ORDER BY owner LIMIT 100`;
assertChainReadThroughViews(WALLET_BALANCES_SQL);

/** A row that leaves part of the coin's cost unknown by itself: an unpriced acquisition, or custody the book cannot order. */
function unpricedRow(row: CostBasisRow): boolean {
  if (!isAccounted(row)) return true;
  switch (row.kind) {
    case "pnl_unordered_balance": case "pnl_opening_balance": case "pnl_opening_commitment": case "trade_unresolved": return true;
    case "trade_buy": case "presale_commit": return row.usd_value === null;
    default: return false;
  }
}

/**
 * Why an incomplete basis is incomplete, when one cause explains it: a trade the indexer has not
 * classified, or tokens that arrived by transfer while every acquisition on the book is priced.
 */
function basisReason(figures: CostBasisFigures, ledger: CostBasisLedger | null): SocialPortfolioPosition["basis_unavailable_reason"] {
  if (figures.basis_complete) return undefined;
  if (figures.basis_unavailable_reason) return figures.basis_unavailable_reason;
  // The book is kept to one coin, so any uncovered asset is this one.
  if (!ledger || ledger.truncated || ledger.uncoveredAssets?.size || ledger.rows.some(unpricedRow)) return undefined;
  return ledger.rows.some(row => row.kind === "pnl_transfer_in") ? "transfer_in" : undefined;
}

/**
 * The profile's cost basis of one coin across the account's wallets (`assemblePortfolio`'s coins, kept
 * to `coinType`): the same snapshot, settled ledger and figures, so the coin page and the profile agree.
 */
export async function readPortfolioPosition(db: ReadableDatabase, addresses: readonly string[], coinType: string, nowMs: number, includeExactBasis = false): Promise<SocialPortfolioPosition> {
  const [wallet, { rows: wallets }] = await Promise.all([
    readWalletHoldings(db, addresses),
    addresses.length ? db.read<{ address: string; balance: string }>(WALLET_BALANCES_SQL, [[...addresses], coinType]) : { rows: [] },
  ]);
  const holding = wallet.holdings.find(coin => coin.coin_type === coinType);
  // The book is keyed by launch: the movements read covers this coin's launch alone, its presale's rows included.
  const launch = holding?.launch_id ?? holding?.presale_id ?? null;
  const ledger = holding && holding.decimals !== null && launch !== null
    ? await readSettledBasis(db, addresses, { ...wallet, holdings: [holding] }, [launch]) : null;
  const figures = !holding ? NO_COST_BASIS : holding.decimals === null || launch === null ? UNKNOWN_BASIS
    : costBasisFiguresOf(ledger, [{ ...holding, decimals: holding.decimals, price: holding.priceUnavailable ? null : holding.price }], nowMs, { includeUnavailableReason: true, includeExactBasis })(coinType);
  const reason = basisReason(figures, ledger);
  return {
    coin_type: coinType,
    wallet_sync: { ...wallet.sync, ...ledger?.observation },
    balance: holding?.balance ?? "0",
    wallets: holding ? wallets.map(({ address, balance }) => ({ address, balance })) : [],
    basis_usd: figures.basis_usd,
    ...(figures.basis_usd_exact === undefined ? {} : { basis_usd_exact: figures.basis_usd_exact }),
    basis_complete: figures.basis_complete,
    ...(reason ? { basis_unavailable_reason: reason } : {}),
    pnl_usd: figures.pnl_usd,
    pnl_multiple: figures.pnl_multiple,
  };
}
