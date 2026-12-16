import { exactDecimal } from "@blast/core/lib/exact-amount.ts";
import { readCoinCandles, type Candle } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";

const MINUTE = 60_000;

// The candle containing the sale can include prices after it. Exclude it entirely.
export function saleHourEnd(timestampMs: number) {
  return Math.floor(timestampMs / MINUTE) * MINUTE;
}

export function closesBeforeSale(rows: readonly Pick<Candle, "bucketStart" | "close">[], end: number) {
  const from = end - 60 * MINUTE;
  const points = rows.filter(row => row.bucketStart >= from && row.bucketStart + MINUTE <= end)
    .map(row => ({ minute: (row.bucketStart - from) / MINUTE, close: row.close }));
  if (points.length < 2 || points.some(point => !exactDecimal(point.close)?.n)) return null;
  return points;
}

export async function saleHour(coin: string, end: number, signal: AbortSignal) {
  const dependencies = browserMarketDependencies(null, (input, init) => gatedFetch(input, {
    ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
  }));
  const response = await readCoinCandles(coin, { interval: "1m", from: end - 60 * MINUTE, to: end, limit: 60 }, dependencies);
  signal.throwIfAborted();
  if (response.status !== "fresh") throw new Error("Market history unavailable");
  if (response.data.kind === "refused") {
    if (response.data.httpStatus === 404) return null;
    throw new Error("Market history refused");
  }
  return closesBeforeSale(response.data.value.candles, end);
}
