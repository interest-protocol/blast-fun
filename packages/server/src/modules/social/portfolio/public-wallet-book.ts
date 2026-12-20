import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { BLAST_LAUNCH_COINS, TEST_SUI_COIN_TYPES_SQL } from "../read-model/blast-launch-coins.ts";
import { readChainHoldings } from "./wallet-holdings.ts";
import { readPnlLedger } from "./pnl-ledger.ts";
import { lifetimePnl, pnlAssetIds, type PnlAssetMetadata } from "./pnl.ts";

/** Exclude only identified test markets. Missing metadata must still fail reconciliation. */
export async function publicWalletBook(db: ReadableDatabase, address: string, now: number) {
  const snapshot = await readChainHoldings(db, [address]);
  const raw = await readPnlLedger(db, [address], snapshot);
  const ids = pnlAssetIds(raw);
  const metadata = ids.length ? (await db.read<PnlAssetMetadata & { asset_id: string; hidden: boolean }>(
    `SELECT asset_id, presale_id, launch_id, coin_type, symbol, icon_url, decimals::int,
      (coin_type IN (${TEST_SUI_COIN_TYPES_SQL}) OR coalesce(quote_type IN (${TEST_SUI_COIN_TYPES_SQL}), false)) AS hidden
    FROM ${BLAST_LAUNCH_COINS} c WHERE asset_id = ANY($1::text[]) ORDER BY coin_type`, [ids])).rows : [];
  const hidden = new Set(metadata.filter(item => item.hidden).map(item => item.asset_id));
  const visible = (id: string) => !hidden.has(id);
  const assets = metadata.filter(item => visible(item.asset_id));
  const ledger = {
    ...raw, rows: raw.rows.filter(row => visible(row.asset_id)),
    heldAssets: raw.heldAssets?.filter(visible),
    uncoveredAssets: new Set([...raw.uncoveredAssets ?? []].filter(visible)),
  };
  const end = ledger.observation?.as_of_ms ?? snapshot.sync.as_of_ms;
  const wallet = { ...snapshot, holdings: snapshot.holdings.map(holding =>
    holding.price && end !== null && holding.price.as_of_ms > end ? { ...holding, price: null } : holding) };
  const lifetime = lifetimePnl(ledger, wallet, assets, end ?? now);
  return { ledger, assets, lifetime };
}
