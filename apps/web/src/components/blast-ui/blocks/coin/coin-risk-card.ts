import { artworkColors as c, pnlPaint as ink } from "../../artwork-colors.ts";
import { TOP10_SERVICES_WORD } from "../home/coin-stats.ts";
import { BAR, CHIP } from "./coin-share-card.ts";

export type RiskState = "ok" | "watch" | "risk" | "extreme";

/** The one word for each level, everywhere it is said: beside Buy, in the Checks card and on the share card. */
export const RISK_WORD: Readonly<Record<RiskState, string>> = { ok: "Low", watch: "Medium", risk: "High", extreme: "Extreme" };

/** The level of a sale or a coin nothing could be read of. */
export const UNRATED = "Unrated";

/** One holder above 10% of supply is High risk, in basis points. The Risk card and the holders list both read it. */
export const HIGH_HOLDER_BPS = 1_001;

/**
 * Ours: with fewer holders than this, a small share clears nothing, because there is nobody to
 * share the coin with. One wallet holding dust reads "Top 10 0%" and "Bundle No".
 */
export const FEW_HOLDERS = 10;

/** `note` says what a figure leaves out, where the label has no room for it. */
export type CoinRiskFact = Readonly<{ label: string; value: string; state?: RiskState; note?: string }>;

export const RISK_RANK: Readonly<Record<RiskState, number>> = { ok: 0, watch: 1, risk: 2, extreme: 3 };

/** Sorts the facts that raise the level ahead of the rest; the rest keep their order. */
export function worstFirst(a: CoinRiskFact, b: CoinRiskFact): number {
  return RISK_RANK[b.state ?? "ok"] - RISK_RANK[a.state ?? "ok"];
}

/**
 * What a coin's risk card states, every figure already written for display. The verdict and the
 * shares come from the coin page's Checks, the other facts from its header and Tokenomics.
 */
export type CoinRiskModel = Readonly<{
  coinType: string;
  iconUrl: string | null;
  symbol: string;
  name: string | null;
  /** The pair's quote coin, only when it is not SUI. */
  quote: string | null;
  url: string;
  /** The coin still fills its curve: the supply Top 10 is measured against includes the coins its curve has yet to sell. */
  curveIncluded: boolean;
  state: RiskState;
  /**
   * The ten largest wallets' share: the card's headline and its bar. `excludesServices`: service wallets
   * are left out, and the label says so. No `state`: too few holders for a low share to mean anything.
   */
  top10: Readonly<{ bps: number; text: string; state?: RiskState; excludesServices?: true }> | null;
  /** The other judged checks: Largest holder, Dev, Snipers, Bundle. */
  checks: readonly CoinRiskFact[];
  /** Holders, market cap, liquidity, burned: whichever the page has. */
  facts: readonly CoinRiskFact[];
}>;

/** One paint per meaning, as on the page: low is the gain green, medium the gold, high the loss red. */
export const RISK_PAINT: Readonly<Record<RiskState, string>> = { ok: c.gain, watch: c.goldEnd, risk: ink.loss, extreme: ink.loss };

/** A figure's paint: its level's, or plain ink for one that says nothing good or bad. */
const paint = (state: RiskState | undefined) => (state ? RISK_PAINT[state] : ink.ink);

/** The facts beside the headline: two columns of label over value, right of the coin. */
export const FACTS = { x: [660, 900], label: [250, 340], value: [292, 382], labelSize: 26, valueSize: 40 } as const;
/** The checks under the bar: label over value, left to right. */
export const CHECKS = { x: 44, step: 220, label: 582, value: 628, labelSize: 26, valueSize: 40 } as const;

/** Inter Bold's rough advance per character, in em, for sizing a chip without measuring the page. */
function chipWidth(text: string) {
  const em = [...text].reduce((sum, char) => sum + (/[A-Z0-9]/.test(char) ? .7 : /[ il.]/.test(char) ? .3 : .56), 0);
  return Math.round(CHIP.pad * 2 + CHIP.mark + CHIP.gap + em * CHIP.size * 1.04);
}

/** A figure shrunk to fit its column: `size` while short, smaller as it grows. */
function fit(text: string, size: number, width: number) {
  return Math.min(size, width / Math.max(1, text.length * .62));
}

type Top10 = NonNullable<CoinRiskModel["top10"]>;

/** Above the headline: Top 10, naming the service wallets it leaves out when it does. */
function top10Label(top10: Top10) {
  return top10.excludesServices ? TOP10_SERVICES_WORD : "Top 10 hold";
}

function top10Said(top10: Top10) {
  return `Top 10 hold ${top10.text}${top10.excludesServices ? ", service wallets left out" : ""}`;
}

/** Everything the risk artwork writes, laid out: the component only draws it. */
export function riskCardText(model: CoinRiskModel) {
  const ticker = model.symbol.length <= 16 ? "$" + model.symbol : "$" + model.symbol.slice(0, 14) + "…";
  const name = model.name && model.name !== model.symbol ? model.name : "";
  const word = RISK_WORD[model.state];
  const verdict = `${word} risk`;
  const verdictWidth = chipWidth(verdict);
  const top10 = model.top10;
  // Without a Top 10 figure the verdict is the headline, and the chip that would repeat it goes.
  const headline = top10?.text ?? word;
  const facts = model.facts.slice(0, 4).map((fact, i) => ({
    ...fact, x: FACTS.x[i % 2], labelY: FACTS.label[Math.floor(i / 2)], valueY: FACTS.value[Math.floor(i / 2)],
    size: fit(fact.value, FACTS.valueSize, 220), fill: paint(fact.state),
  }));
  const checks = model.checks.slice(0, 4).map((check, i) => ({
    ...check, x: CHECKS.x + i * CHECKS.step, size: fit(check.value, CHECKS.valueSize, CHECKS.step - 20),
    fill: paint(check.state),
  }));
  const label = ["Blast risk check", ticker, model.quote ? "paired with " + model.quote : "", verdict,
    top10 ? top10Said(top10) : "", ...checks.map(check => check.label + " " + check.value),
    ...model.facts.map(fact => fact.label + " " + fact.value)].filter(Boolean).join(", ");
  return {
    ticker, name, label, headline, facts, checks,
    verdict: top10 ? { text: verdict, x: CHIP.right - verdictWidth, width: verdictWidth, tint: RISK_PAINT[model.state] } : null,
    headlineLabel: top10 ? top10Label(top10) : "Risk",
    headlineFill: paint(top10 ? top10.state : model.state),
    headlineSize: Math.min(128, 1300 / Math.max(3, headline.length)),
    tickerSize: Math.min(44, 460 / (ticker.length + (model.quote ? model.quote.length + 3 : 0))),
    nameSize: Math.min(28, 460 / Math.max(1, name.length * .56)),
    bar: top10 ? {
      filled: Math.max(top10.bps > 0 ? 4 : 0, Math.round(BAR.width * Math.min(10_000, top10.bps) / 10_000)),
      fill: paint(top10.state),
      rest: `${model.curveIncluded ? "Rest, curve included" : "Rest of supply"} ${((10_000 - Math.min(10_000, top10.bps)) / 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`,
    } : null,
  };
}

/** The saved file's name: `blast-<ticker>-risk.png`. */
export function riskFileName(symbol: string) {
  const slug = symbol.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `blast-${slug || "coin"}-risk.png`;
}
