import type { BotReply } from "./bot.ts";
import { exactText } from "@blast/core/lib/exact-amount.ts";
import { isAutoAmount, legacyAmount, type AutoTerms } from "./auto-config.ts";
import type { createOwnerBuy } from "./owner-buy.ts";

type Quote = Awaited<ReturnType<ReturnType<typeof createOwnerBuy>["preview"]>>;
type Pilot = { terms?: AutoTerms; expiresAtMs: number };

// Normalize only a single explicit swap. The model still has to return the same
// asset and decimal; the signer checks the unmodified Telegram message separately.
export function buyPrompt(text: string) {
  return text.replace(
    /^((?:(?:please|can you|could you) )?(?:preview )?)(?:swap|convert|exchange) (\d+(?:\.\d+)?) sui (?:for|to|into) (\$?[a-z][a-z0-9_]{0,31})([.!?]?)$/i,
    "$1buy $2 SUI of $3$4",
  );
}

export function quoteButtons(scope: string, amount: string) {
  return [
    [
      { text: "↻ Refresh quote", data: `quote:${scope}:${amount}` },
      { text: "AI wallet", data: `wallet:${scope}:${amount}` },
    ],
    [{ text: "Explain the minimum", data: `explain:${scope}:${amount}` }],
  ];
}

export function quoteAction(data: string, scope: string) {
  const [action, token, amount, ...rest] = data.split(":");
  if (rest.length || token !== scope || !isAutoAmount(amount)) return;
  if (action !== "wallet" && action !== "quote" && action !== "explain") return;
  return { action, amount } as const;
}

export function quoteCard(value: Quote, scope: string, pilot: Pilot | null): BotReply {
  const { amount, symbol, output, minimum, fee } = value;
  const limit = !pilot || Date.now() >= pilot.expiresAtMs
    ? "Auto unavailable."
    : !isAutoAmount(amount, pilot.terms?.maxAmount ?? legacyAmount) || (!pilot.terms && amount !== legacyAmount)
      ? "Auto covers " + (pilot.terms ? "up to " + pilot.terms.maxAmount : legacyAmount) + " SUI."
      : "This is a preview.";
  return {
    text: [
      "Blast  ·  Live quote",
      "",
      amount + " SUI  →  ~" + output + " " + symbol,
      "Minimum  " + minimum + " " + symbol,
      "",
      "Max slippage  " + value.slippageBps / 100 + "%   ·   Fee  " + fee,
      "Gas cap  " + exactText({ n: BigInt(value.gasBudgetMist), scale: 9 }) + " SUI   ·   " + value.asOf.slice(11, 19) + " UTC",
      "",
      limit + " No swap sent.",
    ].join("\n"),
    buttons: quoteButtons(scope, amount),
  };
}
