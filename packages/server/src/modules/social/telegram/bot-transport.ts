import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

import { isDatabaseUnavailableError } from "@blast/core/modules/database/availability.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import type { BotReply } from "./bot.ts";
import {
  createTelegramQueue,
  pageSize,
  TelegramQueueError,
  type TelegramHandler,
} from "./bot-queue.ts";
import { buttons, id, queryId } from "./bot-wire.ts";

class BotError extends Error {
  override readonly name = "BotError";
}

class MediaRejected extends BotError {}

/** Why Telegram refused an edit: the message is unchanged, missing, or the user blocked the bot. */
class EditRejected extends BotError {
  readonly reason: "unchanged" | "gone" | "blocked";

  constructor(reason: "unchanged" | "gone" | "blocked") {
    super("telegram_edit_rejected");
    this.reason = reason;
  }
}

function description(body: string | null): string {
  try {
    const details = z.object({ description: z.string() }).safeParse(JSON.parse(body ?? "null"));
    return details.success ? details.data.description.toLowerCase() : "";
  } catch {
    return "";
  }
}

/**
 * Maps Telegram's refusal of an edit to a result, or null for any other error (bad text, bad
 * buttons, chat not found), which stays a thrown `BotError` so a caller error is never read as
 * "send a new message".
 */
function editRefusal(status: number, body: string | null): EditRejected | null {
  if (status === 403) return new EditRejected("blocked");
  if (status !== 400) return null;
  const text = description(body);
  if (text.includes("message is not modified")) return new EditRejected("unchanged");
  if (
    text.includes("message to edit not found") ||
    text.includes("message can't be edited") ||
    text.includes("message_id_invalid")
  )
    return new EditRejected("gone");
  return null;
}

class PollUnavailable extends BotError {
  readonly retryAfterMs: number;

  constructor(retryAfterMs = 0) {
    super("telegram_unavailable");
    this.retryAfterMs = retryAfterMs;
  }
}

export function telegramRetryDelay(error: unknown): number {
  return error instanceof PollUnavailable ? Math.max(60_000, error.retryAfterMs) : 60_000;
}

function handleFailedResponse(status: number, body: string | null): never {
  if (status === 429) {
    const details = z
      .object({ parameters: z.object({ retry_after: z.int().positive() }) })
      .safeParse(JSON.parse(body ?? "null"));
    throw new PollUnavailable(details.success ? details.data.parameters.retry_after * 1000 : 0);
  }
  if (status === 408 || status >= 500) {
    throw new PollUnavailable();
  }
  throw new BotError("telegram_unavailable");
}

type Pause = (ms: number, signal: AbortSignal) => Promise<void>;

const pause: Pause = (ms, signal) => delay(ms, undefined, { signal });

function backoff(error: unknown, attempt: number): number {
  const minimum = 1_000 * 2 ** attempt;
  if (isDatabaseUnavailableError(error)) {
    return minimum;
  }
  // Never shorten Telegram's flood-control delay to fit our retry budget.
  if (!(error instanceof PollUnavailable) || error.retryAfterMs > 60_000) {
    throw error;
  }
  return Math.max(minimum, error.retryAfterMs);
}

/** Retry only polling, DB maintenance and failed ingress claims. Never re-send private content. */
async function retryPoll<T>(
  signal: AbortSignal,
  wait: Pause,
  action: () => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await action();
    } catch (error) {
      if (attempt >= 5 || signal.aborted) {
        throw error;
      }
      await wait(backoff(error, attempt), signal);
    }
  }
}

function animationForm(fields: Record<string, unknown>, caption: string, animation: Buffer) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) form.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  form.set("caption", caption);
  form.set("animation", new Blob([new Uint8Array(animation)], { type: "image/gif" }), "blast.gif");
  return form;
}

function inlineKeyboard(keyboard?: BotReply["buttons"]) {
  const rows = keyboard && buttons.parse(keyboard);
  const inline = rows?.map((row) => row.map((key) => ({ text: key.text, callback_data: key.data })));
  return inline && { inline_keyboard: inline };
}

