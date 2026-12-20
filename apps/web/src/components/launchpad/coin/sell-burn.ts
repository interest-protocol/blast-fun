// A launch's sell burn and what has left its supply, from the launch object
// and the supply inputs the coin page already reads. No new read.

import { bpsPercent } from "@blast/core/lib/bps.ts";
import type { MarketInputs } from "@blast/core/modules/launchpad-contract/v1.ts";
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

type SupplyInputs = Pick<MarketInputs, "currencySupply" | "balance0x0">;

/**
 * Meme atoms already gone: burned from the currency, or held by `0x0`. The curve's pending sell
 * burn is not counted; it is destroyed at migration (see `graduationBurnAtoms`). Null without both.
 */
export function burnedAtoms(initialSupply: bigint | null, inputs: SupplyInputs | null | undefined): bigint | null {
  if (initialSupply === null || !inputs) return null;
  const burned = initialSupply - inputs.currencySupply + inputs.balance0x0;
  return burned > 0n ? burned : 0n;
}

type CurveInputs = Pick<MarketInputs, "memeReserve" | "virtualQuote" | "quoteReserve" | "graduationTarget" | "pendingBurnTotal">;

/**
 * What migration will burn (or send to `0x0`): the pending sell burn so far plus the curve reserve
 * left at the graduation target, rounded up as `deriveLaunchEconomics` rounds `terminalCurveMeme`.
 * The reserve is projected from the curve now along buys alone, so it is an estimate: each later
 * sell adds its burn. Null without the curve's reserves.
 */
export function graduationBurnAtoms(inputs: CurveInputs | null | undefined): bigint | null {
  if (!inputs) return null;
  const { memeReserve, virtualQuote, quoteReserve, graduationTarget, pendingBurnTotal } = inputs;
  if (memeReserve === null || virtualQuote === null || quoteReserve === null || graduationTarget === null) return null;
  const terminal = virtualQuote + graduationTarget;
  if (terminal <= 0n) return null;
  const product = memeReserve * (virtualQuote + quoteReserve);
  return pendingBurnTotal + (product + terminal - 1n) / terminal;
}

/** The launch object's own reserves, for a curve blast-infra has not indexed a trade on yet. */
function launchReserves(launch: LaunchState | null): CurveInputs | null {
  return launch && {
    memeReserve: launch.memeReserve, virtualQuote: launch.virtualQuote, quoteReserve: launch.realQuoteReserve,
    graduationTarget: launch.graduationTarget, pendingBurnTotal: launch.pendingBurn,
  };
}

export type BurnFigures = Readonly<{
  sell: SellBurn | null;
  /** The launch's own supply; null without the launch object (no 1B guess for a difference). */
  supply: bigint | null;
  burned: bigint | null;
  /** Already excluded from live supply. Also included in toBurn when a projection is available. */
  pending?: bigint | null;
  /** What graduation is projected to burn; null once graduated or without reserves. */
  toBurn: bigint | null;
}>;

/** Everything the Tokenomics card says about burning, from the launch object and the market inputs. */
export function burnFigures(
  launch: LaunchState | null,
  supplyInputs: SupplyInputs | null | undefined,
  curveInputs: CurveInputs | null | undefined,
  graduated: boolean,
): BurnFigures {
  const supply = launch?.atomicSupply ?? null;
  const reserves = curveInputs?.memeReserve != null ? curveInputs : launchReserves(launch);
  return {
    sell: sellBurn(launch),
    supply,
    burned: burnedAtoms(supply, supplyInputs),
    pending: graduated ? null : curveInputs?.pendingBurnTotal ?? launch?.pendingBurn ?? null,
    toBurn: graduated ? null : graduationBurnAtoms(reserves),
  };
}

/** Add atoms before formatting. The graduation estimate already contains the pending sell burn. */
export function burnTotal({ supply, burned, pending, toBurn }: BurnFigures) {
  const projection = toBurn !== null && toBurn > (pending ?? 0n);
  const atoms = (burned ?? 0n) + (toBurn ?? pending ?? 0n);
  if (atoms <= 0n || (supply !== null && atoms > supply)) return null;
  return { atoms, projection };
}

/** `part` as a share of `whole`, cut toward zero; a nonzero share under 0.01% never reads as 0%. */
export function supplyShare(part: bigint, whole: bigint): string {
  if (part <= 0n || whole <= 0n) return "0%";
  const bps = (part * 10_000n) / whole;
  return bps === 0n ? "<0.01%" : bpsPercent(bps);
}
