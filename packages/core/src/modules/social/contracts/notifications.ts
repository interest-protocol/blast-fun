import type { FeedReadonly } from "./items.ts";
import { z } from "zod";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";

/**
 * The notifications contract (canonical UI §13, owner decision OA-11). Every
 * route is the signed-in account's own data: `auth: "account"`, an account
 * required, `Cache-Control: private, no-store`.
 *
 * - `GET /api/social/me/notifications?cursor=&limit=`: a page, newest event
 *   first (`notification-page`), with the unread count.
 * - `GET /api/social/me/notifications/unread`: the unread count only
 *   (`notification-unread-response`), for the shell's badge. With
 *   `?newest=1` it also names the newest unread notification
 *   (`notification-unread-newest-response`), so a tab can spot a new alert
 *   without reading the list.
 * - `POST /api/social/me/notifications/{id}/read`: marks one read.
 * - `POST /api/social/me/notifications/read`: marks notifications through the
 *   fetched ID in `{ through }`. Older clients with an empty body mark all read.
 *   Both answer `notification-unread-response`; repeating either is harmless.
 *
 * Passing curves=1 on page, unread and mark-read requests includes Blast
 * launches. Passing signals=1 on unread and mark-read requests counts signals
 * (the rows of the Signals page, `signals.ts`) instead of notifications, and
 * includes Blast launches as curves=1 does.
 *
 * Kinds and the switch (`social_notification_preferences`, 0059) that turns
 * each source off:
 *
 * | kind | source | switch |
 * | --- | --- | --- |
 * | `fill` | a followed or backed sale passes a backer milestone (`participant_milestones`) or 80% of its target | `almost_full` |
 * | `follow` | an account the recipient follows, or the dev of a coin the recipient follows, acts: a trade, a launch, a creator fee or cap claim, a vesting or vesting claim, an airdrop or transfer (`data.action`). One row per event however many follows reach it | `people_you_follow` |
 * | `claim` | a backed sale migrates (tokens) or is cancelled (refunds), not yet claimed | `claims_open` |
 * | `funded` | a backed sale is funded | `funded` |
 * | `soon` | a followed sale opens within the hour (`opens_soon`); a backed open sale closes within the hour (`last_hour`) | `opens_soon`, `last_hour` |
 * | `unlock` | a backed sale's team vesting starts within the lead time | `unlocks` |
 * | `call_up` | a sale the recipient called (a named commit, OA-9) trades past +50%, +100%, +200%, +500% or +1,000% over its entry price, the highest threshold crossed and only once each | `call_moves` |
 * | `graduated` | a coin's curve fills and it trades on a pool: everyone who bought it on its curve and everyone following it, once each | `funded` |
 */

export const NOTIFICATION_KINDS = [
  "fill",
  "follow",
  "claim",
  "funded",
  "soon",
  "unlock",
  "call_up",
  "graduated",
] as const;

/**
 * The kinds V2 writes and reads. Curve coins: `follow` and `graduated` (Jose,
 * 2026-12-11). Every other coin action (sells, launches, creator claims,
 * vesting, airdrops; Jose, 2026-12-18) is a `follow` too, so no tab open on an
 * older bundle meets a kind it cannot parse. Presales tell their backers whether they succeeded or failed
 * (Jose, 2026-12-17): `funded`, and `claim` for tokens or a refund. The other
 * presale kinds (`fill`, `soon`, `unlock`) are not generated, and neither is
 * `call_up`, whose entry price came from a sale's claims; rows written before
 * that stay in the table until retention clears them and the reads leave them
 * out.
 *
 * A tab already open on the previous bundle cannot read a page that carries
 * `graduated` or `coin`: the item schema is strict and its kind enum had
 * neither, so one such item makes that tab reject the whole page until it
 * reloads. The page's own error state offers a retry, which does not help
 * until the reload happens. That is the cost of a new kind while the item
 * schema stays strict, and it is worth knowing before the next kind.
 */
