import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { walletIntervalSchema, type WalletInterval } from "@blast/core/modules/social/contracts/wallet-research.ts";
import type { WalletTrades } from "@blast/core/modules/social/contracts/wallet-trades.ts";
import type { RoutedReceipt, RoutedHistory } from "@blast/core/modules/social/contracts/routed-trades.ts";
import { createReadCache } from "../read-cache.ts";
import { walletInterval } from "./pnl-period.ts";
import { pinnedTrades } from "./wallet-trades.ts";
import { indexedMonth, indexedRecent } from "./indexed-month.ts";

type Snapshot = Readonly<{
  read_at_ms: number;
  month: WalletInterval;
  direct: WalletTrades | null;
  routes: RoutedHistory | { address: string; through: number; after_ms: number; trades: RoutedReceipt[] } | null;
}>;

/** Public chain data only. Attribution, viewer state and present balances never share this cache. */
export function walletSnapshotReader(chain: () => ReadableDatabase, now: () => number, recent = false) {
  const cache = createReadCache<Snapshot>(60_000, 8, now);
  return (address: string) => cache.read(address, async (ageFrom) => {
    const read_at_ms = now();
    const db = chain();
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
      (recent ? indexedRecent(db, address, Number(checkpoint), as_of_ms)
        : indexedMonth(db, address, Number(checkpoint), month.start_ms, as_of_ms)).catch(() => null),
    ]);
    return { read_at_ms, month, direct, routes };
  });
}
