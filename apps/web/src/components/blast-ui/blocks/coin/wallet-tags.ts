import { bpsShare, dollarsText, usd } from "@blast/core/lib/format.ts";
import type { LabelReasons } from "@blast/core/modules/launchpad-contract/label-reasons.ts";
import { labelCutoffs } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";
import { smartMoneyRule } from "./smart-money-rule.ts";

/**
 * The one vocabulary for wallet tags: the activity tape, Holders, the chart and its legend all name and explain a tag
 * here. blast-infra decides each definition and can change its numbers without a web release, so no number is typed
 * here: a trade's own reasons carry its figures and the cutoff it met, and the coin list carries today's whale sizes.
 */
export type WalletTag = "deployer" | "whale" | "sniper" | "smart-money";

/** The chart's signal groups, each a concept. */
export type SignalName = "Dev" | "Smart Money" | "Whale";
export const SIGNAL_CONCEPTS: Readonly<Record<SignalName, WalletTag>> = { Dev: "deployer", "Smart Money": "smart-money", Whale: "whale" };

export const WALLET_TAG_NAMES: Readonly<Record<WalletTag, string>> = {
  deployer: "Dev",
  whale: "Whale",
  sniper: "Sniper",
  "smart-money": "Smart Money",
};

const GENERIC: Readonly<Record<Exclude<WalletTag, "smart-money" | "whale">, string>> = {
  deployer: "This wallet owns the coin\u2019s creator fees now.",
  sniper: "This wallet’s first buy came soon after public trading opened.",
};

/**
 * A holder blast-infra flags `bundled`: it got the coin from one of its snipers. Not the Bundle check, which asks
 * whether holders look linked.
 */
export const FROM_SNIPER = { name: "From sniper", detail: "Got this coin from a sniper within an hour of launch" } as const;

export type TagDescription = Readonly<{ name: string; detail: string; facts: readonly string[] }>;

function money(text: string): string {
  return dollarsText(Number(text));
}

/** A size a trade must reach: `$1,000`, and `$1,000.50` where it has cents, so no smaller trade meets it as printed. */
function sizeText(text: string): string {
  const dollars = Number(text);
  return usd(dollars, Number.isInteger(dollars) ? 0 : 2);
}

/** Where a trade happens: on the coin's curve, or in a pool once it graduated or when we only list it. */
export type TradePlace = "curve" | "pool";

/** The whale rule of an indexer that does not send its sizes yet: it counts a large holding too. */
const WHALE_BEFORE_SIZES = "A trade met Blast’s large-trade size, or the wallet held a large share of the coin’s supply when it traded.";

/** An indexer that sends its sizes judges one trade, never a holding. The size differs by place, so without one the line gives both. */
function whaleDetail(place?: TradePlace): string {
  const cutoffs = labelCutoffs();
  if (!cutoffs) return WHALE_BEFORE_SIZES;
  const size = { curve: `${sizeText(cutoffs.whale_curve_trade_usd)} or more`, pool: `${sizeText(cutoffs.whale_pool_trade_usd)} or more` };
  return place ? `One trade of ${size[place]}.` : `One trade of ${size.curve} on a curve, or ${size.pool} in a pool.`;
}

/** What puts a wallet under the tag. One Smart Money description everywhere (tags, Holders, chart hints): `smartMoneyRule`. */
function tagDetail(tag: WalletTag, smartRule?: SmartMoneyRule, place?: TradePlace): string {
  if (tag === "smart-money") return smartMoneyRule(smartRule).long;
  return tag === "whale" ? whaleDetail(place) : GENERIC[tag];
}

/**
 * What earned the tag. With the engine's reasons, the figures it judged and each cutoff; without, the generic line.
 * Smart Money states its rule: the one the read that tagged it sends (`smartRule`), or the site's own.
 */
export function describeTag(tag: WalletTag, reasons?: LabelReasons, smartRule?: SmartMoneyRule): TagDescription {
  const facts: string[] = [];
  if (tag === "whale") {
    for (const reason of reasons?.whale ?? []) {
      facts.push(reason.rule === "trade_usd"
        ? `Trade of ${money(reason.value)} · whale size ${sizeText(reason.cutoff)}`
        : `Held ${bpsShare(Number(reason.value))} of supply after the trade · whale share ${bpsShare(Number(reason.cutoff))}`);
    }
  }
  if (tag === "sniper") {
    for (const reason of reasons?.sniper ?? []) {
      const paid = reason.amountUsd === null ? "" : ` (${money(reason.amountUsd)})`;
      facts.push(`First buy ${reason.value} s after trading opened${paid} · sniper window ${reason.cutoff} s`);
    }
  }
  return { name: WALLET_TAG_NAMES[tag], detail: tagDetail(tag, smartRule), facts };
}

const known = (tags: readonly string[]) => tags.filter((tag): tag is WalletTag => tag in WALLET_TAG_NAMES);

export const tagNames = (tags: readonly string[]) => known(tags).map(tag => WALLET_TAG_NAMES[tag]).join(", ");

/** Each tag in words, with this trader's own figures where they are known: `Whale. Trade of $12,401 · whale size $10,000.` */
export function tagSentence(tags: readonly string[], reasons?: LabelReasons): string {
  return known(tags).map(tag => {
    const { name, detail, facts } = describeTag(tag, reasons);
    return `${name}. ${facts.length ? facts.join(". ") : detail}`;
  }).join(" ");
}

/** What a chart group means, for the chart of a pool or of a curve (`place`). Smart Money: the rule its list was read with, or the site's own. */
export function signalDetail(name: SignalName, place?: TradePlace, smartRule?: SmartMoneyRule): string {
  return tagDetail(SIGNAL_CONCEPTS[name], smartRule, place);
}
