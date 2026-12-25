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
 * `GET /api/social/me/signals?cursor=`: the last `SIGNALS_WINDOW_DAYS` days, or
 * that many from the newest event before the cursor when it is older.
 *
 * - `trades`: one row per coin and side, however many trades it took. Each row
 *   carries every person's own share, so picking a person needs no second read.
 *   A dev's sales are notified at most once an hour or so, and add up here all
 *   the same.
 * - `bonding` and `presales`: one row per coin or sale with its state **now**.
 *   The newest notification about it supplies the words.
 * - `payouts`: money the caller received (an invite share).
 * - `moves`: what else a followed person or coin's dev did (vesting, airdrops,
 *   creator claims).
 *
 * With `&list=` the page starts at the newest event before the cursor that
 * gives that list a row the pages before do not have, and `next_cursor` is set
 * only when an older one does. Trades under `SIGNAL_MIN_USD` that are a row only
 * together show on a page that another one opens, and set no cursor. The page
 * still holds the whole window: a bonding row's people are its buys, and a coin
 * of an earlier page can be on it again with an older note.
 *
 * One signal is one row. `new` and the bell (`?signals=1` on the unread and
 * mark-read routes) count rows, never trades.
 */
export const SOCIAL_SIGNALS_ROUTE = "GET /api/social/me/signals";
export const SOCIAL_SIGNALS_PATH = "/api/social/me/signals";
/** The page's lists, and the query parameter that reads on for one of them. */
export const SIGNAL_LISTS = ["buy", "sell", "bonding", "presale", "payout", "move"] as const;
export type SignalList = (typeof SIGNAL_LISTS)[number];
export const SIGNAL_LIST_PARAMETER = "list";
/** The query parameter that makes the unread count and the mark-read answers count signals. */
export const NOTIFICATION_SIGNALS_PARAMETER = "signals";

export const SIGNALS_WINDOW_DAYS = 7;
/** Trades worth less than this together are not a signal. Unknown dollars are shown. */
export const SIGNAL_MIN_USD = SMALL_TRADE_USD;

const nullable = <Schema extends z.ZodType>(schema: Schema) => z.xor([z.null(), schema]);

const totals = {
  trades: socialCountSchema.min(1),
  usd: nullable(financialDecimalSchema).meta({ description: "The dollars at each trade's own time, or null when any of them is unknown." }),
  price_usd: nullable(financialDecimalSchema).meta({ description: "The average dollars per whole coin, for the change since; null when any trade's dollars or coins are unknown." }),
  first_ms: socialCountSchema,
  last_ms: socialCountSchema,
  new: z.boolean(),
};

const signalPersonSchema = z.strictObject({
  /** Null for a coin's dev or launcher without a public Blast account. */
  account: nullable(socialNotificationSchema.shape.actor.options[1]),
  role: nullable(z.enum(["dev", "launcher"])).meta({ description: "The coin's dev (who owns its fee cap), or its launcher once that is somebody else." }),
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
  /** The largest first. */
  people: z.array(signalPersonSchema),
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
  people: z.array(signalPersonSchema),
});

export const socialSignalsSchema = z
  .strictObject({
    /** The oldest event on the page; null when the caller has none. */
    from_ms: nullable(socialCountSchema),
    /** Set on a page whose rows all total under `SIGNAL_MIN_USD` too: then the page is empty, and the reader reads on. */
    next_cursor: nullable(z.string().min(1).max(256)),
    /** Pass it as `through` to the mark-all-read route: it covers what this page read. */
    read_through: nullable(z.string().regex(NOTIFICATION_ID_PATTERN)),
    trades: z.array(signalTradeSchema),
    bonding: z.array(signalBondingSchema),
    presales: z.array(signalPresaleSchema),
    payouts: z.array(socialNotificationSchema),
    moves: z.array(socialNotificationSchema),
  })
  .meta({
    title: "The caller's signals",
    description: "GET /api/social/me/signals 200: the caller's notifications of one window grouped by coin, side and sale, newest first.",
  });

export type SocialSignals = FeedReadonly<z.infer<typeof socialSignalsSchema>>;
export type SignalTrade = SocialSignals["trades"][number];
export type SignalPerson = SignalTrade["people"][number];
