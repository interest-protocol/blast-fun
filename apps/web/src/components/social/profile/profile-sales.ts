import { exactDecimal } from "@blast/core/web/exact-amount.ts";
import { SMART_MONEY_PATH, type SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";

type SalesOwner = Readonly<{ callsign: string } | { wallet: string }>;

/** Only read the requested projection. A leaderboard response, or another owner's, must never populate this view. */
export async function profileSales(callsign: string, before: string | null, signal: AbortSignal) {
  return ownerSales({ callsign }, before, signal);
}

/** One wallet’s sales: the same read, by address. The wallet page asks only for addresses no account holds. */
export async function walletSales(wallet: string, before: string | null, signal: AbortSignal) {
  return ownerSales({ wallet }, before, signal);
}

function belongs(owner: SalesOwner, row: Readonly<{ wallet: string | null; callsign: string | null }>) {
  return "callsign" in owner ? row.wallet === null && row.callsign === owner.callsign : row.wallet === owner.wallet && row.callsign === null;
}

async function ownerSales(owner: SalesOwner, before: string | null, signal: AbortSignal) {
  const params = new URLSearchParams({ ...owner, outcome: "all" });
  if (before) params.set("before", before);
  const response = await fetch(SMART_MONEY_PATH + "?" + params, { signal, cache: "no-store" });
  if (!response.ok) throw new Error("Sales unavailable");
  const page: SmartMoneyPage = await response.json();
  if (![...page.wallets, ...page.trades].every(row => belongs(owner, row))
      || page.trades.some(row => row.side !== "sell" || typeof row.profitUsd !== "string"
        || !exactDecimal(row.profitUsd.replace(/^-/, "")) || !Number.isSafeInteger(row.timestampMs)
        || row.timestampMs <= 0 || !Number.isFinite(new Date(row.timestampMs).valueOf()))
      || (page.next && page.next === before)) {
    throw new Error("Unexpected sales response");
  }
  return page;
}
