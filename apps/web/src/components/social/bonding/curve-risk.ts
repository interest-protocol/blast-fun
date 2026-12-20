import { deriveLaunchEconomics } from "@interest-protocol/blast-sdk/launchpad";
import { atLeastPow10, divideExact, exactAtoms, exactText, groupedExact, numShortExact, shortFloorExact } from "@blast/core/lib/exact-amount.ts";
import { significantPrice } from "#web/components/launchpad/format.ts";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import type { CurveRead } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { LAUNCH_CURVE_SHAPE, LAUNCH_DEAD_ADDRESS } from "@blast/core/modules/social/launch/model.ts";
import type { CoinRiskFact, RiskState } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import { supplyShare, type BurnFigures } from "#web/components/launchpad/coin/sell-burn.ts";

type Allocation = Readonly<{ id: string; name: string; address?: string; vested?: boolean; tokens: string; quote: string }>;
export type CurveRisk = Readonly<{
  incomplete: boolean;
  gap?: CoinRiskFact;
  prices?: Readonly<{ end: string; open: string }>;
  warning?: CoinRiskFact;
  facts: readonly CoinRiskFact[];
  allocations: readonly Allocation[];
  remaining?: string;
  exact?: Readonly<Record<"virtual" | "raised" | "target", string | undefined>>;
  virtual: string;
  raised: string;
  target: string;
  quote: string;
}>;

type CurveInput = Readonly<{
  plan: CurveRead["plan"] | null;
  memeDecimals: number | null;
  quoteDecimals: number | null;
  economics: CurveRead["economics"];
  virtual: bigint | null;
  target: bigint | null;
  raised: bigint | null;
  burns: BurnFigures;
  quote: string;
  amount: (n: bigint) => string;
  launcher: string | null;
}>;

/** Hundredths of a multiple. Keep the two-place detail until the number needs a suffix. */
function multiple(hundredths: bigint) {
  const ratio = { n: hundredths, scale: 2 };
  return atLeastPow10(ratio, 4) ? shortFloorExact(ratio) : groupedExact(ratio, 2);
}

/** Compare like units. A new coin with its first tiny buy must not trigger a verdict. */
export function shapeCheck(virtual: bigint, target: bigint): CoinRiskFact | null {
  if (virtual <= 0n || target <= 0n) return null;
  const actual = virtual * BigInt(LAUNCH_CURVE_SHAPE.raise);
  const normal = target * BigInt(LAUNCH_CURVE_SHAPE.virtual);
  const [big, small] = actual >= normal ? [actual, normal] : [normal, actual];
  const state = big >= small * 20n ? "extreme" : big >= small * 5n ? "risk" : big >= small * 2n ? "watch" : undefined;
  const value = multiple(big * 100n / small) + "×";
  return { label: "Virtual liquidity", value: actual >= normal ? value + " default" : "1/" + value.slice(0, -1) + " default", state };
}

function allocation(name: string, tokens: bigint, quote: bigint): Allocation {
  return { id: name, name, tokens: bpsPercent(tokens), quote: bpsPercent(quote) };
}

const keyOf = (address: string) => address.toLowerCase().replace(/^0x0*/, "0x");

function recipientName(key: string, address: string, launcher: string | null) {
  if (key === "0x") return "0x0";
  if (key === keyOf(LAUNCH_DEAD_ADDRESS)) return "0xdead";
  return launcher && key === keyOf(launcher) ? "Dev" : shortAddress(address);
}

/** Combine split payouts by address. Keep the automatic remainder separate from wallets and burns. */
function payouts(plan: CurveRead["plan"], launcher: string | null) {
  const allocations: Allocation[] = [
    allocation("Curve", plan.curveMemeBps, 0n),
    allocation("Pool", plan.lpMemeBps, plan.lpQuoteBps),
    allocation("Blast", plan.protocolMemeBps, plan.protocolQuoteBps),
  ];
  const byWallet = new Map<string, bigint>();
  let total = 0n;
  let largest = 0n;
  for (const { recipient, memeBps, quoteBps } of plan.recipients) {
    const address = recipient.destination;
    const key = keyOf(address);
    const name = recipientName(key, address, launcher);
    const id = key + "-" + allocations.length;
    allocations.push({ ...allocation(name, memeBps, quoteBps), id, address, vested: recipient.vestingTerms !== null });
    if (key === keyOf(LAUNCH_DEAD_ADDRESS) || key === "0x") continue;
    total += memeBps;
    const combined = (byWallet.get(key) ?? 0n) + memeBps;
    byWallet.set(key, combined);
    if (combined > largest) largest = combined;
  }
  return { allocations, facts: payoutFacts(plan.lpQuoteBps, largest, total) };
}

function poolBand(pool: bigint): RiskState | undefined {
  if (pool < 5_000n) return "extreme";
  if (pool < 7_500n) return "risk";
  return pool < 9_000n ? "watch" : undefined;
}

function walletBand(largest: bigint): RiskState | undefined {
  if (largest >= 5_000n) return "extreme";
  if (largest > 1_000n) return "risk";
  return largest >= 500n ? "watch" : undefined;
}

