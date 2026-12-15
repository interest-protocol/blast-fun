import { z } from "zod";
import { autoCommand, type AutoConfig } from "./auto-config.ts";
import { incoming } from "./bot-wire.ts";
import type { createOwnerBuy } from "./owner-buy.ts";
import type { TelegramLink } from "./store.ts";

// This pilot has a single preselected trade. Never infer a different order
// from a bare "swap", a reply to another message, or an AI suggestion.
type Quote = Awaited<ReturnType<ReturnType<typeof createOwnerBuy>["quote"]>>;

export function matchesAutoBuy(quote: Quote, grant: AutoConfig) {
  const amount = grant.amount ?? "0.001";
  return quote.launchId === grant.launchId && quote.coinType === grant.coinType &&
    quote.amount === amount && quote.slippageBps === 50 &&
    quote.gasBudgetMist === "50000000" && quote.fee === (amount === "0.01" ? "0.00015 SUI" : "0.000015 SUI");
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
  if (text !== autoCommand(grant).toLowerCase()) return null;
  return { updateId: event.update_id, sentAtMs };
}
