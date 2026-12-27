import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { NO_COST_BASIS, type CostBasisFigures } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { CostBasisLedger } from "@blast/core/modules/social/portfolio/cost-book.ts";
import type { SocialPortfolioPosition } from "@blast/core/modules/social/contracts/portfolio-position.ts";
import { costBasisFiguresOf, incompleteBasis, UNKNOWN_BASIS, type CostBasisOptions } from "./cost-basis.ts";
import { readListedTrades } from "./listed-basis.ts";
import { readSettledBasis } from "./pnl-ledger.ts";
import { readWalletHoldings, type WalletHolding, type WalletHoldings } from "./wallet-holdings.ts";

/** $1 the account's wallets, $2 the coin: each wallet's positive balance, as `readWalletHoldings` reads it. */
const WALLET_BALANCES_SQL = `SELECT owner AS address, balance::text AS balance
  FROM chain_read_v1.wallet_balances
  WHERE owner = ANY($1::text[]) AND coin_type = $2 AND balance > 0
  ORDER BY owner LIMIT 100`;
assertChainReadThroughViews(WALLET_BALANCES_SQL);

/**
 * The profile's cost basis of one coin across the account's wallets (`assemblePortfolio`'s coins, kept
 * to `coinType`): the same snapshot, settled ledger and figures, so the coin page and the profile agree.
 */
export async function readPortfolioPosition(db: ReadableDatabase, addresses: readonly string[], coinType: string, nowMs: number,
  { includeExactBasis = false, includeReceived = false }: Pick<CostBasisOptions, "includeExactBasis" | "includeReceived"> = {}): Promise<SocialPortfolioPosition> {
  const [wallet, { rows: wallets }] = await Promise.all([
    readWalletHoldings(db, addresses),
    addresses.length ? db.read<{ address: string; balance: string }>(WALLET_BALANCES_SQL, [[...addresses], coinType]) : { rows: [] },
  ]);
  const holding = wallet.holdings.find(coin => coin.coin_type === coinType);
  // The book is keyed by launch: the movements read covers this coin's launch alone, its presale's rows included.
  const launch = holding?.launch_id ?? holding?.presale_id ?? null;
  const ledger = holding && holding.decimals !== null ? await positionLedger(db, addresses, wallet, holding, launch) : null;
  const bought = holding ? boughtFigures(holding, ledger, nowMs, includeExactBasis) : NO_COST_BASIS;
  // Without `received` the figures cannot say that part of the balance is not in them, so they stay incomplete.
  const hidesReceived = !includeReceived && (bought.received_atoms ?? "0") !== "0";
  const figures = hidesReceived ? incompleteBasis(bought) : bought;
  const reason = hidesReceived ? "transfer_in" : figures.basis_unavailable_reason;
  return {
    coin_type: coinType,
    wallet_sync: { ...wallet.sync, ...ledger?.observation },
    balance: holding?.balance ?? "0",
    wallets: holding ? wallets.map(({ address, balance }) => ({ address, balance })) : [],
    basis_usd: figures.basis_usd,
    ...(figures.basis_usd_exact === undefined ? {} : { basis_usd_exact: figures.basis_usd_exact }),
    ...(includeReceived && figures.received_atoms !== undefined ? { received_atoms: figures.received_atoms } : {}),
    basis_complete: figures.basis_complete,
    ...(reason ? { basis_unavailable_reason: reason } : {}),
    pnl_usd: figures.pnl_usd,
    pnl_multiple: figures.pnl_multiple,
  };
}

async function positionLedger(db: ReadableDatabase, addresses: readonly string[], wallet: WalletHoldings, holding: WalletHolding, launch: string | null): Promise<CostBasisLedger | null> {
  if (launch !== null) return readSettledBasis(db, addresses, { ...wallet, holdings: [holding] }, [launch]);
  if (wallet.sync.status !== "ready") return null;
  return { rows: await readListedTrades(db, addresses, holding.coin_type), truncated: false, heldAssets: [holding.coin_type] };
}

/** The cost and PnL of the part the account bought; unknown for a coin without its decimals. */
function boughtFigures(holding: WalletHolding, ledger: CostBasisLedger | null, nowMs: number, includeExactBasis: boolean): CostBasisFigures {
  if (holding.decimals === null) return UNKNOWN_BASIS;
  const coin = { ...holding, decimals: holding.decimals, price: holding.priceUnavailable ? null : holding.price };
  return costBasisFiguresOf(ledger, [coin], nowMs, { includeUnavailableReason: true, includeExactBasis, includeReceived: true })(holding.coin_type);
}
