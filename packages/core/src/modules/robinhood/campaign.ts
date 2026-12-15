/** Unpublished pilot terms. All amounts are Sui USDC atoms. */
export const USDC = 1_000_000n;
export const PILOT = Object.freeze({
  coin: 100n * USDC,
  weth: 100n * USDC,
  inventory: 100n * USDC,
  service: 25n * USDC,
});
export const TARGET = PILOT.coin + PILOT.weth + PILOT.inventory + PILOT.service;

export function funding(raised: bigint) {
  if (raised < 0n || raised > TARGET) throw new RangeError("Invalid campaign balance");
  const remaining = TARGET - raised;
  return {
    remaining,
    minimum: remaining < USDC ? remaining : USDC,
    percent: Number(raised * 10_000n / TARGET) / 100,
    funded: remaining === 0n,
  };
}

/** Never silently change what a donor agreed to spend, even on a competing last deposit. */
export function contribute(raised: bigint, amount: bigint): bigint {
  const { remaining, minimum, funded } = funding(raised);
  if (funded || amount < minimum || amount > remaining) throw new RangeError("Invalid donation");
  return raised + amount;
}

/** A release pins both the original package and exact shared object for each market.
 * Never accept a donation destination from a URL, wallet payload or API response.
 */
export type CampaignBinding = Readonly<{
  launchId: string;
  meme: string;
  packageId: string;
  vaultId: string;
  campaignId: string;
}>;

export const releasedCampaigns: readonly CampaignBinding[] = Object.freeze([]);

export type CampaignStatus =
  | { state: "funding" | "funded"; raised: string }
  | { state: "settled"; raised: string; token: string; pool: string; evidence: string };
