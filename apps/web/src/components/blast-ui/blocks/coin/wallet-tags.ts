import { bpsShare, dollarsText } from "@blast/core/lib/format.ts";
import type { LabelReasons } from "@blast/core/modules/launchpad-contract/label-reasons.ts";
import type { SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";
import { smartMoneyRule } from "./smart-money-rule.ts";

/**
 * The one vocabulary for wallet tags: the activity tape, Holders, the chart and its legend all name and explain a tag
 * here. The generic line states no figure. Only blast-infra's own reasons carry the trade's figures and the cutoff they
 * met, because blast-infra decides each definition and its thresholds can change without a web release.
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

const GENERIC: Readonly<Record<Exclude<WalletTag, "smart-money">, string>> = {
  deployer: "This wallet owns the coin\u2019s creator fees now.",
  whale: "A trade met Blast’s large-trade size, or the wallet held a large share of the coin’s supply when it traded.",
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
  // One Smart Money description everywhere (tags, Holders, chart hints): smartMoneyRule, from the read's stamp.
  const detail = tag === "smart-money" ? smartMoneyRule(smartRule).long : GENERIC[tag];
  return { name: WALLET_TAG_NAMES[tag], detail, facts };
}
