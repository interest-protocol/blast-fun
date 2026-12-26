import { timed } from "@blast/core/lib/metrics.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  isNotificationId,
  NOTIFICATION_UNREAD_NEWEST_PARAMETER,
  notificationIdSchema,
  SOCIAL_NOTIFICATION_READ_ROUTE,
  SOCIAL_NOTIFICATIONS_READ_ALL_ROUTE,
  SOCIAL_NOTIFICATIONS_ROUTE,
  SOCIAL_NOTIFICATIONS_UNREAD_ROUTE,
  type SocialNotificationUnread,
} from "@blast/core/modules/social/contracts/notifications.ts";
import { NOTIFICATION_SIGNALS_PARAMETER, SIGNAL_LIST_PARAMETER, SIGNAL_LISTS, SOCIAL_SIGNALS_ROUTE } from "@blast/core/modules/social/contracts/signals.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { z } from "zod";
import { readSocialBody, type SocialRouteKit, type SocialRequestContext } from "../route-kit/route.ts";
import { socialInput, socialParameter } from "../route-kit/validation.ts";
import { readSignals, readUnreadSignals } from "./signals.ts";
import {
  decodeNotificationCursor,
  markNotificationRead,
  markNotificationsRead,
  parseNotificationPage,
  readNotificationPage,
  readUnreadCount,
  readUnreadNewest,
} from "./store.ts";

export type SocialNotificationRoutesDependencies = Readonly<{
  kit: SocialRouteKit;
  /** Standalone reads on the primary (so a mark-read reads back at once). Without it reads run in a kit transaction. */
  database?: () => ReadableDatabase;
  now?: () => number;
}>;

/** A mark-read takes no body: an empty one or `{}` only. */
async function emptyBody(request: Request): Promise<void> {
  const body = new TextDecoder().decode(await readSocialBody(request, 64)).trim();
  if (body !== "" && body !== "{}") throw new SocialRouteError("invalid_request");
}

const asks = (context: SocialRequestContext, parameter: string) => new URL(context.request.url).searchParams.get(parameter) === "1";

const showsCoins = (context: SocialRequestContext) => !context.hiddenKinds.includes("trade_buy") && !context.hiddenKinds.includes("trade_sell");

/** A signal is mostly a coin's, so asking for signals asks for coins too. */
const includeCurves = (context: SocialRequestContext) =>
  showsCoins(context) && (asks(context, "curves") || asks(context, NOTIFICATION_SIGNALS_PARAMETER));

const signalListSchema = z.enum(SIGNAL_LISTS).nullable();
const readAllBody = z.strictObject({ through: notificationIdSchema });

/**
 * PostgreSQL compiles a statement it estimates to be costly, whatever it finds: the grouped page then took 12
 * seconds, 11.8 of them compiling, and 0.2 without. So the grouped reads, bounded as they are, always run in a
 * transaction that turns it off, and never on `database`, whose single statements cannot.
 */
const NO_JIT = { jit: false } as const;

async function notificationReadThrough(request: Request): Promise<string | null> {
  const body = await readSocialBody(request, 64);
  const type = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  let value: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(body).trim();
    if (text === "" || text === "{}") return null;
    if (type !== "application/json") throw new SocialRouteError("invalid_request");
    value = JSON.parse(text);
  } catch {
    throw new SocialRouteError("invalid_request");
  }
  return socialInput(readAllBody, value).through;
}

/**
 * The notification routes (contract in `contracts/notifications.ts`): the
 * signed-in account's own rows only, keyed by the account the kit resolved
 * (never by a provider identity), `Cache-Control: private, no-store`.
 *
 * - The page and the writes count in `social_notification` (per account).
 * - The unread count counts in `social_me_read`, like the account's other
 *   own reads. The shell reads it on load and focus; a visible tab polls it
 *   with `?newest=1` every minute to spot new alerts. The newest ID comes
 *   from the same statement: the unread index read from the top, above the
 *   "Mark all as read" watermark.
 *
 * - The Signals page counts in `social_notification` too. With `signals=1`
 *   the unread and mark-read answers count signals instead of notifications.
 *
 * Metrics: `social.notifications` with `operation` (`page`, `signals`,
 * `unread`, `unread_newest`, `unread_signals`, `read`, `read_all`) through `timed`, sampled for reads.
 */
