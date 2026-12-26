import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { walletIntervalSchema, type WalletInterval } from "@blast/core/modules/social/contracts/wallet-research.ts";
import type { WalletTrades } from "@blast/core/modules/social/contracts/wallet-trades.ts";
import type { RoutedReceipt, RoutedHistory } from "@blast/core/modules/social/contracts/routed-trades.ts";
import { createReadCache } from "../read-cache.ts";
import { walletInterval } from "./pnl-period.ts";
import { readRecentHoldings } from "./wallet-holdings.ts";
import { pinnedTrades } from "./wallet-trades.ts";
import { indexedMonth, indexedRecent } from "./indexed-month.ts";

type Snapshot = Readonly<{
  read_at_ms: number;
  month: WalletInterval;
  direct: WalletTrades | null;
  routes: RoutedHistory | { address: string; through: number; after_ms: number; trades: RoutedReceipt[] } | null;
}>;

async function firstPage(db: ReadableDatabase, address: string, readAt: number) {
  const holdings = await readRecentHoldings(db, address);
  const { checkpoint, as_of_ms } = holdings.sync;
  const [interval, direct, routes] = await Promise.all([
    walletInterval(db, address, "1m", readAt, holdings),
    checkpoint && as_of_ms ? pinnedTrades(db, address, checkpoint).catch(() => null) : null,
    checkpoint && as_of_ms ? indexedRecent(db, address, Number(checkpoint), as_of_ms).catch(() => null) : null,
  ]);
  const month = walletIntervalSchema.parse(interval);
  const sync = month.pnl.wallet_sync;
  // The ledger may have proved a different observation while trades were
  // loading. Never use a receipt page from a different checkpoint or time.
  return sync.checkpoint === checkpoint && sync.as_of_ms === as_of_ms && month.start_ms
    ? { month, direct, routes }
    : { month, direct: null, routes: null };
}

/** Public chain data only. Attribution, viewer state and present balances never share this cache. */
export function walletSnapshotReader(chain: () => ReadableDatabase, now: () => number, recent = false) {
  const cache = createReadCache<Snapshot>(60_000, 8, now);
  return (address: string) => cache.read(address, async (ageFrom) => {
    const read_at_ms = now();
    const db = chain();
    if (recent) {
      const result = await firstPage(db, address, read_at_ms);
      const sync = result.month.pnl.wallet_sync;
      if (sync.status === "ready" && sync.as_of_ms) ageFrom(sync.as_of_ms + 60_000);
      return { read_at_ms, ...result };
    }
    const month = walletIntervalSchema.parse(await walletInterval(db, address, "1m", read_at_ms));
    const { checkpoint, as_of_ms } = month.pnl.wallet_sync;
    if (!checkpoint || !as_of_ms || !month.start_ms) return { read_at_ms, month, direct: null, routes: null };
    // A ready balance is stale 120 seconds after its checkpoint. Age
    // the one-minute cache early when half that budget is already gone.
    if (month.pnl.wallet_sync.status === "ready") ageFrom(as_of_ms + 60_000);
    // A missing projection leaves just that source to the ordinary browser path.
    // No archive call on speculative page loads, even when the index is behind.
    const [direct, routes] = await Promise.all([
      pinnedTrades(db, address, checkpoint).catch(() => null),
      indexedMonth(db, address, Number(checkpoint), month.start_ms, as_of_ms).catch(() => null),
    ]);
    return { read_at_ms, month, direct, routes };
  });
}
