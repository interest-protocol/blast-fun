import { setTimeout as delay } from "node:timers/promises";
import { formatUnits } from "ethers";
import { z } from "zod";

import { isDatabaseUnavailableError } from "@blast/core/modules/database/availability.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import type { TelegramBalance } from "./balance.ts";
import type { TelegramStore, TelegramLink } from "./store.ts";

type HandlerOptions = Readonly<{
  store: Pick<TelegramStore, "issueCode" | "bySender" | "bySenderForRevocation" | "revoke" | "claim">;
  balance: (address: string) => Promise<TelegramBalance>;
  send: (telegramId: string, text: string) => Promise<void>;
  onDeliveryError?: () => void;
}>;

const id = z.int().positive();
const command = z.object({
  update_id: z.int().nonnegative(),
  message: z.object({
    from: z.object({ id, is_bot: z.literal(false) }),
    chat: z.object({ id, type: z.literal("private") }),
    date: id,
    text: z.string().max(80),
    forward_origin: z.never().optional(),
    sender_chat: z.never().optional(),
    via_bot: z.never().optional(),
    guest_bot_caller_user: z.never().optional(),
    guest_bot_caller_chat: z.never().optional(),
    is_automatic_forward: z.never().optional(),
    is_from_offline: z.never().optional(),
    business_connection_id: z.never().optional(),
    sender_business_bot: z.never().optional(),
  }),
});

const help = "Connect Telegram on Blast to view your SUI balance.\n/balance · Check SUI\n/disconnect · Stop access";
const reconnect = "Open Blast and connect Telegram again.";
const unavailable = "Couldn’t load your balance. Try /balance again.";

async function pairingCode(store: HandlerOptions["store"], sender: string, value: string, date: number) {
  const challenge = z.uuid().safeParse(value);
  if (!challenge.success || Math.abs(Date.now() - date * 1000) >= 300_000) return reconnect;
  const code = await store.issueCode(challenge.data, sender);
  if (!code || !/^[0-9a-f]{16}$/.test(code)) return reconnect;
  return [
    `Blast code: ${code}`,
    "Enter it only on your own Blast pairing page. Never share this code with anyone.",
    "If you didn’t start this request, ignore it.",
    "Read only · Expires 5 minutes after your request.",
  ].join("\n");
}

function balanceText(balance: TelegramBalance) {
  const sui = (mist: string) => formatUnits(BigInt(mist), 9).replace(/\.0$/, "");
  return [
    `${sui(balance.total)} SUI · Mainnet`,
    `Coins ${sui(balance.coins)} · Address balance ${sui(balance.addressBalance)}`,
    `Checkpoint ${balance.checkpoint} · ${balance.asOf}`,
    "Read only · /disconnect",
  ].join("\n");
}

/** bySender checks both live wallet membership and grant in one primary read. */
async function current({ store }: HandlerOptions, link: TelegramLink): Promise<boolean> {
  const live = await store.bySender(link.telegramId);
  return live?.grantId === link.grantId && live.accountId === link.accountId && live.address === link.address;
}

async function disconnect(store: HandlerOptions["store"], sender: string, date: number) {
  // A stale wallet binding must stop reads without disabling revocation.
  const link = await store.bySenderForRevocation(sender);
  if (!link) return reconnect;
  if (date < Math.floor(link.linkedAtMs / 1000)) return null;
  return await store.revoke(link.grantId) ? "Disconnected. Connect again on Blast." : reconnect;
}

async function replyFor(options: HandlerOptions, sender: string, text: string, date: number): Promise<string | null> {
  const { store, balance } = options;
  if (text.startsWith("/start ")) return pairingCode(store, sender, text.slice(7), date);
  if (text === "/disconnect") return disconnect(store, sender, date);
  if (text !== "/balance") return help;

  const link = await store.bySender(sender);
  if (!link || link.telegramId !== sender) return reconnect;
  if (date < Math.floor(link.linkedAtMs / 1000)) return null;
  const message = balanceText(await balance(link.address));
  return await current(options, link) ? message : null;
}

/** For updates from authenticated getUpdates only. Never accept these objects on a public route. */
export function createTelegramHandler(options: HandlerOptions) {
  return async (update: unknown): Promise<void> => {
    const parsed = command.safeParse(update);
    if (!parsed.success) return;
    const { update_id, message } = parsed.data;
    if (message.from.id !== message.chat.id || !message.text.startsWith("/")) return;
    if (!await options.store.claim(update_id)) return;

    const sender = String(message.from.id);
    // A restart must not turn a backlog into a burst of private disclosures.
    if (message.text === "/balance" && Math.abs(Date.now() - message.date * 1000) > 120_000) return;
    const reply = await replyFor(options, sender, message.text, message.date).catch(() =>
      message.text === "/balance" ? unavailable : "Couldn’t confirm the change. Check Telegram access on Blast.");
    if (!reply) return;
    try {
      await options.send(sender, reply);
    } catch {
      // Delivery is ambiguous. A new explicit request must recheck the grant.
      options.onDeliveryError?.();
    }
  };
}

