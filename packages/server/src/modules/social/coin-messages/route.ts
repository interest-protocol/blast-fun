import { z } from "zod";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SOCIAL_CALLSIGN_PATTERN } from "@blast/core/modules/social/contracts/accounts.ts";
import {
  accountReportSchema,
  ACCOUNT_BLOCK_PATH,
  ACCOUNT_BLOCK_PREFIX,
  ACCOUNT_BLOCKS_PATH,
  ACCOUNT_REPORTS_PATH,
  COIN_MESSAGE_PATH,
  COIN_MESSAGE_PREFIX,
  COIN_MESSAGES_ACCEPT_PATH,
  COIN_MESSAGES_PAGE_DEFAULT,
  COIN_MESSAGES_PAGE_MAX,
  COIN_MESSAGES_PATH,
  COIN_MESSAGES_READ_PATH,
  COIN_MESSAGES_UNREAD_PATH,
  coinMessageBoxSchema,
  coinMessageSendSchema,
  coinMessagesAcceptSchema,
  coinMessagesReadSchema,
  type AccountBlocks,
  type AccountReported,
  type CoinMessageSent,
} from "@blast/core/modules/social/contracts/coin-messages.ts";
import { socialRequestIdSchema } from "@blast/core/modules/social/contracts/primitives.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { validateWhy } from "@blast/core/modules/social/whys/validate.ts";
import { accountIdOf } from "../accounts/lookup.ts";
import { followPathParameter } from "../follows/route.ts";
import { followableAccountIdOf } from "../follows/store.ts";
import { readSocialJsonWithSchema, type SocialRequestContext, type SocialRouteKit } from "../route-kit/route.ts";
import { socialParameter, socialSingle } from "../route-kit/validation.ts";
import {
  acceptCoinMessages,
  blockAccount,
  dismissCoinMessage,
  markCoinMessagesRead,
  readAccountBlocks,
  readCoinMessages,
  readCoinMessageUnread,
  reportAccount,
  sendCoinMessage,
  unblockAccount,
  type CoinMessageCursor,
  type CoinMessageQuery,
  type SentCoin,
} from "./store.ts";

const MESSAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const cursorSchema = z.tuple([z.string().regex(/^(0|[1-9][0-9]{0,15})$/), socialRequestIdSchema]);
const limitSchema = z.string().regex(/^[1-9][0-9]?$/).transform(Number).pipe(z.number().max(COIN_MESSAGES_PAGE_MAX));

function cursorOf(raw: string): CoinMessageCursor {
  let value: unknown = null;
  try {
    value = JSON.parse(Buffer.from(raw.slice(0, 200), "base64url").toString("utf8"));
  } catch {
    // Not a cursor of ours: the schema refuses it below.
  }
  const [atUs, messageId] = socialParameter(cursorSchema, value, "cursor");
  return { atUs, messageId };
}

function queryOf(request: Request): CoinMessageQuery {
  const params = new URL(request.url).searchParams;
  const limit = socialSingle(params, "limit");
  const cursor = socialSingle(params, "cursor");
  return {
    box: socialParameter(coinMessageBoxSchema, socialSingle(params, "box") ?? "inbox", "box"),
    limit: limit === null ? COIN_MESSAGES_PAGE_DEFAULT : socialParameter(limitSchema, limit, "limit"),
    cursor: cursor === null ? null : cursorOf(cursor),
  };
}

function noContent(context: SocialRequestContext): Response {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store", "X-Request-ID": context.requestId } });
}

/**
 * Direct messages, blocks and reports (contract in `contracts/coin-messages.ts`). Private to the account: reads run on the
 * primary, and no answer tells a sender that their message was read or removed, or that they are blocked.
 */
