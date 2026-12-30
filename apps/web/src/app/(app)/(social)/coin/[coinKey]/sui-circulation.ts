import { exactNumber, unitsAt } from "@blast/core/web/exact-amount.ts";

// Sui's published monthly circulation, documented at https://www.sui.io/token-schedule.
// Only the server contacts the feed. A stale cache entry across a month boundary is not a current supply.
const CURRENT_MONTH = "https://sui-circulation.suiexplorer.com/api/current_month_sui_circulation";
const TOTAL_SUI = 10_000_000_000;

export async function readSuiCirculation() {
  try {
    const response = await fetch(CURRENT_MONTH, { next: { revalidate: 60 }, signal: AbortSignal.timeout(1500) });
    if (!response.ok) return null;
    const { year, month, circulatingSupplyValue: coins, circulatingSupplyPercentage: share } = await response.json();
    const now = new Date();
    if (year !== now.getUTCFullYear() || month !== now.getUTCMonth() + 1) return null;
    if (!Number.isFinite(coins) || coins <= 0 || coins > TOTAL_SUI) return null;
    if (!Number.isFinite(share) || Math.abs(coins / TOTAL_SUI - share) > 1e-8) return null;
    const amount = exactNumber(coins);
    if (!amount) return null;
    const atoms = unitsAt(amount, 9, "floor");
    return atoms > 0n ? { atoms: atoms.toString(), expiresAt: Date.UTC(year, month, 1) } : null;
  } catch {
    return null;
  }
}
