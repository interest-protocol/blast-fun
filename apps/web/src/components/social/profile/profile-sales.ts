import { exactDecimal } from "@blast/core/web/exact-amount.ts";
import { SMART_MONEY_PATH, type SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";

/** Only read the callsign projection. A wallet or leaderboard response must never populate this view. */
export async function profileSales(callsign: string, before: string | null, signal: AbortSignal) {
  const params = new URLSearchParams({ callsign, outcome: "all" });
  if (before) params.set("before", before);
  const response = await fetch(SMART_MONEY_PATH + "?" + params, { signal, cache: "no-store" });
  if (!response.ok) throw new Error("Sales unavailable");
  const page: SmartMoneyPage = await response.json();
  if (![...page.wallets, ...page.trades].every(row => row.wallet === null && row.callsign === callsign)
      || page.trades.some(row => row.side !== "sell" || typeof row.profitUsd !== "string"
        || !exactDecimal(row.profitUsd.replace(/^-/, "")) || !Number.isSafeInteger(row.timestampMs)
        || row.timestampMs <= 0 || !Number.isFinite(new Date(row.timestampMs).valueOf()))
      || (page.next && page.next === before)) {
    throw new Error("Unexpected sales response");
  }
  return page;
}
