import { formatUnits } from "ethers";
import { z } from "zod";

import { createDraft, type SendMessageDraft } from "./bot-draft.ts";
import type { Admission, Overflow } from "./bot-queue.ts";
import { incoming } from "./bot-wire.ts";
import type { TelegramBalance } from "./balance.ts";
import type { TelegramStore, TelegramLink } from "./store.ts";

export type BotReply = { text: string; buttons?: { text: string; data: string }[][] };

export type ManualRequest = {
  link: TelegramLink | null;
  text: string;
  draft?: (text: string) => Promise<void>;
  callback: boolean;
  messageId: number;
  sender: string;
};

type HandlerOptions = Readonly<{
  store: Pick<
    TelegramStore,
    "issueCode" | "bySender" | "bySenderForRevocation" | "revoke" | "claim"
  >;
  balance: (address: string) => Promise<TelegramBalance>;
  send: (telegramId: string, text: string, buttons?: BotReply["buttons"]) => Promise<void>;
  manual?: (request: ManualRequest) => Promise<BotReply | null>;
  receipts?: (link: TelegramLink) => Promise<BotReply>;
  botId?: string;
  answerCallbackQuery?: (queryId: string, text?: string) => Promise<void>;
  sendMessageDraft?: SendMessageDraft;
  onDeliveryError?: () => void;
  disconnectedText?: string;
}>;

export { telegramTransport } from "./bot-transport.ts";

type Input = {
  updateId: number;
  sender: string;
  text: string;
  messageId?: number;
  date: number;
  // When this bot last drew the tapped buttons: the send date, or the last
  // edit of that message. Button age counts from here, so a message the bot
  // keeps editing (a live dashboard) keeps working buttons.
  drawnAt?: number;
  queryId?: string;
};

// A client can supply arbitrary callback data. Require the exact button on a
// recent, accessible private message sent by this bot to the same person.
function parseInput(update: unknown, options: HandlerOptions): Input | null {
  const result = incoming.safeParse(update);
  if (!result.success) {
    return null;
  }
  const event = result.data;
  if ("message" in event) {
    const { message } = event;
    if (message.from.id !== message.chat.id || (!options.manual && !message.text.startsWith("/"))) {
      return null;
    }
    return {
      updateId: event.update_id,
      sender: String(message.from.id),
      text: message.text,
      messageId: message.message_id,
      date: message.date,
    };
  }
  const query = event.callback_query;
  const origin = query.message;
  if (
    !options.manual ||
    String(origin.from.id) !== options.botId ||
    query.from.id !== origin.chat.id
  ) {
    return null;
  }
  if (
    !origin.reply_markup.inline_keyboard.some((row) =>
      row.some((key) => key.callback_data === query.data),
    )
  ) {
    return null;
  }
  return {
    updateId: event.update_id,
    sender: String(query.from.id),
    text: query.data,
    messageId: origin.message_id,
    date: origin.date,
    drawnAt: Math.max(origin.date, origin.edit_date ?? 0),
    queryId: query.id,
  };
}

const help =
  "Connect Telegram on Blast to view your SUI balance.\n/balance · Check SUI\n/disconnect · Stop access";
const reconnect = "Open Blast and connect Telegram again.";
const unavailable = "Couldn’t load your balance. Try /balance again.";

async function pairingCode(
  store: HandlerOptions["store"],
  sender: string,
  value: string,
  date: number,
) {
  const challenge = z.uuid().safeParse(value);
  if (!challenge.success || Math.abs(Date.now() - date * 1000) >= 300_000) {
    return reconnect;
  }
  const code = await store.issueCode(challenge.data, sender);
  if (!code || !/^[0-9a-f]{16}$/.test(code)) {
    return reconnect;
  }
  return [
    `Blast code: ${code}`,
    "Enter it only on your own Blast pairing page. Never share this code with anyone.",
    "If you didn’t start this request, ignore it.",
    "Read only · Expires 5 minutes after your request.",
  ].join("\n");
}

export function balanceText(balance: TelegramBalance) {
  const sui = (mist: string) => formatUnits(BigInt(mist), 9).replace(/\.0$/, "");
  return [
    `${sui(balance.total)} SUI · Mainnet`,
    `Coins ${sui(balance.coins)} · Address balance ${sui(balance.addressBalance)}`,
    `Checkpoint ${balance.checkpoint} · ${balance.asOf}`,
    "Read only · /disconnect",
  ].join("\n");
}

/** bySender checks both live wallet membership and grant in one primary read. */
async function current(
  { store }: HandlerOptions,
  sender: string,
  link: TelegramLink | null,
): Promise<boolean> {
  const live = await store.bySender(sender);
  if (!live || !link) {
    return live === link;
  }
  return (
    live.telegramId === sender &&
    live.grantId === link.grantId &&
    live.accountId === link.accountId &&
    live.address === link.address
  );
}

