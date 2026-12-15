/** All amounts use the campaign payment coin's smallest unit. */
export type Budget = Readonly<{
  minimum: bigint;
  liquidity: bigint;
  trading: bigint;
  serviceFee: bigint;
}>;

export function funding(budget: Budget, raised: bigint) {
  const { minimum, liquidity, trading, serviceFee } = budget;
  const target = liquidity + trading + serviceFee;
  if (liquidity <= 0n || trading < 0n || serviceFee < 0n || minimum <= 0n || minimum > target ||
      target >= 1n << 64n || raised < 0n || raised > target) throw new RangeError("Invalid campaign balance");
  const remaining = target - raised;
  return {
    target,
    remaining,
    minimum: remaining < minimum ? remaining : minimum,
    percent: Number(raised * 10_000n / target) / 100,
    funded: remaining === 0n,
  };
}

export function contribute(budget: Budget, raised: bigint, amount: bigint): bigint {
  const { remaining, minimum, funded } = funding(budget, raised);
  if (funded || amount < minimum || amount > remaining) throw new RangeError("Invalid donation");
  return raised + amount;
}

/** Release only independently checked campaign snapshots. Never use URL or wallet supplied recipients. */
export type CampaignBinding = Readonly<{
  launchId: string;
  meme: string;
  packageId: string;
  vaultId: string;
  campaignId: string;
  registryId: string;
  payment: Readonly<{ type: string; symbol: string; decimals: number }>;
  budget: Budget;
  quoteToken: string;
  worker: string;
  verifier: string;
  treasury: string;
}>;

export const releasedCampaigns: readonly CampaignBinding[] = Object.freeze([]);

export type CampaignStatus =
  | { state: "funding" | "funded" | "dispatched"; raised: string }
  | { state: "settled"; raised: string; token: string; pool: string; evidence: string };

/** Compare the display units and economic terms across separately deployed web and API builds. */
export function campaignTermsKey({ payment, budget, quoteToken, worker, verifier, treasury }: CampaignBinding) {
  return JSON.stringify([
    payment.type, payment.symbol, payment.decimals, String(budget.minimum), String(budget.liquidity),
    String(budget.trading), String(budget.serviceFee), quoteToken, worker, verifier, treasury,
  ]);
}
