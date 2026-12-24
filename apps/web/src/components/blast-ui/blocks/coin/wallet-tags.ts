import { bpsShare, dollarsText } from "@blast/core/lib/format.ts";
import type { LabelReasons } from "@blast/core/modules/launchpad-contract/label-reasons.ts";
import { labelCutoffs } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";
import { smartMoneyRule } from "./smart-money-rule.ts";

/**
 * The one vocabulary for wallet tags: the activity tape, Holders, the chart and its legend all name and explain a tag
 * here. blast-infra decides each definition and can change its numbers without a web release, so no number is typed
 * here: a trade's own reasons carry its figures and the cutoff it met, and the coin list carries today's cutoffs.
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

function whaleDetail(): string {
  const cutoffs = labelCutoffs();
  if (!cutoffs) return "A large trade, or a wallet with a large share of the supply after its trade.";
  return `A trade of ${money(cutoffs.whale_trade_usd)} or more, or a wallet with ${bpsShare(cutoffs.whale_holding_bps)} or more of the supply after its trade.`;
}

/** What puts a wallet under the tag. One Smart Money description everywhere (tags, Holders, chart hints): `smartMoneyRule`. */
function tagDetail(tag: WalletTag, smartRule?: SmartMoneyRule): string {
  if (tag === "smart-money") return smartMoneyRule(smartRule).long;
  return tag === "whale" ? whaleDetail() : GENERIC[tag];
}

/**
 * What earned the tag. With the engine's reasons, the figures it judged and each cutoff; without, the generic line.
 * Smart Money states the rule the read that tagged it sends (`smartRule`), so its basis and cutoff are never typed here.
 */
export function describeTag(tag: WalletTag, reasons?: LabelReasons, smartRule?: SmartMoneyRule): TagDescription {
  const facts: string[] = [];
  if (tag === "whale") {
    for (const reason of reasons?.whale ?? []) {
      facts.push(reason.rule === "trade_usd"
        ? `Trade of ${money(reason.value)} · whale size ${money(reason.cutoff)}`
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

/**
 * What a chart group means. The chart draws blast-infra's own labels, so its Smart Money is the best by all-time
 * realized profit, not the rule of a leaderboard read.
 */
export function signalDetail(name: SignalName): string {
  const cutoffs = labelCutoffs();
  return tagDetail(SIGNAL_CONCEPTS[name], cutoffs && { basis: "realized", cutoff: cutoffs.top_trader_rank_cutoff });
}
