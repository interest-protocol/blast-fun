import type { SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";

/**
 * What makes a wallet Smart Money, as the read that tagged it says: a short hint and a full sentence. The one Smart
 * Money description (tags, Holders, chart hints all reach it, the tags through `describeTag`). With no stamp the
 * read's rule is unknown, so the line is neutral and states no figure.
 */
export function smartMoneyRule(rule?: SmartMoneyRule | null): { short: string; long: string } {
  if (!rule) return { short: "Top trader on Blast", long: "Top trader on Blast." };
  const realized = rule.basis === "realized";
  const cutoff = rule.cutoff;
  if (Number.isSafeInteger(cutoff) && cutoff! > 0) {
    const top = "Top " + cutoff + " by " + (realized ? "realized" : "net realized") + " profit on Blast";
    // A rank alone never tags a loss: the long sentence says so.
    return { short: top, long: top + ", in profit only." };
  }
  return { short: "Profitable across Blast", long: (realized ? "Realized" : "Net realized") + " profit above zero across Blast." };
}
