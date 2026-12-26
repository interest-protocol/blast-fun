import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { readChainHoldings, type WalletHoldings } from "./wallet-holdings.ts";
import { lifetimePnl, readPnlBook } from "./pnl.ts";

/** Exclude only identified test markets. Missing metadata must still fail reconciliation. */
export async function publicWalletBook(db: ReadableDatabase, address: string, now: number, holdings?: WalletHoldings) {
  const snapshot = holdings ?? await readChainHoldings(db, [address]);
  const { ledger, metadata: assets } = await readPnlBook(db, [address], snapshot, true);
  const end = ledger.observation?.as_of_ms ?? snapshot.sync.as_of_ms;
  const wallet = { ...snapshot, holdings: snapshot.holdings.map(holding =>
    holding.price && end !== null && holding.price.as_of_ms > end ? { ...holding, price: null } : holding) };
  const lifetime = lifetimePnl(ledger, wallet, assets, end ?? now);
  return { ledger, assets, lifetime };
}