function privateMessage(telegramId: string, text: string, keyboard?: BotReply["buttons"]) {
  return {
    chat_id: telegramId,
    text,
    protect_content: true,
    link_preview_options: { is_disabled: true },
    reply_markup: inlineKeyboard(keyboard),
  };
}

const commands = [
  ["start", "Open Blast"],
  ["balance", "Check your SUI balance"],
  ["launches", "Browse recent launches"],
  ["coin", "Look up a coin"],
  ["buy", "Preview a buy"],
  ["sell", "Preview a sale"],
  ["quote", "Get an Aftermath quote, e.g. /quote WAL 1"],
  ["compare", "Compare Blast and Aftermath estimates"],
  ["watch", "Choose signals for a coin or launchpad"],
  ["watchlist", "Manage signals and paper plans"],
  ["history", "Review recent matches and simulations"],
  ["stopbuys", "Pause all paper buys, keep exits"],
  ["routines", "Review reminders and alerts"],
  ["wallet", "Find AI wallet settings"],
  ["alerts", "Manage launch alerts"],
  ["status", "Check my plan or choose a paid model"],
  ["forget", "Clear recent topics and your last coin"],
  ["disconnect", "Disconnect your Blast account"],
  ["help", "See available commands"],
].map(([command, description]) => ({ command, description }));