export const LIVE_NOTIFICATION_KINDS = ["follow", "graduated", "funded", "claim"] as const;
export type LiveNotificationKind = (typeof LIVE_NOTIFICATION_KINDS)[number];
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const SOCIAL_NOTIFICATIONS_ROUTE = "GET /api/social/me/notifications";
export const SOCIAL_NOTIFICATIONS_PATH = "/api/social/me/notifications";
export const SOCIAL_NOTIFICATIONS_UNREAD_ROUTE = "GET /api/social/me/notifications/unread";
export const SOCIAL_NOTIFICATIONS_UNREAD_PATH = "/api/social/me/notifications/unread";
export const SOCIAL_NOTIFICATION_READ_ROUTE = "POST /api/social/me/notifications/{id}/read";
export const SOCIAL_NOTIFICATIONS_READ_ALL_ROUTE = "POST /api/social/me/notifications/read";
export const SOCIAL_NOTIFICATIONS_READ_ALL_PATH = "/api/social/me/notifications/read";

export const NOTIFICATION_PAGE_DEFAULT_LIMIT = 30;
export const NOTIFICATION_PAGE_MAX_LIMIT = 50;
/** The unread count stops at this; the badge shows `99+` above 99. */
export const NOTIFICATION_UNREAD_CAP = 100;

/** A notification id: the row's positive integer id, as decimal text. */
export const NOTIFICATION_ID_PATTERN = /^[1-9][0-9]{0,18}$/;
const MAX_NOTIFICATION_ID = 9_223_372_036_854_775_807n;

/** A positive ID that fits the notification table's signed BIGINT column. */
export const notificationIdSchema = z
  .string()
  .regex(NOTIFICATION_ID_PATTERN)
  .pipe(z.string().refine((value) => BigInt(value) <= MAX_NOTIFICATION_ID));

export function isNotificationId(value: unknown): value is string {
  return notificationIdSchema.safeParse(value).success;
}

export type NotificationPresale = FeedReadonly<
  z.infer<(typeof socialNotificationSchema.shape.presale.options)[1]>
>;

/** The coin a notification is about, on its curve or past it. */
export type NotificationCoin = FeedReadonly<
  z.infer<ReturnType<(typeof socialNotificationSchema.shape.coin)["unwrap"]>["options"][1]>
>;

/** The account a `follow` notification is about (its public identity). */
export type NotificationActor = FeedReadonly<
  z.infer<(typeof socialNotificationSchema.shape.actor.options)[1]>
>;

export type SocialNotification = FeedReadonly<z.infer<typeof socialNotificationSchema>>;

export type SocialNotificationPage = FeedReadonly<z.infer<typeof socialNotificationWirePageSchema>>;

export const socialNotificationUnreadSchema = z
  .strictObject({
    unread_count: z.number().int().nonnegative().max(NOTIFICATION_UNREAD_CAP),
  })
  .meta({
    title: "The caller's unread notification count",
    description: `GET /api/social/me/notifications/unread, POST /api/social/me/notifications/{id}/read and POST /api/social/me/notifications/read 200: unread notifications, capped at ${NOTIFICATION_UNREAD_CAP}.`,
  });

export type SocialNotificationUnread = Readonly<z.infer<typeof socialNotificationUnreadSchema>>;

/** The query parameter that asks the unread route for `newest_unread_id` too; older callers never send it. */
export const NOTIFICATION_UNREAD_NEWEST_PARAMETER = "newest";

export const socialNotificationUnreadNewestSchema = socialNotificationUnreadSchema
  .extend({
    newest_unread_id: z.xor([z.null(), z.string().regex(NOTIFICATION_ID_PATTERN)]),
  })
  .meta({
    title: "The caller's unread count and newest unread notification",
    description: `GET /api/social/me/notifications/unread?newest=1 200: the unread count (capped at ${NOTIFICATION_UNREAD_CAP}) and the highest unread notification id, or null when none is unread.`,
  });

/** A backend from before `?newest=1` answers the count alone; the poll then only updates the count. */
export const socialNotificationUnreadResultSchema = z.union([socialNotificationUnreadNewestSchema, socialNotificationUnreadSchema]);

export type SocialNotificationUnreadNewest = Readonly<z.infer<typeof socialNotificationUnreadNewestSchema>>;

