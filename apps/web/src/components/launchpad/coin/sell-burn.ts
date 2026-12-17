// A launch's sell burn and what has left its supply, from the launch object
// and the supply inputs the coin page already reads. No new read.

import { bpsPercent } from "@blast/core/lib/bps.ts";
import type { LaunchState } from "@interest-protocol/blast-sdk/launchpad";

/**
 * The creator's sell burn: `bps` of each curve sell (after the Meme fee) joins
 * the pending burn, which leaves the live supply at once and is destroyed at
 * migration. Once the curve fills (MigrationReady) it takes no more sells, and
 * venue sells after graduation burn nothing, so `active` is false from then on. Null when the node was not read or the launch
 * set no burn. Pass the launch object the page read (`page.fresh.launch`).
 */
export type SellBurn = Readonly<{ bps: bigint; rate: string; active: boolean }>;

export function sellBurn(launch: Pick<LaunchState, "sellBurnBps" | "lifecycle"> | null): SellBurn | null {
  if (!launch || launch.sellBurnBps <= 0n) return null;
  const { sellBurnBps, lifecycle } = launch;
  return { bps: sellBurnBps, rate: bpsPercent(sellBurnBps), active: lifecycle === "Live" || lifecycle === "OpeningRound" };
}

/** Meme atoms out of the live supply: the initial supply less what circulates. Null without both. */
export function burnedAtoms(initialSupply: bigint | null, liveSupply: bigint | null): bigint | null {
  if (initialSupply === null || liveSupply === null) return null;
  const burned = initialSupply - liveSupply;
  return burned > 0n ? burned : 0n;
}

/** `part` as a share of `whole`, cut toward zero; a nonzero share under 0.01% never reads as 0%. */
export function supplyShare(part: bigint, whole: bigint): string {
  if (part <= 0n || whole <= 0n) return "0%";
  const bps = (part * 10_000n) / whole;
  return bps === 0n ? "<0.01%" : bpsPercent(bps);
}
