import { z } from "zod";
import { incoming } from "./bot-wire.ts";
import type { createOwnerBuy } from "./owner-buy.ts";
import type { TelegramLink } from "./store.ts";

// This pilot has a single preselected trade. Never infer a different order
// from a bare "swap", a reply to another message, or an AI suggestion.
const autoBuy = {
  amount: "0.001",
  coinType: "0xe7a1a9ee8778d93fbbb968fa0cd82e4925c12dc972b631cc7dff82e1e103b235::blasty::BLASTY",
  launchId: "0xc35f52bea027edd3c31355d4b2cecbc306de35d871030a4ebd5b28b265a4def9",
  slippageBps: 50,
  gasBudgetMist: "50000000",
  fee: "0.000015 SUI",
} as const;

type Quote = Awaited<ReturnType<ReturnType<typeof createOwnerBuy>["quote"]>>;

export function matchesAutoBuy(quote: Quote) {
  return quote.launchId === autoBuy.launchId && quote.coinType === autoBuy.coinType &&
    quote.symbol === "BLASTY" && quote.amount === autoBuy.amount &&
    quote.slippageBps === autoBuy.slippageBps && quote.gasBudgetMist === autoBuy.gasBudgetMist &&
    quote.fee === autoBuy.fee;
}

const direct = incoming.options[0].extend({
  message: incoming.options[0].shape.message.extend({
    reply_to_message: z.never().optional(),
    external_reply: z.never().optional(),
    quote: z.never().optional(),
    edit_date: z.never().optional(),
  }),
});

export function autoBuyCommand(update: unknown, link: TelegramLink, startedAtMs: number) {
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
  if (text !== "swap") return null;
  return { updateId: event.update_id, sentAtMs };
}
