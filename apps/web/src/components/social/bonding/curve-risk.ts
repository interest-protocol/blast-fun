import { divideExact, exactText } from "@blast/core/lib/exact-amount.ts";
import { significantPrice } from "#web/components/launchpad/format.ts";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import type { CurveRead } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { LAUNCH_CURVE_SHAPE, LAUNCH_DEAD_ADDRESS } from "@blast/core/modules/social/launch/model.ts";
import type { CoinRiskFact, RiskState } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import { supplyShare, type BurnFigures } from "#web/components/launchpad/coin/sell-burn.ts";

type Allocation = Readonly<{ name: string; address?: string; vested?: boolean; tokens: string; quote: string }>;
export type CurveRisk = Readonly<{
  incomplete: boolean;
  prices?: Readonly<{ end: string; open: string }>;
  warning?: CoinRiskFact;
  facts: readonly CoinRiskFact[];
  allocations: readonly Allocation[];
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

/** Compare like units. A new coin with its first tiny buy must not trigger a verdict. */
export function shapeCheck(virtual: bigint, target: bigint): CoinRiskFact | null {
  if (virtual <= 0n || target <= 0n) return null;
  const actual = virtual * BigInt(LAUNCH_CURVE_SHAPE.raise);
  const normal = target * BigInt(LAUNCH_CURVE_SHAPE.virtual);
  const [big, small] = actual >= normal ? [actual, normal] : [normal, actual];
  const state = big >= small * 20n ? "extreme" : big >= small * 5n ? "risk" : big >= small * 2n ? "watch" : undefined;
  const ratio = Number(big * 100n / small) / 100;
  const value = ratio.toLocaleString("en-US", { maximumFractionDigits: 2 }) + "×";
  return { label: "Virtual liquidity", value: actual >= normal ? value + " default" : "1/" + value.slice(0, -1) + " default", state };
}

function allocation(name: string, tokens: bigint, quote: bigint): Allocation {
  return { name, tokens: bpsPercent(tokens), quote: bpsPercent(quote) };
}

const keyOf = (address: string) => address.toLowerCase().replace(/^0x0*/, "0x");

/** The plan pays at migration. Never treat the automatic remainder as a team wallet,
 * or a transfer to 0xdead as already burned supply. Combine split payouts by address. */
export function curveRisk({ plan, memeDecimals, quoteDecimals, economics, virtual, target, raised, burns, quote, amount, launcher }: CurveInput): CurveRisk {
  const allocations: Allocation[] = plan ? [
    allocation("Curve", plan.curveMemeBps, 0n),
    allocation("Pool", plan.lpMemeBps, plan.lpQuoteBps),
    allocation("Blast", plan.protocolMemeBps, plan.protocolQuoteBps),
  ] : [];
  const byWallet = new Map<string, bigint>();
  let total = 0n;
  for (const { recipient, memeBps, quoteBps } of plan?.recipients ?? []) {
    const address = recipient.destination;
    const key = keyOf(address);
    const dead = key === keyOf(LAUNCH_DEAD_ADDRESS) || key === "0x";
    const name = dead ? key === "0x" ? "0x0" : "0xdead" : launcher && key === keyOf(launcher) ? "Dev" : shortAddress(address);
    allocations.push({ ...allocation(name, memeBps, quoteBps), address, vested: recipient.vestingTerms !== null });
    if (dead) continue;
    total += memeBps;
    byWallet.set(key, (byWallet.get(key) ?? 0n) + memeBps);
  }
  const facts: CoinRiskFact[] = [];
  if (virtual !== null && target !== null) {
    const shape = shapeCheck(virtual, target);
    if (shape) facts.push(shape);
  }
  if (virtual !== null && raised !== null && raised > 0n) {
    const ratio = virtual * 100n / raised;
    facts.push({ label: "Virtual ÷ raised", value: ratio ? (Number(ratio) / 100).toLocaleString("en-US") + "×" : "<0.01×" });
  }
  let prices: CurveRisk["prices"];
  // Both SDK valuations use the same minted supply. Compare the plan's implied prices,
  // not a USD mark, actual fills or the smaller supply left after the burn.
  if (economics && economics.curveTerminalValuation > 0n && economics.dexOpeningValuation > 0n) {
    if (target !== null && virtual !== null && memeDecimals !== null && quoteDecimals !== null) {
      const price = (q: bigint, tokens: bigint) => {
        const ratio = divideExact({ n: q, scale: quoteDecimals }, { n: tokens, scale: memeDecimals });
        return ratio ? significantPrice(exactText(ratio), 5) : "—";
      };
      prices = { end: price(target + virtual, economics.terminalCurveMeme), open: price(economics.liquidityQuote, economics.liquidityMeme) };
    }
    const end = economics.curveTerminalValuation;
    const drop = (end - economics.dexOpeningValuation) * 10_000n / end;
    facts.push({ label: "Est. pool vs curve", value: (drop < 0n ? "+" : "") + bpsPercent(-drop),
      state: drop >= 9_000n ? "extreme" : drop >= 5_000n ? "risk" : drop >= 2_500n ? "watch" : undefined });
  }
  const pool = plan?.lpQuoteBps;
  if (pool !== undefined) facts.push({ label: "Raise to pool", value: bpsPercent(pool),
    state: pool < 5_000n ? "extreme" : pool < 7_500n ? "risk" : pool < 9_000n ? "watch" : undefined });
  if (total > 0n) {
    const largest = [...byWallet.values()].reduce((a, b) => a > b ? a : b, 0n);
    facts.push({ label: "To one wallet", value: bpsPercent(largest),
      state: largest >= 5_000n ? "extreme" : largest > 1_000n ? "risk" : largest >= 500n ? "watch" : undefined });
    if (total > largest) facts.push({ label: "All recipients", value: bpsPercent(total),
      state: total >= 5_000n ? "risk" : total >= 2_500n ? "watch" : undefined });
  }
  if (burns.sell?.active) facts.push({ label: "Sell burn", value: burns.sell.rate });
  if (burns.supply && burns.toBurn !== null) facts.push({ label: "Est. grad. burn", value: supplyShare(burns.toBurn, burns.supply) });
  if (burns.supply && burns.burned !== null && burns.burned > 0n) facts.push({ label: "Burned so far", value: supplyShare(burns.burned, burns.supply) });
  const severity: RiskState[] = ["extreme", "risk", "watch"];
  const warning = severity.map(level => facts.find(fact => fact.state === level)).find(Boolean);
  return { incomplete: !plan || !economics || !virtual || !target, warning, prices, facts, allocations, quote, virtual: virtual === null ? "—" : amount(virtual),
    raised: raised === null ? "—" : amount(raised), target: target === null ? "—" : amount(target) };
}
