import type { SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";

/**
 * Who counts as Smart Money: the server's list keeps the 50 wallets with the highest net profit, all in profit. Said
 * before the list is read, and wherever its answer names no rule of its own.
 */
export const SMART_MONEY_RULE: SmartMoneyRule = { basis: "net", cutoff: 50 };

/**
 * What makes a wallet Smart Money: a short hint and a full sentence. The one Smart Money description (tags, Holders,
 * chart hints all reach it, the tags through `describeTag`).
 */
export function smartMoneyRule(rule: SmartMoneyRule = SMART_MONEY_RULE): { short: string; long: string } {
  const basis = (rule.basis === "realized" ? "realized" : "net realized") + " profit on Blast";
  const cutoff = rule.cutoff;
  const top = Number.isSafeInteger(cutoff) && cutoff! > 0 ? "Top " + cutoff + " by " + basis : "Top trader by " + basis;
  // Either rule tags only a wallet in profit: the long sentence says so.
  return { short: top, long: top + ", in profit only." };
}
