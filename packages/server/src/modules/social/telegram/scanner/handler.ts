import { LRUCache } from "lru-cache";
import { z } from "zod";
import { id } from "../bot-wire.ts";
import type { TelegramHandler } from "../bot-queue.ts";
import { referenceIn } from "./references.ts";
import { vestingCard } from "./vesting.ts";
import { scannerCard } from "./card.ts";
import type { ScannerMarket } from "./market.ts";

const entities = z
  .array(z.object({ type: z.string(), url: z.string().max(2048).optional() }))
  .max(100)
  .optional();
const content = z.object({
  text: z.string().max(8192).optional(),
  caption: z.string().max(8192).optional(),
  entities,
  caption_entities: entities,
});
type Content = z.infer<typeof content>;
function reference(post: Content) {
  const links = (post.entities ?? post.caption_entities ?? []).flatMap((e) =>
    e.type === "text_link" && e.url ? [e.url] : [],
  );
  return referenceIn(post.text ?? post.caption ?? "", links);
}
const updateSchema = z.object({
  message: z.object({
    message_id: id,
    date: id,
    chat: z.object({
      id: z.int().negative(),
      type: z.literal("supergroup"),
      is_forum: z.literal(true),
    }),
    from: z.object({ id, is_bot: z.boolean() }).optional(),
    sender_chat: z
      .object({ id: z.int().negative(), type: z.literal("supergroup") })
      .optional(),
    is_automatic_forward: z.never().optional(),
    via_bot: z.never().optional(),
    is_topic_message: z.boolean().optional(),
    message_thread_id: id.optional(),
    ...content.shape,
    reply_to_message: content.optional(),
  }),
});

// Telegram supplies a placeholder bot as "from" for anonymous group admins.
// Only the destination forum itself may speak through sender_chat.
function allowedSender(message: z.infer<typeof updateSchema>["message"]) {
  if (message.sender_chat) return message.sender_chat.id === message.chat.id;
  return message.from?.is_bot === false;
}

function parseRequest(
  message: z.infer<typeof updateSchema>["message"],
  tag: string,
) {
  const input = (message.text ?? message.caption ?? "").trim();
  const [first, second] = input.toLowerCase().split(/\s+/, 2);
  const mention = tag.toLowerCase();
  const commands = ["coin", "help", "vesting"];
  const action =
    first === mention
      ? second
      : commands.find((name) => first === "/" + name + mention);
  if (first !== mention && !action) return null;
  let key = reference(message);
  if (
    !key &&
    message.reply_to_message &&
    (!action || commands.includes(action))
  )
    key = reference(message.reply_to_message);
  if (action === "help" || !key) return { key: null, mode: "help" };
  return { key, mode: action === "vesting" ? "vesting" : "coin" };
}

type Send = (
  chat: number,
  replyTo: number,
  card: ReturnType<typeof scannerCard> & { animation?: Buffer },
) => Promise<void>;

export function scannerHandler(
  chats: ReadonlySet<number>,
  username: string,
  read: (key: string) => Promise<ScannerMarket | null>,
  vesting: (coin: ScannerMarket) => Promise<Parameters<typeof vestingCard>[1]>,
  send: Send,
  now = Date.now,
  snapshot: (coin: ScannerMarket) => Promise<Parameters<Send>[2]> = async (
    coin,
  ) => scannerCard(coin),
): TelegramHandler {
  const cache = new LRUCache<string, ScannerMarket | false>({
    max: 256,
    ttl: 10_000,
    fetchMethod: async (key) => (await read(key)) ?? false,
  });
  const schedules = new LRUCache<
    string,
    Parameters<typeof vestingCard>[1],
    ScannerMarket
  >({
    max: 64,
    ttl: 10_000,
    fetchMethod: (_key, _previous, { context }) => vesting(context),
  });
  const tag = "@" + username;
  const help = {
    text: [
      "<b>Blast Scanner</b>",
      tag + " &lt;coin link&gt; · Market",
      tag + " vesting &lt;coin link&gt; · Unlocks",
      "Or reply to a coin post with " + tag + " or " + tag + " vesting.",
      "Blast links, full Sui coin types and pool IDs work.",
    ].join("\n"),
    buttons: [],
  };
  const cooldown = new LRUCache<string, number>({ max: 1024 });
  const nextRead = new Map<number, number>();
  const nextReply = new Map<number, number>();
  const pending = new Set<number>();

  return async (update) => {
    const message = updateSchema.safeParse(update).data?.message;
    if (
      !message ||
      !chats.has(message.chat.id) ||
      pending.has(message.chat.id) ||
      !allowedSender(message) ||
      (message.is_topic_message && message.message_thread_id !== 1)
    )
      return;
    const chat = message.chat.id;
    const time = now();
    const age = time - message.date * 1000;
    if (age > 60_000 || age < -5000 || time < (nextReply.get(chat) ?? 0))
      return;
    const request = parseRequest(message, tag);
    if (!request) return;
    const { mode, key } = request;
    const replyTo = message.message_id;
    const prefix = chat + ":" + mode + ":";
    if (
      time < (cooldown.get(prefix + (key ?? "")) ?? 0) ||
      time < (nextRead.get(chat) ?? 0)
    )
      return;
    nextRead.set(chat, time + 1000);
    pending.add(chat);
    async function reply(card: Parameters<Send>[2], canonical?: string) {
      const at = now();
      if (
        at < (nextReply.get(chat) ?? 0) ||
        at < (cooldown.get(prefix + (canonical ?? key ?? "")) ?? 0)
      )
        return;
      nextReply.set(chat, at + 3000);
      for (const ref of [key ?? "", canonical ?? key ?? ""])
        cooldown.set(prefix + ref, at + 15_000);
      await send(chat, replyTo, card);
    }
    try {
      if (!key || mode === "help") return await reply(help);
      const coin = await cache.fetch(key);
      if (!coin) return;
      if (mode === "vesting") {
        const page = await schedules.fetch(coin.type, { context: coin });
        if (page)
          await reply(vestingCard(coin, page, BigInt(now())), coin.type);
      } else await reply(await snapshot(coin), coin.type);
    } catch {
      console.warn("telegram_scanner_reply_failed");
    } finally {
      pending.delete(chat);
    }
  };
}
