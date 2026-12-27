/* The limits that sold since the trader last had this page open. The time of that visit is kept on this device, per wallet. */
import { tradedAt, type Order } from "#web/components/launchpad/trade/orders/order-history.ts";

const keyOf = (address: string) => `blast.portfolio.seen.${address}`;

/** Null on a first visit, or where nothing can be kept. */
export function lastSeen(address: string): number | null {
  try {
    return Number(window.localStorage.getItem(keyOf(address))) || null;
  } catch {
    return null;
  }
}

export function keepSeen(address: string, now: number): void {
  try {
    window.localStorage.setItem(keyOf(address), String(now));
  } catch { /* A browser that keeps nothing tells nothing either. */ }
}

/** Sales that filled between the last visit and this one, the newest first. */
export function soldBetween(orders: readonly Order[], since: number | null, opened: number): readonly Order[] {
  if (since === null) return [];
  return orders.filter((order) => {
    const at = tradedAt(order);
    return !order.buy && order.received > 0n && at !== null && at > since && at <= opened;
  }).sort((a, b) => tradedAt(b)! - tradedAt(a)!);
}
