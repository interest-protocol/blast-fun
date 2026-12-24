import type { SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";

/**
 * What makes a wallet Smart Money, as the read that tagged it says: a short hint and a full sentence. The one Smart
 * Money description (tags, Holders, chart hints all reach it, the tags through `describeTag`). With no stamp the
 * read's rule is unknown, so the line is neutral and states no figure.
 */
export function smartMoneyRule(rule?: SmartMoneyRule | null): { short: string; long: string } {
  if (!rule) return { short: "Top trader on Blast", long: "Top trader on Blast." };
  const basis = (rule.basis === "realized" ? "realized" : "net realized") + " profit on Blast";
  const cutoff = rule.cutoff;
  const top = Number.isSafeInteger(cutoff) && cutoff! > 0 ? "Top " + cutoff + " by " + basis : "Top trader by " + basis;
  // Either rule tags only a wallet in profit: the long sentence says so.
  return { short: top, long: top + ", in profit only." };
}
