import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { LAUNCH_LIFECYCLES } from "@blast/core/modules/launchpad-contract/discovery-views.ts";
import { z } from "zod";
import { SMALL_TRADE_USD } from "./coin-market.ts";
import { financialDecimalSchema } from "./financial-wire.ts";
import type { FeedReadonly } from "./items.ts";
import { NOTIFICATION_ID_PATTERN, socialNotificationSchema } from "./notifications.ts";
import { PRESALE_PHASES } from "./presales.ts";
import { socialCountSchema } from "./primitives.ts";

/**
 * The Signals page: the caller's notifications grouped into things worth a
 * look, instead of one line per event. `auth: "account"`, the caller's own
 * data only, `Cache-Control: private, no-store`.
 *
 * `GET /api/social/me/signals?cursor=`: one window of up to `SIGNALS_WINDOW_DAYS`
 * days that starts at the newest event before the cursor, so an older page is
 * never empty.
 *
 * - `trades`: one row per coin and side, however many trades it took. Each row
 *   carries every person's own share, so picking a person needs no second read.
 * - `bonding` and `presales`: one row per coin or sale with its state **now**.
 *   The newest notification about it supplies the words.
 * - `payouts`: money the caller received (an invite share).
 * - `moves`: what else a followed person or coin's dev did (vesting, airdrops,
 *   creator claims).
 *
 * One signal is one row. `new` and the bell (`?signals=1` on the unread and
 * mark-read routes) count rows, never trades.
 */
export const SOCIAL_SIGNALS_ROUTE = "GET /api/social/me/signals";
export const SOCIAL_SIGNALS_PATH = "/api/social/me/signals";
/** The query parameter that makes the unread count and the mark-read answers count signals. */
export const NOTIFICATION_SIGNALS_PARAMETER = "signals";

export const SIGNALS_WINDOW_DAYS = 7;
/** Trades worth less than this together are not a signal. Unknown dollars are shown. */
export const SIGNAL_MIN_USD = SMALL_TRADE_USD;
/** The people one row names, the largest first. */
export const SIGNAL_PEOPLE_MAX = 50;
/** The rows of each other list on one page, the newest first. */
export const SIGNAL_NOTES_MAX = 50;

const nullable = <Schema extends z.ZodType>(schema: Schema) => z.xor([z.null(), schema]);

const totals = {
  trades: socialCountSchema.min(1),
  usd: nullable(financialDecimalSchema).meta({ description: "The dollars at each trade's own time, or null when any of them is unknown." }),
  price_usd: nullable(financialDecimalSchema).meta({ description: "The average dollars paid per whole coin, for the change since; null when unknown." }),
  first_ms: socialCountSchema,
  last_ms: socialCountSchema,
  new: z.boolean(),
};

const signalPersonSchema = z.strictObject({
  /** Null for a coin's dev without a public Blast account. */
  account: nullable(socialNotificationSchema.shape.actor.options[1]),
  dev: z.boolean(),
  ...totals,
});

const signalTradeSchema = z.strictObject({
  side: z.enum(["buy", "sell"]),
  coin: z.strictObject({
    coin_key: z.string().regex(SUI_OBJECT_ID_PATTERN),
    coin_type: z.string().min(1),
    name: z.string(),
    symbol: z.string(),
    icon_url: z.string(),
  }),
  ...totals,
  people: z.array(signalPersonSchema).max(SIGNAL_PEOPLE_MAX),
});

const signalBondingSchema = z.strictObject({
  note: socialNotificationSchema,
  new: z.boolean(),
  curve: nullable(z.strictObject({
    lifecycle: z.enum(LAUNCH_LIFECYCLES),
    progress_bps: nullable(socialCountSchema.max(10_000)),
    quote_remaining: nullable(z.string().regex(/^[0-9]+$/)),
    quote_symbol: nullable(z.string()),
    quote_decimals: nullable(socialCountSchema),
  })),
});

const signalPresaleSchema = z.strictObject({
  note: socialNotificationSchema,
  new: z.boolean(),
  phase: z.enum(PRESALE_PHASES),
  start_ms: nullable(socialCountSchema),
  end_ms: nullable(socialCountSchema),
  /** Raised over target; above 10,000 when oversubscribed, null without a target. */
  filled_bps: nullable(socialCountSchema),
  people: z.array(signalPersonSchema).max(SIGNAL_PEOPLE_MAX),
});

export const socialSignalsSchema = z
  .strictObject({
    /** The oldest event the page covers; null when the caller has none. */
    from_ms: nullable(socialCountSchema),
    next_cursor: nullable(z.string().min(1).max(256)),
    /** Pass it as `through` to the mark-all-read route: it covers what this page read. */
    read_through: nullable(z.string().regex(NOTIFICATION_ID_PATTERN)),
    trades: z.array(signalTradeSchema),
    bonding: z.array(signalBondingSchema).max(SIGNAL_NOTES_MAX),
    presales: z.array(signalPresaleSchema).max(SIGNAL_NOTES_MAX),
    payouts: z.array(socialNotificationSchema).max(SIGNAL_NOTES_MAX),
    moves: z.array(socialNotificationSchema).max(SIGNAL_NOTES_MAX),
  })
  .meta({
    title: "The caller's signals",
    description: "GET /api/social/me/signals 200: the caller's notifications of one window grouped by coin, side and sale, newest first.",
  });

export type SocialSignals = FeedReadonly<z.infer<typeof socialSignalsSchema>>;
export type SignalTrade = SocialSignals["trades"][number];
export type SignalPerson = SignalTrade["people"][number];