function payoutFacts(pool: bigint, largest: bigint, total: bigint): CoinRiskFact[] {
  const facts: CoinRiskFact[] = [{ label: "Raise to pool", value: bpsPercent(pool),
    state: poolBand(pool) }];
  if (largest > 0n) facts.push({ label: "To one wallet", value: bpsPercent(largest),
    state: walletBand(largest) });
  if (total > largest) facts.push({ label: "All recipients", value: bpsPercent(total),
    state: total >= 5_000n ? "risk" : total >= 2_500n ? "watch" : undefined });
  return facts;
}

function launchEconomics({ economics, plan, virtual, target, burns }: CurveInput) {
  if (economics) return economics;
  if (!plan || !virtual || !target || !burns.supply) return null;
  try {
    return deriveLaunchEconomics({ atomicSupply: burns.supply, allocationPlan: plan, virtualQuote: virtual, graduationTarget: target });
  } catch {
    return null;
  }
}

function pricePair(input: CurveInput, terms: NonNullable<CurveRead["economics"]>, terminal: bigint) {
  const { memeDecimals, quoteDecimals } = input;
  if (memeDecimals === null || quoteDecimals === null) return undefined;
  const price = (q: bigint, tokens: bigint) => {
    const ratio = divideExact({ n: q, scale: quoteDecimals }, { n: tokens, scale: memeDecimals });
    return ratio ? significantPrice(exactText(ratio), 5) : "—";
  };
  return { end: price(terminal, terms.terminalCurveMeme), open: price(terms.liquidityQuote, terms.liquidityMeme) };
}

/** Compare quote per token directly, before rounding prices or supply valuations. */
function graduation(input: CurveInput) {
  const terms = launchEconomics(input);
  if (!terms || !input.target || !input.virtual) return null;
  const terminal = input.virtual + input.target;
  const end = terminal * terms.liquidityMeme;
  const open = terms.liquidityQuote * terms.terminalCurveMeme;
  if (end <= 0n || open <= 0n) return null;
  const drop = (end - open) * 10_000n / end;
  const gap: CoinRiskFact = { label: "Est. pool vs curve", value: (drop < 0n ? "+" : "") + bpsPercent(-drop),
    state: drop >= 9_000n ? "extreme" : drop >= 5_000n ? "risk" : drop >= 2_500n ? "watch" : undefined };
  return { gap, prices: pricePair(input, terms, terminal) };
}

function burnFacts({ sell, supply, toBurn, burned }: BurnFigures) {
  const facts: CoinRiskFact[] = [];
  if (sell?.active) facts.push({ label: "Sell burn", value: sell.rate });
  if (supply && toBurn !== null) facts.push({ label: "Est. grad. burn", value: supplyShare(toBurn, supply) });
  if (supply && burned !== null && burned > 0n) facts.push({ label: "Burned so far", value: supplyShare(burned, supply) });
  return facts;
}

function reserveFacts({ virtual, target, raised }: CurveInput) {
  const facts: CoinRiskFact[] = [];
  const shape = virtual && target ? shapeCheck(virtual, target) : null;
  if (shape) facts.push(shape);
  if (virtual && raised && raised > 0n) {
    const ratio = virtual * 100n / raised;
    facts.push({ label: "Virtual ÷ raised", value: ratio ? multiple(ratio) + "×" : "<0.01×" });
  }
  return facts;
}

export function curveRisk(input: CurveInput): CurveRisk {
  const { plan, launcher, virtual, target, raised, quote, amount } = input;
  const { allocations, facts: split } = plan ? payouts(plan, launcher) : { allocations: [], facts: [] };
  const estimate = graduation(input);
  const facts = [...reserveFacts(input), ...(estimate ? [estimate.gap] : []), ...split, ...burnFacts(input.burns)];
  const severity: RiskState[] = ["extreme", "risk", "watch"];
  const warning = severity.map(level => facts.find(fact => fact.state === level)).find(Boolean);
  const display = (n: bigint | null, filling = false) => {
    const value = exactAtoms(n, input.quoteDecimals);
    if (!value || n === null) return "—";
    if (!atLeastPow10(value, 3)) return amount(n);
    return filling ? shortFloorExact(value) : numShortExact(value);
  };
  const full = (n: bigint | null) => {
    const value = exactAtoms(n, input.quoteDecimals);
    return value ? groupedExact(value, value.scale) : undefined;
  };
  const filling = raised !== null && target !== null && raised < target;
  const goal = display(target);
  const collected = display(raised, filling);
  // Two close amounts can still print alike. Never imply that the target has been reached.
  const remaining = filling && collected === goal && goal !== "—" ? display(target - raised) : undefined;
  return { incomplete: !plan || !estimate, warning, prices: estimate?.prices, gap: estimate?.gap, facts, allocations,
    quote, virtual: display(virtual), raised: collected, target: goal, remaining,
    exact: { virtual: full(virtual), raised: full(raised), target: full(target) } };
}