export const socialNotificationPageSchema = z
  .strictObject({
    items: z
      .array(
        z.strictObject({
          id: z.string().regex(/^[1-9][0-9]{0,18}$/),
          kind: z.enum(NOTIFICATION_KINDS),
          title: z
            .string()
            .min(1)
            .refine((value) => Array.from(value).length <= 300)
            .meta({ maxLength: 300 }),
          sub: z
            .string()
            .refine((value) => Array.from(value).length <= 600)
            .meta({ maxLength: 600 }),
          occurred_at_ms: z.number().min(0).refine(Number.isInteger).meta({ type: "integer" }),
          read: z.boolean(),
          href: z.string().regex(/^\//),
          presale: z.xor([
            z.null(),
            z.strictObject({
              presale_id: z.string().regex(SUI_OBJECT_ID_PATTERN),
              name: z.string(),
              symbol: z.string(),
              icon_url: z.string(),
              coin_type: z
                .string()
                .min(1)
                .meta({
                  description: "Canonical sale coin type; optional for older cached responses.",
                })
                .optional(),
            }),
          ]),
          /**
           * The coin the notification is about, on its bonding curve or past
           * it: `coin_key` addresses its page (`/coin/<coin_key>`). Absent on
           * a row written before V2, which carries `presale` instead.
           */
          coin: z
            .xor([
              z.null(),
              z.strictObject({
                coin_key: z.string().regex(SUI_OBJECT_ID_PATTERN),
                name: z.string(),
                symbol: z.string(),
                icon_url: z.string(),
                coin_type: z.string().min(1).optional(),
              }),
            ])
            .optional(),
          actor: z.xor([
            z.null(),
            z.strictObject({
              callsign: z.string().regex(/^[a-z0-9][a-z0-9_]{1,18}[a-z0-9]$/),
              display_name: z.xor([z.null(), z.string()]),
              avatar_url: z.xor([z.null(), z.string()]),
              verified: z.boolean(),
            }),
          ]),
        }),
      )
      .max(50),
    next_cursor: z.xor([
      z.null(),
      z
        .string()
        .min(1)
        .refine((value) => Array.from(value).length <= 256)
        .meta({ maxLength: 256 }),
    ]),
    unread_count: z.number().min(0).max(100).refine(Number.isInteger).meta({ type: "integer" }),
  })
  .meta({
    title: "A page of the caller's notifications",
    description:
      "GET /api/social/me/notifications 200: newest event first (keyset), the next page's cursor and the unread count (capped at 100).",
  });

// Read-time copy includes the complete quoted why and chain-provided sale name.
// The published 300/600 bounds predate that producer and do not constrain its output.
export const socialNotificationSchema = socialNotificationPageSchema.shape.items.element.extend({
  title: z.string(),
  sub: z.string(),
});

/**
 * One row as a browser should read it: unknown fields kept rather than
 * refused, the way every other V2 read does it (`appHomeCoinSchema`), because
 * a response schema rejects only wrong fields (Jose, 2026-12-04). The kind
 * stays an enum — a row whose kind this bundle has no words or badge for
 * cannot be drawn, so it is dropped below.
 */
const wireNotificationSchema = z.looseObject(socialNotificationSchema.shape);

/**
 * The page a browser reads. A row it cannot parse is left out; the page still
 * renders the rest.
 *
 * The strict `socialNotificationPageSchema` above is what the published JSON
 * schema and the route tests hold the server to, so a server that emits the
 * wrong shape is still caught there. Here the reader is what matters, and a
 * reader losing every notification over one row it does not recognize is a
 * worse answer than losing that row: a kind added while a tab is open used to
 * blank the whole page until a reload.
 */
export const socialNotificationWirePageSchema = socialNotificationPageSchema.extend({
  items: z
    .array(z.unknown())
    .max(NOTIFICATION_PAGE_MAX_LIMIT)
    .transform((rows) => rows.flatMap((row) => {
      const parsed = wireNotificationSchema.safeParse(row);
      return parsed.success ? [parsed.data] : [];
    })),
});
