import { shortQty, signPct } from "@blast/core/web/format.ts";

/**
 * What someone is up or down on a position, written one way for the whole app.
 *
 * The coin page's Holders tape and the profile's Positions table ask the same question of the same
 * cost-basis figures (`portfolio/cost-basis.ts`), so they answer it with this function rather than
 * each with its own. A profile that rounds a profit its own way is how two screens come to disagree
 * about one trader's position.
 *
 * **A loss renders in full and in red.** The arcade voice is how we talk, not a reason to hide
 * someone's loss from them (Jose, 2026-12-11): nothing here softens, abbreviates or drops a negative
 * that it would have shown as a gain.
 */
export type Profit = Readonly<{ text: string; direction: "up" | "down" | "flat" }>;

/**
 * The change on what they paid, as a fraction of it. `pnl_multiple` answers it outright; a read that
 * gives only the two amounts answers it from those, and one that gives neither answers it not at all.
 * Nothing here divides by a basis of zero to make a number.
 */
export function profitChange(multiple: string | null, pnlUsd: string | null, basisUsd: string | null): number | null {
  if (multiple !== null) {
    const times = Number(multiple);
    if (Number.isFinite(times) && times >= 0) return times - 1;
  }
  if (pnlUsd === null || basisUsd === null) return null;
  const pnl = Number(pnlUsd);
  const basis = Number(basisUsd);
  if (!Number.isFinite(pnl) || !Number.isFinite(basis) || basis <= 0) return null;
  return pnl / basis;
}

/**
 * The signed percentage a position is up or down, or the multiple once that stops being readable.
 *
 * Past 10x a percentage is not a figure anyone takes in — "+823,045,110%" runs out of any column it
 * is given — so a win that big reads as the multiple a trader says out loud. Unsigned, because a
 * multiple is a count and not a change: the app writes `4.2x` everywhere else, and `+10x` reads as
 * eleven times to anybody who reads the plus. The direction is still carried, by `direction` and the
 * colour drawn from it.
 */
export function positionProfit(multiple: string | null, pnlUsd: string | null, basisUsd: string | null): Profit | null {
  const change = profitChange(multiple, pnlUsd, basisUsd);
  if (change === null) return null;
  const percent = change * 100;
  // A twentieth of a percent either way is not a direction anyone should read a colour from.
  if (Math.abs(percent) < 0.05) return { text: "0%", direction: "flat" };
  const direction = percent > 0 ? "up" : "down";
  const text = change + 1 >= 10 ? `${shortQty(change + 1)}×` : signPct(percent);
  return { text, direction };
}