export function createCoinMessageRoutes(dependencies: Readonly<{
  kit: SocialRouteKit;
  database: () => ReadableDatabase;
  findBlockedTerm: (text: string) => Promise<string | null>;
  /** What a send needs to know of its coin beyond our own database. It never fails. */
  sentCoinOf: (coinKey: string) => Promise<SentCoin>;
}>) {
  const { kit, database, findBlockedTerm, sentCoinOf } = dependencies;
  const read = (path: string) =>
    ({ name: `GET ${path}`, auth: "account", account: "required", bucket: "social_message", cache: "private" }) as const;
  const write = (method: string, path: string) =>
    ({ name: `${method} ${path}`, auth: "account", account: "required", bucket: "social_message" }) as const;

  async function noteOf(raw: string | null | undefined): Promise<string | null> {
    if (!raw?.trim()) return null;
    const checked = validateWhy(raw);
    if (!checked.ok) throw new SocialRouteError("message_note_invalid");
    if ((await findBlockedTerm(checked.text)) !== null) throw new SocialRouteError("blocked_term", { extra: { field: "note" } });
    return checked.text;
  }
  const blockedCallsign = (request: Request) => followPathParameter(request, ACCOUNT_BLOCK_PREFIX, SOCIAL_CALLSIGN_PATTERN, "callsign");

  return Object.freeze({
    list: kit.route(read(COIN_MESSAGES_PATH), async (context) =>
      context.json(await readCoinMessages(database(), context.account!.account_id, queryOf(context.request)))),
    unread: kit.route(read(COIN_MESSAGES_UNREAD_PATH), async (context) =>
      context.json(await readCoinMessageUnread(database(), context.account!.account_id))),
    send: kit.route(write("POST", COIN_MESSAGES_PATH), async (context) => {
      const body = await readSocialJsonWithSchema(context.request, coinMessageSendSchema);
      const note = await noteOf(body.note);
      const senderId = context.account!.account_id;
      const coin = await sentCoinOf(body.coin_key);
      const { created, ...sent } = await context.transaction(async (social) => {
        const recipientId = await followableAccountIdOf(social, body.to);
        if (recipientId === senderId) throw new SocialRouteError("cannot_message_self");
        return sendCoinMessage(social, { messageId: body.message_id, senderId, recipientId, coinKey: body.coin_key, note, coin });
      }, { label: "social.message_send" });
      return context.json(sent satisfies CoinMessageSent, created ? 201 : 200);
    }),
    markRead: kit.route(write("POST", COIN_MESSAGES_READ_PATH), async (context) => {
      const body = await readSocialJsonWithSchema(context.request, coinMessagesReadSchema);
      await context.transaction((social) => markCoinMessagesRead(social, context.account!.account_id, body.message_ids), { label: "social.message_read" });
      return noContent(context);
    }),
    accept: kit.route(write("POST", COIN_MESSAGES_ACCEPT_PATH), async (context) => {
      const body = await readSocialJsonWithSchema(context.request, coinMessagesAcceptSchema);
      await context.transaction(async (social) => {
        const senderId = await accountIdOf(social, body.from);
        if (senderId === null) throw new SocialRouteError("not_found");
        await acceptCoinMessages(social, context.account!.account_id, senderId);
      }, { label: "social.message_accept" });
      return noContent(context);
    }),
    dismiss: kit.route(write("DELETE", COIN_MESSAGE_PATH), async (context) => {
      const messageId = followPathParameter(context.request, COIN_MESSAGE_PREFIX, MESSAGE_ID, "message_id");
      await context.transaction((social) => dismissCoinMessage(social, context.account!.account_id, messageId), { label: "social.message_dismiss" });
      return noContent(context);
    }),
    blocks: kit.route(read(ACCOUNT_BLOCKS_PATH), async (context) =>
      context.json({ blocked: [...(await readAccountBlocks(database(), context.account!.account_id))] } satisfies AccountBlocks)),
    block: kit.route(write("PUT", ACCOUNT_BLOCK_PATH), async (context) => {
      const callsign = blockedCallsign(context.request);
      const blockerId = context.account!.account_id;
      await context.transaction(async (social) => {
        const blockedId = await accountIdOf(social, callsign);
        if (blockedId === null) throw new SocialRouteError("not_found");
        if (blockedId === blockerId) throw new SocialRouteError("cannot_block_self");
        await blockAccount(social, blockerId, blockedId);
      }, { label: "social.block" });
      return noContent(context);
    }),
    unblock: kit.route(write("DELETE", ACCOUNT_BLOCK_PATH), async (context) => {
      const callsign = blockedCallsign(context.request);
      await context.transaction(async (social) => {
        const blockedId = await accountIdOf(social, callsign);
        if (blockedId === null) throw new SocialRouteError("not_found");
        await unblockAccount(social, context.account!.account_id, blockedId);
      }, { label: "social.unblock" });
      return noContent(context);
    }),
    report: kit.route({ name: `POST ${ACCOUNT_REPORTS_PATH}`, auth: "account", account: "required", bucket: "social_report" }, async (context) => {
      const body = await readSocialJsonWithSchema(context.request, accountReportSchema);
      const reporterId = context.account!.account_id;
      const { created } = await context.transaction(async (social) => {
        const reportedId = await accountIdOf(social, body.callsign);
        if (reportedId === null) throw new SocialRouteError("not_found");
        if (reportedId === reporterId) throw new SocialRouteError("cannot_report_self");
        return reportAccount(social, { reporterId, reportedId, messageId: body.message_id ?? null, reason: body.reason || null });
      }, { label: "social.report" });
      return context.json({ already_reported: !created } satisfies AccountReported, created ? 201 : 200);
    }),
  });
}