async function disconnect({ store, disconnectedText }: HandlerOptions, sender: string, date: number) {
  // A stale wallet binding must stop reads without disabling revocation.
  const link = await store.bySenderForRevocation(sender);
  if (!link) {
    return reconnect;
  }
  if (date < Math.floor(link.linkedAtMs / 1000)) {
    return null;
  }
  return (await store.revoke(link.grantId)) ? (disconnectedText ?? "Disconnected. Connect again on Blast.") : reconnect;
}

async function manualReply(options: HandlerOptions, input: Input): Promise<BotReply | null> {
  if (!options.manual) {
    return { text: help };
  }
  const { sender, text, messageId, date, queryId } = input;
  if (!messageId) {
    return null;
  }
  const age = Date.now() - (input.drawnAt ?? date) * 1000;
  if (age < -30_000 || age > (queryId ? 300_000 : 120_000)) {
    return null;
  }
  const link = await options.store.bySender(sender);
  if (link && (link.telegramId !== sender || date < Math.floor(link.linkedAtMs / 1000))) {
    return null;
  }
  // Resolve the original wallet activation only after the final grant check.
  // Re-enabling a wallet can replace that activation without changing the link.
  if (link && options.receipts && !queryId && text.trim() === "/receipts") {
    return (await current(options, sender, link)) ? options.receipts(link) : null;
  }
  const stream =
    link && options.sendMessageDraft
      ? createDraft(sender, options.sendMessageDraft, () => current(options, sender, link))
      : null;
  let reply: BotReply | null;
  try {
    reply = await options.manual({
      link,
      text,
      callback: Boolean(queryId),
      messageId,
      sender,
      ...(stream && { draft: stream.draft }),
    });
  } finally {
    await stream?.finish();
  }
  return reply && (await current(options, sender, link)) ? reply : null;
}

async function replyFor(options: HandlerOptions, input: Input): Promise<BotReply | null> {
  const { sender, text, date } = input;
  if (input.queryId) {
    return manualReply(options, input);
  }
  if (text.startsWith("/start ")) {
    return { text: await pairingCode(options.store, sender, text.slice(7), date) };
  }
  if (text === "/disconnect") {
    const result = await disconnect(options, sender, date);
    return result ? { text: result } : null;
  }
  if (options.manual || text !== "/balance") {
    return manualReply(options, input);
  }
  if (Math.abs(Date.now() - date * 1000) > 120_000) {
    return null;
  }

  const link = await options.store.bySender(sender);
  if (!link || link.telegramId !== sender) {
    return { text: reconnect };
  }
  if (date < Math.floor(link.linkedAtMs / 1000)) {
    return null;
  }
  const message = balanceText(await options.balance(link.address));
  return (await current(options, sender, link)) ? { text: message } : null;
}

function expiredButton(input: Input) {
  return Date.now() - (input.drawnAt ?? input.date) * 1000 >= 300_000;
}

function admission(input: Input | null): Admission | null {
  if (!input) {
    return null;
  }
  const sender = Number(input.sender);
  if (input.queryId) {
    return { sender, kind: expiredButton(input) ? "expired" : "callback" };
  }
  if (input.text === "/disconnect") {
    return { sender, kind: "disconnect" };
  }
  if (input.text.startsWith("/start ")) {
    return { sender, kind: "pair" };
  }
  return { sender, kind: "message" };
}

async function notifyBusy(options: HandlerOptions, input: Input, overflow: Overflow) {
  // Coalesce a burst of excess text messages into one explicit count, while
  // claiming every update independently and acknowledging every button tap.
  if (overflow.notified) {
    return;
  }
  overflow.notified = true;
  const count = overflow.count;
  const message =
    count === 1
      ? "Your last request wasn’t queued."
      : `Your last ${count} requests weren’t queued.`;
  await options
    .send(input.sender, message + " Please wait for a reply and try again.")
    .catch(() => options.onDeliveryError?.());
}

/** For updates from authenticated getUpdates only. Never accept these objects on a public route. */
export function createTelegramHandler(options: HandlerOptions) {
  async function handle(update: unknown, overflow?: Overflow): Promise<void> {
    const input = parseInput(update, options);
    if (!input || !(await options.store.claim(input.updateId))) {
      return;
    }
    if (input.queryId) {
      const expired = expiredButton(input);
      const notice = expired
        ? "This button expired. Open /start for a fresh menu."
        : overflow
          ? "Too many requests. Wait for a reply and tap again."
          : undefined;
      await options
        .answerCallbackQuery?.(input.queryId, notice)
        .catch(() => options.onDeliveryError?.());
      if (notice) {
        return;
      }
    } else if (overflow) {
      return notifyBusy(options, input, overflow);
    }
    const reply = await replyFor(options, input).catch(
      (): BotReply => ({
        text:
          input.text === "/balance"
            ? unavailable
            : "Couldn’t complete that request. Check Telegram access on Blast.",
      }),
    );
    if (!reply) {
      return;
    }
    try {
      await options.send(input.sender, reply.text, reply.buttons);
    } catch {
      // Delivery is ambiguous. A new explicit request must recheck the grant.
      options.onDeliveryError?.();
    }
  }

  return Object.assign(handle, {
    inspect: (update: unknown) => admission(parseInput(update, options)),
  });
}
