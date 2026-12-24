import { z } from "zod";
import { exactDecimal, unitsAt } from "@blast/core/lib/exact-amount.ts";
import { isAutoAmount, legacyAmount, legacyFee, legacyTerms, swapAmount, type AutoConfig } from "./auto-config.ts";
import { incoming } from "./bot-wire.ts";
import type { createOwnerBuy } from "./owner-buy.ts";
import type { TelegramLink } from "./store.ts";

// This pilot has a single preselected trade. Never infer a different order
// from a bare "swap", a reply to another message, or an AI suggestion.
type Quote = Awaited<ReturnType<ReturnType<typeof createOwnerBuy>["quote"]>>;

function feeWithinCap(amount: string, fee: string, maxFeeBps: number) {
  const match = /^(\d+(?:\.\d{1,9})?) SUI$/.exec(fee);
  const cost = match && exactDecimal(match[1]);
  const input = exactDecimal(amount);
  if (!cost || !input) return false;
  return unitsAt(cost, 9, "floor") * 10_000n <= unitsAt(input, 9, "floor") * BigInt(maxFeeBps);
}

export function matchesAutoBuy(quote: Quote, grant: AutoConfig, requested = legacyAmount) {
  const limits = grant.terms ?? legacyTerms;
  if (quote.launchId !== grant.launchId || quote.coinType !== grant.coinType ||
      quote.amount !== requested || quote.slippageBps !== limits.slippageBps ||
      quote.gasBudgetMist !== limits.gasBudgetMist || !isAutoAmount(requested, limits.maxAmount)) return false;
  return grant.terms
    ? feeWithinCap(requested, quote.fee, limits.maxFeeBps)
    : requested === legacyAmount && quote.fee === legacyFee;
}

const direct = incoming.options[0].extend({
  message: incoming.options[0].shape.message.extend({
    reply_to_message: z.never().optional(),
    external_reply: z.never().optional(),
    quote: z.never().optional(),
    edit_date: z.never().optional(),
  }),
});

export function autoBuyCommand(update: unknown, link: TelegramLink, startedAtMs: number, grant: AutoConfig) {
  const event = direct.safeParse(update).data;
  if (!event) return null;
  const { message } = event;
  const sentAtMs = message.date * 1000;
  const now = Date.now();
  if (
    !message.message_id || message.chat.id !== message.from.id ||
    String(message.from.id) !== link.telegramId || !Number.isSafeInteger(sentAtMs) ||
    !Number.isSafeInteger(startedAtMs) || startedAtMs < link.linkedAtMs ||
    sentAtMs <= startedAtMs || sentAtMs > now || now - sentAtMs > 30_000
  ) return null;
  const text = message.text.trim().toLowerCase();
  if (grant.terms) {
    const amount = swapAmount(text, grant.coinType.split("::")[2], grant.terms.maxAmount);
    return amount ? { updateId: event.update_id, sentAtMs, amount } : null;
  }
  return text === "swap" ? { updateId: event.update_id, sentAtMs, amount: legacyAmount } : null;
}
