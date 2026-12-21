import { ACTIVITY_CURSOR_PATTERN } from "@blast/core/web/contracts/activity.ts";
import { z } from "zod";
import { walletTradesSchema } from "@blast/core/web/contracts/wallet-trades.ts";
import { routedHistorySchema } from "@blast/core/web/contracts/routed-trades.ts";
import { intervalFor } from "./wallet-interval.ts";
import type { HistoryPage } from "./wallet-trades.ts";

export type ReceiptSeed = Readonly<{
  direct: z.infer<typeof walletTradesSchema> | null;
  routes: HistoryPage | null;
}>;

const indexed = z.strictObject({
  address: routedHistorySchema.shape.address,
  through: routedHistorySchema.shape.through,
  after_ms: z.number().int().nonnegative(),
  trades: z.array(routedHistorySchema.shape.trades.element).max(3600),
});

function validCursor(next: string | null, address: string, cut: string, end: number) {
  if (next === null) return true;
  const prefix = [address, cut, cut, ""].join(".");
  if (!next.startsWith(prefix)) return false;
  const match = ACTIVITY_CURSOR_PATTERN.exec(next.slice(prefix.length));
  return !!match && Number(match[1]) <= end && BigInt(match[2]!) <= BigInt(cut) &&
    match.slice(3).every(slot => Number(slot) <= 4294967295);
}

function routeSeed(value: unknown, address: string, cut: string, start: number, end: number): HistoryPage | null {
  const page = indexed.safeParse(value).data;
  if (!page || page.address !== address || String(page.through) !== cut || page.after_ms > start) return null;
  let previous = page.through;
  let time = end;
  const seen = new Set<string>();
  for (const trade of page.trades) {
    const ms = Date.parse(trade.timestamp);
    if (trade.checkpoint === previous && ms !== time) return null;
    if (trade.payer !== address || trade.checkpoint > previous || !(ms > start && ms <= time) || seen.has(trade.digest)) return null;
    previous = trade.checkpoint;
    time = ms;
    seen.add(trade.digest);
  }
  return { scope: "single_router_history", address, through: page.through, trades: page.trades,
    next: null, skipped: 0, beforeMs: page.after_ms, indexedPages: 1 };
}

/** Only an exact public month can supply the initial receipt queries. Drop a bad side independently. */
export function parseWalletSnapshot(raw: unknown, address: string, now: number) {
  const snapshot = z.strictObject({
    read_at_ms: z.number().int().positive(),
    month: intervalFor(address, "1m"),
    direct: z.unknown(),
    routes: z.unknown(),
  }).safeParse(raw).data;
  if (!snapshot || now - snapshot.read_at_ms >= 60_000 || snapshot.read_at_ms > now + 1_000) return;
  const { month, read_at_ms } = snapshot;
  const { checkpoint, as_of_ms } = month.pnl.wallet_sync;
  if (!checkpoint || !as_of_ms || month.start_ms !== as_of_ms - 30 * 86_400_000) return;
  if (month.pnl.wallet_sync.status === "ready" && now - as_of_ms >= 120_000) return;
  const direct = walletTradesSchema.safeParse(snapshot.direct).data;
  const receipts: ReceiptSeed = {
    direct: direct?.address === address && direct.market_through === checkpoint && direct.receipts_through === checkpoint &&
      validCursor(direct.next, address, checkpoint, as_of_ms) ? direct : null,
    routes: routeSeed(snapshot.routes, address, checkpoint, month.start_ms, as_of_ms),
  };
  return { month, readAt: Math.min(read_at_ms, now), receipts };
}
