import { z } from "zod";

import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { reportReasonSchema } from "./whys.ts";
import { socialCallsignSchema, socialCoinTypeSchema, socialCountSchema, socialRequestIdSchema } from "./primitives.ts";

/**
 * Direct messages: a coin with a short note, from one account to another (docs/social/iphone-app-server.md).
 * People the reader follows, accepted or has messaged write to the inbox; everyone else's messages are requests.
 */
export const COIN_MESSAGES_PATH = "/api/social/me/messages";
export const COIN_MESSAGES_UNREAD_PATH = "/api/social/me/messages/unread";
export const COIN_MESSAGES_READ_PATH = "/api/social/me/messages/read";
export const COIN_MESSAGES_ACCEPT_PATH = "/api/social/me/messages/accept";
export const COIN_MESSAGE_PREFIX = "/api/social/me/messages/";
export const COIN_MESSAGE_PATH = "/api/social/me/messages/:message_id";
export const ACCOUNT_BLOCKS_PATH = "/api/social/me/blocks";
export const ACCOUNT_BLOCK_PREFIX = "/api/social/me/blocks/";
export const ACCOUNT_BLOCK_PATH = "/api/social/me/blocks/:callsign";
export const ACCOUNT_REPORTS_PATH = "/api/social/me/reports";

export const COIN_MESSAGES_PAGE_DEFAULT = 30;
export const COIN_MESSAGES_PAGE_MAX = 50;
/** Messages one account may send in 24 hours, and how many of them may open a talk with a stranger. */
export const COIN_MESSAGES_PER_DAY = 50;
export const COIN_MESSAGE_STRANGERS_PER_DAY = 10;
/** Unread counts stop here; the app shows "99+". */
export const COIN_MESSAGES_UNREAD_MAX = 100;
export const ACCOUNT_BLOCK_LIMIT = 500;

export const coinMessageBoxSchema = z.enum(["inbox", "requests"]);
export type CoinMessageBox = z.infer<typeof coinMessageBoxSchema>;

const personSchema = z.object({
  callsign: socialCallsignSchema,
  display_name: z.string().nullable(),
  avatar_url: z.string().nullable(),
  verified: z.boolean(),
});
export type CoinMessagePerson = Readonly<z.infer<typeof personSchema>>;

/** A presale id or a coin type, as the Watchlist saves it. */
export const coinMessageKeySchema = z.union([z.string().regex(SUI_OBJECT_ID_PATTERN), socialCoinTypeSchema]);

export const coinMessageSendSchema = z.strictObject({
  message_id: socialRequestIdSchema,
  to: socialCallsignSchema,
  coin_key: coinMessageKeySchema,
  /** Plain text under the thesis rules: one line, 280 characters, no links. */
  note: z.string().nullable().optional(),
});
export type CoinMessageSend = Readonly<z.infer<typeof coinMessageSendSchema>>;

export const coinMessageSentSchema = z.object({ message_id: socialRequestIdSchema, at_ms: socialCountSchema });
export type CoinMessageSent = Readonly<z.infer<typeof coinMessageSentSchema>>;

export const coinMessagesReadSchema = z.strictObject({ message_ids: z.array(socialRequestIdSchema).min(1).max(COIN_MESSAGES_PAGE_MAX) });

/** Whose messages move from the requests to the inbox. */
export const coinMessagesAcceptSchema = z.strictObject({ from: socialCallsignSchema });

export const coinMessageUnreadSchema = z.object({
  unread: socialCountSchema.max(COIN_MESSAGES_UNREAD_MAX),
  unread_requests: socialCountSchema.max(COIN_MESSAGES_UNREAD_MAX),
});
export type CoinMessageUnread = Readonly<z.infer<typeof coinMessageUnreadSchema>>;

export const coinMessagesPageSchema = z.object({
  messages: z.array(z.object({
    message_id: socialRequestIdSchema,
    from: personSchema,
    coin_key: coinMessageKeySchema,
    note: z.string().nullable(),
    /** The coin's market cap when it was sent, to the cent; null when unknown, as for a presale. */
    sent_market_cap_usd: z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/).nullable(),
    at_ms: socialCountSchema,
    read: z.boolean(),
  })),
  next_cursor: z.string().nullable(),
});
export type CoinMessagesPage = Readonly<z.infer<typeof coinMessagesPageSchema>>;

export const accountBlocksSchema = z.object({ blocked: z.array(personSchema) });
export type AccountBlocks = Readonly<z.infer<typeof accountBlocksSchema>>;

/** Flags a person, or one message they sent to the reader, for the Blast team. Blocks nobody. */
export const accountReportSchema = z.strictObject({
  callsign: socialCallsignSchema,
  message_id: socialRequestIdSchema.optional(),
  reason: reportReasonSchema.optional(),
});
export const accountReportedSchema = z.object({ already_reported: z.boolean() });
export type AccountReported = Readonly<z.infer<typeof accountReportedSchema>>;
