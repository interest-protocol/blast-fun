import { deriveLaunchEconomics } from "@interest-protocol/blast-sdk/launchpad";
import { atLeastPow10, divideExact, exactAtoms, exactDecimal, exactText, groupedExact, multiplyExact, numShortExact, shortFloorExact } from "@blast/core/lib/exact-amount.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import type { CurveRead } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { LAUNCH_CURVE_SHAPE, LAUNCH_DEAD_ADDRESS } from "@blast/core/modules/social/launch/model.ts";
import type { CoinRiskFact, RiskState } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import { burnTotal, supplyShare, type BurnFigures } from "#web/components/launchpad/coin/sell-burn.ts";

type Allocation = Readonly<{ id: string; name: string; address?: string; vested?: boolean; tokens: string; quote: string }>;
export type CurveRisk = Readonly<{
  incomplete: boolean;
  gap?: CoinRiskFact;
  start?: CoinRiskFact;
  caps?: Readonly<{ end: string; open: string; change: CoinRiskFact }>;
  warning?: CoinRiskFact;
  facts: readonly CoinRiskFact[];
  burns: readonly CoinRiskFact[];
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
  quoteUsd?: string | null;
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

export const START_AMOUNT_NOTE = "Sets the starting price. Doesn’t count toward the goal.";

/** Compare like units. A new coin with its first tiny buy must not trigger a verdict. */
export function shapeCheck(virtual: bigint, target: bigint): CoinRiskFact | null {
  if (virtual <= 0n || target <= 0n) return null;
  const actual = virtual * BigInt(LAUNCH_CURVE_SHAPE.raise);
  const normal = target * BigInt(LAUNCH_CURVE_SHAPE.virtual);
  const [big, small] = actual >= normal ? [actual, normal] : [normal, actual];
  const state = big >= small * 20n ? "extreme" : big >= small * 5n ? "risk" : big >= small * 2n ? "watch" : undefined;
  // With the goal and coins for sale held fixed, the opening price scales
  // directly with virtualQuote. Keep the symmetric bands above for grading.
  const change = (big - small) * 10_000n / normal;
  const percent = change >= 1_000_000n ? shortFloorExact({ n: change, scale: 2 }) + "%" : bpsPercent(change);
  const value = change === 0n ? (actual === normal ? "Default" : "Near default")
    : percent + (actual > normal ? " above default" : " below default");
  return { label: "Starting price", value, state };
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
  let allocated = plan.curveMemeBps + plan.lpMemeBps + plan.protocolMemeBps;
  let funds = 0n;
  let burnedFunds = 0n;
  let largest = 0n;
  for (const { recipient, memeBps, quoteBps } of plan.recipients) {
    allocated += memeBps;
    const address = recipient.destination;
    const key = keyOf(address);
    const name = recipientName(key, address, launcher);
    const id = key + "-" + allocations.length;
    allocations.push({ ...allocation(name, memeBps, quoteBps), id, address, vested: recipient.vestingTerms !== null });
    if (key === keyOf(LAUNCH_DEAD_ADDRESS) || key === "0x") {
      burnedFunds += quoteBps;
      continue;
    }
    funds += quoteBps;
    total += memeBps;
    const combined = (byWallet.get(key) ?? 0n) + memeBps;
    byWallet.set(key, combined);
    if (combined > largest) largest = combined;
  }
  const complete = allocated === 10_000n && plan.lpQuoteBps + plan.protocolQuoteBps + funds + burnedFunds === 10_000n;
  const facts = payoutFacts(plan, { largest, total, funds, burnedFunds });
  return { allocations, facts, complete };
}

function poolBand(pool: bigint): RiskState | undefined {
  if (pool < 5_000n) return "extreme";
  if (pool < 7_500n) return "risk";
  return pool < 9_000n ? "watch" : undefined;
}

function walletBand(largest: bigint): RiskState {
  if (largest >= 5_000n) return "extreme";
  if (largest > 1_000n) return "risk";
  return "watch";
}

type Payouts = Readonly<{ largest: bigint; total: bigint; funds: bigint; burnedFunds: bigint }>;

function payoutFacts(plan: CurveRead["plan"], { largest, total, funds, burnedFunds }: Payouts): CoinRiskFact[] {
  const { lpQuoteBps: pool, protocolQuoteBps: blast } = plan;
  const facts: CoinRiskFact[] = [
    { label: "Funds to pool", value: bpsPercent(pool), state: poolBand(pool) },
    { label: "Blast fee", value: bpsPercent(blast) },
  ];
  // Planned wallet transfers count even before the recipients appear in the holder list.
  if (funds > 0n) facts.push({ label: "Funds to wallets", value: bpsPercent(funds), state: "watch" });
  if (burnedFunds > 0n) facts.push({ label: "Funds sent to burn", value: bpsPercent(burnedFunds), state: "watch" });
  if (largest > 0n) facts.push({ label: "Supply to one wallet", value: bpsPercent(largest),
    state: walletBand(largest) });
  if (total > largest) facts.push({ label: "Supply to wallets", value: bpsPercent(total),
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

function projectedReserve({ pending, toBurn }: BurnFigures) {
  return pending != null && toBurn !== null && toBurn > pending ? toBurn - pending : null;
}

/** Pending burns are already out of live supply. Only the remaining reserve leaves at graduation. */
function graduationCaps(input: CurveInput, terms: NonNullable<CurveRead["economics"]>, terminal: bigint, reserve: bigint | null) {
  const { supply, burned, pending } = input.burns;
  const { quoteDecimals } = input;
  const rate = exactDecimal(input.quoteUsd);
  if (!rate?.n || quoteDecimals === null || !supply || burned === null || pending == null || reserve === null) return;
  const live = supply - burned - pending;
  if (live <= reserve) return;
  // Token atoms cancel between circulating supply and the pool's token reserve.
  const cap = (quote: bigint, tokens: bigint, circulating: bigint) => {
    const usd = multiplyExact(rate, { n: quote * circulating, scale: quoteDecimals });
    const value = divideExact(usd, { n: tokens, scale: 0 });
    return value ? readableUsd(exactText(value)) : "—";
  };
  const before = terminal * live * terms.liquidityMeme;
  const after = terms.liquidityQuote * (live - reserve) * reserve;
  const delta = (after - before) * 10_000n / before;
  return {
    end: cap(terminal, reserve, live),
    open: cap(terms.liquidityQuote, terms.liquidityMeme, live - reserve),
    change: { label: "Est. market cap change", value: (delta > 0n ? "+" : "") + bpsPercent(delta), decrease: delta < 0n },
  };
}

/** Compare quote per token directly, before rounding prices or supply valuations. */
function graduation(input: CurveInput) {
  const terms = launchEconomics(input);
  if (!terms || !input.target || !input.virtual) return null;
  const terminal = input.virtual + input.target;
  const end = terminal * terms.liquidityMeme;
  const reserve = projectedReserve(input.burns);
  const open = terms.liquidityQuote * (reserve ?? terms.terminalCurveMeme);
  if (end <= 0n || open <= 0n) return null;
  const drop = (end - open) * 10_000n / end;
  const gap: CoinRiskFact = { label: "Est. price change", value: (drop < 0n ? "+" : "") + bpsPercent(-drop),
    decrease: drop > 0n,
    // A lower opening price does not mean someone took the difference. Wallet payouts
    // are graded separately. Keep the safeguards for severe price drops.
    state: drop >= 9_000n ? "extreme" : drop >= 5_000n ? "risk" : undefined };
  return { gap, caps: graduationCaps(input, terms, terminal, reserve) };
}

function burnFacts(burns: BurnFigures) {
  const { sell, supply } = burns;
  const total = burnTotal(burns);
  const facts: CoinRiskFact[] = [];
  if (sell?.active) facts.push({ label: "Burn per sale", value: sell.rate });
  if (supply && total) {
    const share = supplyShare(total.atoms, supply);
    facts.push({ label: "Burned", value: total.projection ? `${share} est. at graduation` : share });
  }
  return facts;
}

export function curveRisk(input: CurveInput): CurveRisk {
  const { plan, launcher, virtual, target, raised, quote, amount } = input;
  const { allocations, facts: split, complete } = plan ? payouts(plan, launcher) : { allocations: [], facts: [], complete: false };
  const estimate = graduation(input);
  const start = virtual && target ? shapeCheck(virtual, target) : null;
  // A routine pricing setting belongs in the details. A flagged one must
  // still reach every verdict, even if the graduation estimate is missing.
  const burns = burnFacts(input.burns);
  const facts = [...split, ...(start?.state ? [start] : []), ...(estimate ? [estimate.gap] : []), ...burns];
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
  return { incomplete: !complete || !estimate, warning, start: start ?? undefined, caps: estimate?.caps, gap: estimate?.gap, facts, burns, allocations,
    quote, virtual: display(virtual), raised: collected, target: goal, remaining,
    exact: { virtual: full(virtual), raised: full(raised), target: full(target) } };
}
