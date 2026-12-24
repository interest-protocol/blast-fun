import type { ThesisStance } from "@blast/core/modules/launchpad-social/post-contract.ts";

export const STANCE_LABELS: Readonly<Record<ThesisStance, string>> = { bullish: "Bullish", bearish: "Bearish", neutral: "Neutral" };

/** A stance's tint beside its word: bullish green, bearish red, neutral plain. */
export function stanceTone(stance: ThesisStance): "up" | "down" | undefined {
  return stance === "bullish" ? "up" : stance === "bearish" ? "down" : undefined;
}