/** One dedicated polling consumer. No token, provider body or exception escapes this transport. */
export function telegramTransport(
  token: string,
  signal: AbortSignal,
  transport = fetch,
  wait: Pause = pause,
) {
  async function call(
    method:
      | "getMe"
      | "getWebhookInfo"
      | "getUpdates"
      | "sendMessage"
      | "editMessageText"
      | "sendAnimation"
      | "sendMessageDraft"
      | "answerCallbackQuery"
      | "setMyCommands",
    data: object = {},
  ) {
    const deadline = AbortSignal.any([
      signal,
      AbortSignal.timeout(method === "getUpdates" ? 30_000 : 6_000),
    ]);
    try {
      const response = await transport(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: data instanceof FormData ? undefined : { "content-type": "application/json" },
        body: data instanceof FormData ? data : JSON.stringify(data),
        redirect: "error",
        signal: deadline,
      });
      const bytes = method === "getUpdates" ? 4 * 1024 * 1024 : 1024 * 1024;
      const body = await readBoundedText(response, bytes, { signal: deadline, fatal: true });
      if (!response.ok) {
        if (method === "sendAnimation" && (response.status === 400 || response.status === 403))
          throw new MediaRejected("telegram_media_rejected");
        const refusal = method === "editMessageText" && editRefusal(response.status, body);
        if (refusal) throw refusal;
        handleFailedResponse(response.status, body);
      }
      const result = z
        .object({ ok: z.literal(true), result: z.unknown() })
        .safeParse(JSON.parse(body ?? "null"));
      if (result.success) {
        return result.data.result;
      }
    } catch (error) {
      // A fetch failure can contain the bot token in its URL.
      if (error instanceof BotError) {
        throw error;
      }
      throw new PollUnavailable();
    }
    throw new BotError("telegram_unavailable");
  }

  return {
    async check(config: { clientId: string; botUsername: string }) {
      const me = z
        .object({ id, username: z.string(), is_bot: z.literal(true) })
        .safeParse(await call("getMe"));
      if (
        !me.success ||
        String(me.data.id) !== config.clientId ||
        me.data.username.toLowerCase() !== config.botUsername.toLowerCase()
      ) {
        throw new BotError("telegram_identity_mismatch");
      }
      const webhook = z.object({ url: z.literal("") }).safeParse(await call("getWebhookInfo"));
      if (!webhook.success) {
        throw new BotError("telegram_webhook_present");
      }
    },
    async configureCommands() {
      await call("setMyCommands", { scope: { type: "all_private_chats" }, commands });
    },
    async answerCallbackQuery(id: string, text?: string) {
      await call("answerCallbackQuery", { callback_query_id: queryId.parse(id), text });
    },
    async sendMessageDraft(telegramId: string, draftId: number, text: string) {
      const chatId = Number(telegramId);
      if (
        !id.safeParse(chatId).success ||
        String(chatId) !== telegramId ||
        !id.safeParse(draftId).success ||
        text.length > 4096
      ) {
        throw new BotError("telegram_invalid_draft");
      }
      await call("sendMessageDraft", { chat_id: chatId, draft_id: draftId, text });
    },
    async sendGroupCard(
      chat: number,
      replyTo: number,
      card: {
        text: string;
        buttons: { text: string; url: string }[][];
        animation?: Buffer;
        fallbackText?: string;
      },
    ) {
      const fields = {
        chat_id: z.int().negative().parse(chat),
        reply_parameters: {
          message_id: id.parse(replyTo),
          allow_sending_without_reply: false,
        },
        parse_mode: "HTML",
        reply_markup: card.buttons.length ? { inline_keyboard: card.buttons } : undefined,
      };
      if (card.animation && card.animation.length <= 1024 * 1024 && card.text.length <= 1024) {
        const form = animationForm(fields, card.text, card.animation);
        try {
          await call("sendAnimation", form);
          return;
        } catch (error) {
          // A timeout may already have delivered the card. Only fall back on explicit rejection.
          if (!(error instanceof MediaRejected)) throw error;
        }
      }
      await call("sendMessage", {
        ...fields,
        text: card.fallbackText ?? card.text,
        link_preview_options: { is_disabled: true },
      });
    },
    async send(telegramId: string, text: string, keyboard?: BotReply["buttons"]) {
      await call("sendMessage", privateMessage(telegramId, text, keyboard));
    },
    /**
     * Sends like `send` and returns the new message's id for later `edit`s, or undefined when
     * Telegram's answer carries none (the message was still delivered: never resend on undefined).
     * Never retried: a timeout may already have delivered it.
     */
    async sendTracked(
      telegramId: string,
      text: string,
      keyboard?: BotReply["buttons"],
    ): Promise<number | undefined> {
      const sent = z
        .object({ message_id: id })
        .safeParse(await call("sendMessage", privateMessage(telegramId, text, keyboard)));
      return sent.success ? sent.data.message_id : undefined;
    },
    /**
     * Replaces the text and buttons of a message this bot sent (omitted buttons are removed).
     * "gone": Telegram no longer has an editable message (deleted or not ours), so send a new one.
     * "blocked": the user blocked the bot or left, so stop refreshing. A timeout, rate limit or
     * outage throws, and retrying the same edit is safe; any other refusal (bad text or buttons)
     * throws `BotError("telegram_unavailable")` and is not fixed by a retry or a new message.
     * "edited" does not prove the user still sees it: they can clear the chat on their side.
     */
    async edit(
      telegramId: string,
      messageId: number,
      text: string,
      keyboard?: BotReply["buttons"],
    ): Promise<"edited" | "unchanged" | "gone" | "blocked"> {
      try {
        await call("editMessageText", {
          chat_id: telegramId,
          message_id: id.parse(messageId),
          text,
          link_preview_options: { is_disabled: true },
          reply_markup: inlineKeyboard(keyboard),
        });
        return "edited";
      } catch (error) {
        if (error instanceof EditRejected) return error.reason;
        throw error;
      }
    },
    async poll(handle: TelegramHandler, cleanup?: () => Promise<void>, concurrency = 20) {
      const queue = createTelegramQueue(
        signal,
        (update, overflow) => retryPoll(signal, wait, () => handle(update, overflow)),
        concurrency,
        handle.inspect,
      );
      let nextCleanup = 0;
      try {
        while (!signal.aborted) {
          const offset = await queue.nextOffset();
          if (cleanup && Date.now() >= nextCleanup) {
            await retryPoll(signal, wait, cleanup);
            nextCleanup = Date.now() + 60_000;
          }
          const result = await retryPoll(signal, wait, () =>
            call("getUpdates", {
              offset,
              limit: pageSize,
              timeout: 20,
              allowed_updates: ["message", "callback_query"],
            }),
          );
          queue.accept(result);
        }
      } catch (error) {
        if (!signal.aborted) {
          throw error instanceof BotError || error instanceof TelegramQueueError
            ? error
            : new BotError("telegram_polling_failed");
        }
      } finally {
        await queue.close();
      }
    },
  };
}