class BotError extends Error {
  override readonly name = "BotError";
}

class PollUnavailable extends BotError {
  readonly retryAfterMs: number;

  constructor(retryAfterMs = 0) {
    super("telegram_unavailable");
    this.retryAfterMs = retryAfterMs;
  }
}

function handleFailedResponse(status: number, body: string | null): never {
  if (status === 429) {
    const details = z.object({ parameters: z.object({ retry_after: z.int().positive() }) }).safeParse(JSON.parse(body ?? "null"));
    throw new PollUnavailable(details.success ? details.data.parameters.retry_after * 1000 : 0);
  }
  if (status === 408 || status >= 500) throw new PollUnavailable();
  throw new BotError("telegram_unavailable");
}

type Pause = (ms: number, signal: AbortSignal) => Promise<void>;

const pause: Pause = (ms, signal) => delay(ms, undefined, { signal });

function backoff(error: unknown, attempt: number): number {
  const minimum = 1_000 * 2 ** attempt;
  if (isDatabaseUnavailableError(error)) return minimum;
  // Never shorten Telegram's flood-control delay to fit our retry budget.
  if (!(error instanceof PollUnavailable) || error.retryAfterMs > 60_000) throw error;
  return Math.max(minimum, error.retryAfterMs);
}

/** Retry only polling, DB maintenance and failed ingress claims. Never re-send private content. */
async function retryPoll<T>(signal: AbortSignal, wait: Pause, action: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await action();
    } catch (error) {
      if (attempt >= 5 || signal.aborted) throw error;
      await wait(backoff(error, attempt), signal);
    }
  }
}

/** One dedicated polling consumer. No token, provider body or exception escapes this transport. */
export function telegramTransport(token: string, signal: AbortSignal, transport = fetch, wait: Pause = pause) {
  async function call(method: "getMe" | "getWebhookInfo" | "getUpdates" | "sendMessage", data: object = {}) {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(method === "getUpdates" ? 30_000 : 6_000)]);
    try {
      const response = await transport(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
        redirect: "error",
        signal: deadline,
      });
      const body = await readBoundedText(response, 1024 * 1024, { signal: deadline, fatal: true });
      if (!response.ok) handleFailedResponse(response.status, body);
      const result = z.object({ ok: z.literal(true), result: z.unknown() }).safeParse(JSON.parse(body ?? "null"));
      if (result.success) return result.data.result;
    } catch (error) {
      // A fetch failure can contain the bot token in its URL.
      if (error instanceof BotError) throw error;
      throw new PollUnavailable();
    }
    throw new BotError("telegram_unavailable");
  }

  return {
    async check(config: { clientId: string; botUsername: string }) {
      const me = z.object({ id, username: z.string(), is_bot: z.literal(true) }).safeParse(await call("getMe"));
      if (!me.success || String(me.data.id) !== config.clientId || me.data.username.toLowerCase() !== config.botUsername.toLowerCase()) {
        throw new BotError("telegram_identity_mismatch");
      }
      const webhook = z.object({ url: z.literal("") }).safeParse(await call("getWebhookInfo"));
      if (!webhook.success) throw new BotError("telegram_webhook_present");
    },
    async send(telegramId: string, text: string) {
      await call("sendMessage", {
        chat_id: telegramId, text, protect_content: true, link_preview_options: { is_disabled: true },
      });
    },
    async poll(handle: (update: unknown) => Promise<void>, cleanup?: () => Promise<void>) {
      let nextCleanup = 0;
      let offset: number | undefined;
      const batch = z.array(z.looseObject({ update_id: z.int().nonnegative() })).max(10);
      try {
        while (!signal.aborted) {
          if (cleanup && Date.now() >= nextCleanup) {
            await retryPoll(signal, wait, cleanup);
            nextCleanup = Date.now() + 60_000;
          }
          const result = await retryPoll(signal, wait, () =>
            call("getUpdates", { offset, limit: 10, timeout: 20, allowed_updates: ["message"] }));
          const updates = batch.safeParse(result);
          if (!updates.success) throw new BotError("telegram_invalid_response");
          for (const update of updates.data) {
            await retryPoll(signal, wait, () => handle(update));
            offset = update.update_id + 1;
          }
        }
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    },
  };
}
