import { ACTIVITY_CURSOR_PATTERN } from "@blast/core/web/contracts/activity.ts";
import type { WalletInterval } from "@blast/core/web/contracts/wallet-research.ts";
import { z } from "@blast/core/lib/zod.ts";
import { walletTradesSchema } from "@blast/core/web/contracts/wallet-trades.ts";
import { WINDOW_EVENTS, routedHistorySchema } from "@blast/core/web/contracts/routed-trades.ts";
import { intervalFor } from "./wallet-interval.ts";
import type { HistoryPage } from "./wallet-trades.ts";
import { parseSocialResponse } from "#web/components/social/social-api.ts";

export type ReceiptSeed = Readonly<{
  direct: z.infer<typeof walletTradesSchema> | null;
  routes: HistoryPage | null;
}>;

function validCursor(next: string | null, address: string, cut: string, end: number) {
  if (next === null) return true;
  const prefix = [address, cut, cut, ""].join(".");
  if (!next.startsWith(prefix)) return false;
  const match = ACTIVITY_CURSOR_PATTERN.exec(next.slice(prefix.length));
  return !!match && Number(match[1]) <= end && BigInt(match[2]!) <= BigInt(cut) &&
    match.slice(3).every(slot => Number(slot) <= 4294967295);
}

function routeSeed(value: unknown, address: string, cut: string, end: number): HistoryPage | null {
  const page = parseSocialResponse(routedHistorySchema, value)?.data;
  if (!page || page.address !== address || String(page.through) !== cut || page.skipped || page.trades.length > WINDOW_EVENTS) return null;
  let previous = page.through;
  let time = end;
  const seen = new Set<string>();
  for (const trade of page.trades) {
    const ms = Date.parse(trade.timestamp);
    if (trade.checkpoint === previous && ms !== time) return null;
    if (trade.payer !== address || trade.checkpoint > previous || !(ms > 0 && ms <= time) || seen.has(trade.digest)) return null;
    previous = trade.checkpoint;
    time = ms;
    seen.add(trade.digest);
  }
  if (page.next !== null) {
    const lower = Number(page.next.split(".")[1]);
    if (!Number.isSafeInteger(lower) || lower <= 0 || lower >= previous || page.next !== address + "." + lower) return null;
  }
  return page;
}

/** A prepared route can sit in the browser longer than the public read is valid. */
export function freshWalletRead(readAt: number, now: number, sync: WalletInterval["pnl"]["wallet_sync"]) {
  if (now - readAt >= 60_000 || readAt > now + 1_000) return false;
  return sync.status !== "ready" || (sync.as_of_ms !== null && now - sync.as_of_ms < 120_000);
}

/** Only an exact public month can supply the initial receipt queries. Drop a bad side independently. */
export function parseWalletSnapshot(raw: unknown, address: string, now: number) {
  const snapshot = parseSocialResponse(z.strictObject({
    read_at_ms: z.number().int().positive(),
    month: intervalFor(address, "1m"),
    direct: z.unknown(),
    routes: z.unknown(),
  }), raw)?.data;
  if (!snapshot) return;
  const { month, read_at_ms } = snapshot;
  const { checkpoint, as_of_ms } = month.pnl.wallet_sync;
  if (!checkpoint || !as_of_ms || month.start_ms !== as_of_ms - 30 * 86_400_000) return;
  if (!freshWalletRead(read_at_ms, now, month.pnl.wallet_sync)) return;
  const direct = parseSocialResponse(walletTradesSchema, snapshot.direct)?.data;
  const receipts: ReceiptSeed = {
    direct: direct?.address === address && direct.market_through === checkpoint && direct.receipts_through === checkpoint &&
      validCursor(direct.next, address, checkpoint, as_of_ms) ? direct : null,
    routes: routeSeed(snapshot.routes, address, checkpoint, as_of_ms),
  };
  return { month, readAt: Math.min(read_at_ms, now), receipts };
}
