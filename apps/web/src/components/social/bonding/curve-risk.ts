import { deriveLaunchEconomics } from "@interest-protocol/blast-sdk/launchpad";
import { atLeastPow10, divideExact, exactAtoms, exactDecimal, exactText, groupedExact, multiplyExact, numShortExact, shortFloorExact } from "@blast/core/lib/exact-amount.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import type { CurveRead } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { LAUNCH_CURVE_SHAPE, LAUNCH_DEAD_ADDRESS, LAUNCH_FIRST_CURVE_SHAPE } from "@blast/core/modules/social/launch/model.ts";
import type { CoinRiskFact, RiskState } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import { burnTotal, supplyShare, type BurnFigures } from "#web/components/launchpad/coin/sell-burn.ts";

type Allocation = Readonly<{ id: string; name: string; address?: string; vested?: boolean; tokens: string; quote: string }>;
export type CurveRisk = Readonly<{
  incomplete: boolean;
  gap?: CoinRiskFact;
  start?: CoinRiskFact;
  caps?: Readonly<{ end: string; open: string }>;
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
  /** The wallet that owns the creator fees now, and the one that launched the coin. */
  dev: string | null;
  launcher: string | null;
}>;

/** Under 0.5% either way is the launch form's own rounding (0.12% on the default raise in Bitcoin), not a choice. */
export function isRounding(bps: bigint | number): boolean {
  return bps > -50 && bps < 50;
}

export const PRICE_CHANGE = "Est. price change";

export const START_AMOUNT_NOTE = "Sets the starting price. Doesn’t count toward the goal.";

/** A starting price 2x from the default's is Medium, 5x High, 20x Extreme. */
function startBand(big: bigint, small: bigint): RiskState | undefined {
  if (big >= small * 20n) return "extreme";
  if (big >= small * 5n) return "risk";
  return big >= small * 2n ? "watch" : undefined;
}

/** The starting price beside a default shape's, in like units, and how far off it is. */
function besideDefault(virtual: bigint, target: bigint, shape: Readonly<{ virtual: number; raise: number }>) {
  const actual = virtual * BigInt(shape.raise);
  const normal = target * BigInt(shape.virtual);
  return { actual, normal, bps: (actual - normal) * 10_000n / normal };
}

/**
 * The launch terms' shape against the form's default. The first default opened higher, so a coin launched
 * on it, or between the two, carries no band; any other shape is graded by its distance from today's.
 * Only the terms count: a first tiny buy must not trigger a verdict.
 */
export function shapeCheck(virtual: bigint, target: bigint): CoinRiskFact | null {
  if (virtual <= 0n || target <= 0n) return null;
  const today = besideDefault(virtual, target, LAUNCH_CURVE_SHAPE);
  const first = besideDefault(virtual, target, LAUNCH_FIRST_CURVE_SHAPE);
  const pastFirst = first.bps > 0n && !isRounding(first.bps);
  let state: RiskState | undefined;
  if (today.bps < 0n) state = startBand(today.normal, today.actual);
  else if (pastFirst) state = startBand(today.actual, today.normal);
  // With the goal and coins for sale held fixed, the opening price scales
  // directly with virtualQuote. The figure compares with today's default.
  const change = today.bps < 0n ? -today.bps : today.bps;
  const percent = change >= 1_000_000n ? shortFloorExact({ n: change, scale: 2 }) + "%" : bpsPercent(change);
  const value = isRounding(today.bps) || isRounding(first.bps) ? "Default" : percent + (today.bps > 0n ? " above default" : " below default");
  return { label: "Starting price", value, state };
}

function allocation(name: string, tokens: bigint, quote: bigint): Allocation {
  return { id: name, name, tokens: bpsPercent(tokens), quote: bpsPercent(quote) };
}

const keyOf = (address: string) => address.toLowerCase().replace(/^0x0*/, "0x");

/** Coins sent here are out of everyone's hands: a burn, not a wallet's share. */
export function isBurnAddress(address: string): boolean {
  const key = keyOf(address);
  return key === "0x" || key === keyOf(LAUNCH_DEAD_ADDRESS);
}

type MakerWallets = Readonly<{ dev: string | null; launcher: string | null }>;

function recipientName(key: string, address: string, { dev, launcher }: MakerWallets) {
  if (key === "0x") return "0x0";
  if (key === keyOf(LAUNCH_DEAD_ADDRESS)) return "0xdead";
  if (dev && key === keyOf(dev)) return "Dev";
  return launcher && key === keyOf(launcher) ? "Launcher" : shortAddress(address);
}

/** Combine split payouts by address. Keep the automatic remainder separate from wallets and burns. */
function payouts(plan: CurveRead["plan"], makers: MakerWallets) {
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
    const name = recipientName(key, address, makers);
    const id = key + "-" + allocations.length;
    allocations.push({ ...allocation(name, memeBps, quoteBps), id, address, vested: recipient.vestingTerms !== null });
    if (isBurnAddress(address)) {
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
  return {
    end: cap(terminal, reserve, live),
    open: cap(terms.liquidityQuote, terms.liquidityMeme, live - reserve),
  };
}

/**
 * How far below the curve's last price the pool may open. Jose, 2026-12-23: 10% is Low, and from 20% to
 * 30% it turns Medium, then High. The launch form's defaults open level with the curve, as pump's do.
 */
function dropBand(drop: bigint): RiskState | undefined {
  if (drop >= 9_000n) return "extreme";
  if (drop >= 3_000n) return "risk";
  return drop >= 2_000n ? "watch" : undefined;
}

function priceMove(drop: bigint): string {
  if (isRounding(drop)) return "0%";
  return (drop < 0n ? "+" : "") + bpsPercent(-drop);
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
  const gap: CoinRiskFact = { label: PRICE_CHANGE, value: priceMove(drop), state: dropBand(drop) };
  return { gap, caps: graduationCaps(input, terms, terminal, reserve) };
}

function burnFacts(burns: BurnFigures) {
  const { sell, supply } = burns;
  const total = burnTotal(burns);
  const facts: CoinRiskFact[] = [];
  if (sell?.active) facts.push({ label: "Burn per sale", value: sell.rate });
  if (supply && total) {
    const share = supplyShare(total.atoms, supply);
    facts.push({ label: total.projection ? "Est. burn by graduation" : "Burned", value: share });
  }
  return facts;
}

export function curveRisk(input: CurveInput): CurveRisk {
  const { plan, dev, launcher, virtual, target, raised, quote, amount } = input;
  const { allocations, facts: split, complete } = plan ? payouts(plan, { dev, launcher }) : { allocations: [], facts: [], complete: false };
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
