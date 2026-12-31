import { addExact, compareExact, exactAtoms, exactDecimal, exactText, type Exact } from "@blast/core/web/exact-amount.ts";
import type { PersonRow } from "#web/components/blast-ui/blocks/coin/people.ts";
import { executionUsd } from "#web/components/launchpad/chart/last-trade-usd.ts";
import type { ActivityUnits, TradeQuoteUnits } from "#web/components/launchpad/activity/ActivityView.tsx";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { UNKNOWN_PERSON } from "./coin-people.ts";

const ZERO = exactDecimal("0")!;

/**
 * Who traded the most in a coin's latest swaps. Blast has no older ones of a coin launched elsewhere, so nothing is
 * said of what anybody made. A wallet with a swap of unknown worth has no place: its sum would be too low.
 */
export function recentTraders(swaps: readonly ActivityRow[], units: ActivityUnits, quotes?: ReadonlyMap<string, TradeQuoteUnits>): readonly PersonRow[] {
  const wallets = new Map<string, { bought: Exact; sold: Exact; trades: number }>(), unpriced = new Set<string>();
  for (const { actor, kind, position, volumeUsd, amounts } of swaps) {
    if (!actor || (kind !== "venue_buy" && kind !== "venue_sell")) continue;
    const { quoteType, quoteDecimals } = quotes?.get(position) ?? units;
    const usd = exactDecimal(executionUsd(volumeUsd, quoteType, exactAtoms(amounts.quote, quoteDecimals)));
    if (!usd || usd.n <= 0n) { unpriced.add(actor); continue; }
    const side = kind === "venue_buy" ? "bought" : "sold", held = wallets.get(actor) ?? { bought: ZERO, sold: ZERO, trades: 0 };
    wallets.set(actor, { ...held, [side]: addExact(held[side], usd), trades: held.trades + 1 });
  }
  return [...wallets].filter(([wallet]) => !unpriced.has(wallet))
    .map(([wallet, sums]) => ({ wallet, ...sums, volume: addExact(sums.bought, sums.sold) }))
    .sort((a, b) => compareExact(b.volume, a.volume))
    .map(({ wallet, bought, sold, volume, trades }, i) => ({
      ...UNKNOWN_PERSON, key: wallet, wallet, rank: i + 1, profile: null, tags: [],
      boughtUsd: exactText(bought), soldUsd: exactText(sold), namedFrom: "never", recent: { volumeUsd: exactText(volume), trades },
    }));
}