export function createSocialNotificationRoutes(dependencies: SocialNotificationRoutesDependencies) {
  const { kit, database } = dependencies;
  const now = dependencies.now ?? Date.now;

  function read<Result>(
    context: Parameters<Parameters<SocialRouteKit["route"]>[1]>[0],
    label: string,
    operation: (db: ReadableDatabase) => Promise<Result>,
  ): Promise<Result> {
    return database ? operation(database()) : context.transaction((social) => operation(social), { label });
  }

  /** The signals reads: see `NO_JIT`. */
  function readGrouped<Result>(context: SocialRequestContext, label: string, operation: (db: ReadableDatabase) => Promise<Result>): Promise<Result> {
    return context.transaction((social) => operation(social), { label, ...NO_JIT });
  }

  const unreadSignals = (db: ReadableDatabase, context: SocialRequestContext) =>
    readUnreadSignals(db, context.account!.account_id, now(), showsCoins(context));

  /** What is left after a mark-read, in what the caller counts: signals (`signals=1`), else notifications. */
  async function unreadOf(db: ReadableDatabase, context: SocialRequestContext): Promise<number> {
    if (asks(context, NOTIFICATION_SIGNALS_PARAMETER)) return (await unreadSignals(db, context)).unread_count;
    return readUnreadCount(db, context.account!.account_id, includeCurves(context));
  }

  return Object.freeze({
    page: Object.freeze({
      GET: kit.route(
        { name: SOCIAL_NOTIFICATIONS_ROUTE, auth: "account", account: "required", bucket: "social_notification", cache: "private" },
        async (context) => {
          const page = parseNotificationPage(new URL(context.request.url).searchParams);
          const accountId = context.account!.account_id;
          const curves = includeCurves(context);
          const body = await timed(
            "social.notifications",
            () => read(context, "social.notifications_page", (db) => readNotificationPage(db, accountId, page, now(), curves)),
            { operation: "page" },
            { sampleRate: 0.1 },
          );
          return context.json(body);
        },
      ),
    }),
    signals: Object.freeze({
      GET: kit.route(
        { name: SOCIAL_SIGNALS_ROUTE, auth: "account", account: "required", bucket: "social_notification", cache: "private" },
        async (context) => {
          const { searchParams } = new URL(context.request.url);
          const cursor = searchParams.get("cursor");
          const before = cursor === null ? null : decodeNotificationCursor(cursor);
          const list = socialParameter(signalListSchema, searchParams.get(SIGNAL_LIST_PARAMETER), SIGNAL_LIST_PARAMETER);
          const body = await timed(
            "social.notifications",
            () => readGrouped(context, "social.signals", (db) => readSignals(db, context.account!.account_id, before, now(), showsCoins(context), list)),
            { operation: "signals" },
            { sampleRate: 0.1 },
          );
          return context.json(body);
        },
      ),
    }),
    unread: Object.freeze({
      GET: kit.route(
        { name: SOCIAL_NOTIFICATIONS_UNREAD_ROUTE, auth: "account", account: "required", bucket: "social_me_read", cache: "private" },
        async (context) => {
          const accountId = context.account!.account_id;
          const newest = asks(context, NOTIFICATION_UNREAD_NEWEST_PARAMETER);
          if (asks(context, NOTIFICATION_SIGNALS_PARAMETER)) {
            const { unread_count, newest_unread_id } = await timed(
              "social.notifications",
              () => readGrouped(context, "social.signals_unread", (db) => unreadSignals(db, context)),
              { operation: "unread_signals" },
              { sampleRate: 0.05 },
            );
            return context.json(newest ? { unread_count, newest_unread_id } : { unread_count });
          }
          if (newest) {
            const body = await timed(
              "social.notifications",
              () => read(context, "social.notifications_unread", (db) => readUnreadNewest(db, accountId, includeCurves(context))),
              { operation: "unread_newest" },
              { sampleRate: 0.05 },
            );
            return context.json(body);
          }
          const unread = await timed(
            "social.notifications",
            () => read(context, "social.notifications_unread", (db) => readUnreadCount(db, accountId, includeCurves(context))),
            { operation: "unread" },
            { sampleRate: 0.05 },
          );
          return context.json({ unread_count: unread } satisfies SocialNotificationUnread);
        },
      ),
    }),
    /** `POST …/{id}/read`: the id is the path's second-to-last segment. */
    markRead: Object.freeze({
      POST: kit.route(
        { name: SOCIAL_NOTIFICATION_READ_ROUTE, auth: "account", account: "required", bucket: "social_notification", cache: "private" },
        async (context) => {
          await emptyBody(context.request);
          const id = new URL(context.request.url).pathname.split("/").at(-2) ?? "";
          if (!isNotificationId(id)) throw new SocialRouteError("not_found");
          const accountId = context.account!.account_id;
          const curves = includeCurves(context);
          const unread = await timed(
            "social.notifications",
            () =>
              context.transaction(async (social) => {
                if (!(await markNotificationRead(social, accountId, id, curves))) throw new SocialRouteError("not_found");
                return unreadOf(social, context);
              }, { label: "social.notifications_read", ...NO_JIT }),
            { operation: "read" },
          );
          return context.json({ unread_count: unread } satisfies SocialNotificationUnread);
        },
      ),
    }),
    readAll: Object.freeze({
      POST: kit.route(
        { name: SOCIAL_NOTIFICATIONS_READ_ALL_ROUTE, auth: "account", account: "required", bucket: "social_notification", cache: "private" },
        async (context) => {
          const through = await notificationReadThrough(context.request);
          const accountId = context.account!.account_id;
          const curves = includeCurves(context);
          const unread = await timed(
            "social.notifications",
            () =>
              context.transaction(async (social) => {
                await markNotificationsRead(social, accountId, through, curves);
                return unreadOf(social, context);
              }, { label: "social.notifications_read_all", ...NO_JIT }),
            { operation: "read_all" },
          );
          return context.json({ unread_count: unread } satisfies SocialNotificationUnread);
        },
      ),
    }),
  });
}
