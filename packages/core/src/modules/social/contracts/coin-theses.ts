import { z } from "zod";

import { feedItemAccountActorSchema, socialAsOfSchema } from "./items.ts";
import { socialUuidSchema } from "./primitives.ts";

/**
 * Theses on a coin with a market (a tracked pool's, a presale's once it trades, or a launch's from its live curve on), each with
 * the position its author wrote it from, frozen at posting (migrations 0217 and 0223, `server/modules/social/coin-theses/`).
 * A position counts the author's shared wallets only: the ones the wallet page names. It is
 * `{ "position": "private" }` with none, and while the shared set is not the one it was stamped from.
 * Any other coin is `404 not_found` on every route; a `feed` of it is empty.
 *
 * With `feed` the list answers thesis cards over every coin or one (`thesisFeedSchema`):
 *
 * - `GET /api/social/home/theses?feed=new|top&coin=&author=&before=`: no authentication, bucket `social_read`,
 *   cached 10 s at origin and edge. `new`: newest first, 20 a page, `before` as below. `top`: one page of at most
 *   `THESES_TOP_SIZE`, by likes (never the author's own) plus how many times the coin's price has multiplied since the
 *   post, at most `THESES_TOP_MAX_MULTIPLE` (5 likes and 3x make 8): each author's best one, over the newest
 *   `THESES_TOP_POOL` of the last 30 days, or of any age on one coin. With `author` and no `coin`, `record`.
 * - `GET /api/social/me/home/theses?coin=&before=`: account required, bucket `social_read`, private: `new` from the
 *   accounts the caller follows, over every coin or one.
 * - `GET /api/social/home/theses/holdings?theses=<id>,<id>&only=positions`: authentication optional, bucket
 *   `social_read`, private and never cached: what each author did since the post, has in the coin and made on it
 *   (`thesisHoldingsSchema`), for at most `THESIS_HOLDINGS_MAX` theses. No list carries any of it. Each answer asks anew
 *   who shares it, and leaves out an author who has blocked the reader. `only=positions` leaves `holdings` empty, for a
 *   list that doesn't show them.
 * - `DELETE /api/social/me/home/theses/{thesis_id}`: the author takes the words down (`204`). They are never
 *   edited, and the result stays on the record.
 * - `POST /api/social/home/theses/{thesis_id}/reports { reason? }`: as a why's report (`contracts/whys.ts`).
 * - A like is a `rocket` on `t:<thesis_id>` (`thesisEntryId`) through the item reaction routes.
 *
 * Without it, for the clients before them:
 *
 * - `GET /api/social/home/theses?coin=&before=&author=`: no authentication, bucket `social_read`, every position private,
 *   read on the replica, cached 10 s at origin and edge and never served stale. A fixed page of 20.
 *   Without `author`, one row per author (their newest thesis, with `earlier_count`); with
 *   `author=<callsign>`, that author's theses. Newest first; `before` is the previous page's
 *   `next_cursor`. Closed accounts and accounts without a callsign are left out.
 * - `GET /api/social/me/home/theses/eligibility?coin=`: account required, bucket `social_read`, read on
 *   the replica, `private, no-store`. Whether the caller may post, from all their linked wallets, and
 *   the stamp a post would carry, from the shared ones: `reason` can be `holds` with a private stamp.
 *   Without `coin`, only when the caller may post next (`thesisTurnSchema`), on the primary.
 * - `POST /api/social/me/home/theses { coin_type, text, card? }`: account required, bucket `social_why`, on the
 *   primary. `201` with the new list item, or with `card: true` its card (`thesisPostedSchema`). Refusals: the why
 *   text codes and `blocked_term` (422), `403 not_eligible` with `reason`, `503 position_syncing`,
 *   `429 thesis_limit` with `next_at_ms` (one thesis per account every `THESIS_EVERY_MS`), `429 coin_busy` (the
 *   per-coin hourly cap).
 *
 * Stamp figures are atoms and decimals; the browser derives the share (`balance_atoms / supply_atoms`)
 * and the value (`balance × price_usd`). The ledger fields are null in this release. A private position
 * reads `COIN_THESIS_POSITION_PRIVATE_COPY`.
 *
 * Clients render a refusal from its `code` and, for `not_eligible`, its `reason` through
 * `COIN_THESIS_REFUSAL_COPY`, never from `message`.
 */
export const SOCIAL_COIN_THESES_PATH = "/api/social/home/theses";
export const SOCIAL_COIN_THESES_ROUTE = `GET ${SOCIAL_COIN_THESES_PATH}`;
export const SOCIAL_THESIS_HOLDINGS_PATH = "/api/social/home/theses/holdings";
export const SOCIAL_THESIS_HOLDINGS_ROUTE = `GET ${SOCIAL_THESIS_HOLDINGS_PATH}`;
export const SOCIAL_COIN_THESIS_ELIGIBILITY_PATH = "/api/social/me/home/theses/eligibility";
export const SOCIAL_COIN_THESIS_ELIGIBILITY_ROUTE = `GET ${SOCIAL_COIN_THESIS_ELIGIBILITY_PATH}`;
export const SOCIAL_COIN_THESIS_CREATE_PATH = "/api/social/me/home/theses";
export const SOCIAL_COIN_THESIS_CREATE_ROUTE = `POST ${SOCIAL_COIN_THESIS_CREATE_PATH}`;

export const COIN_THESES_PAGE_SIZE = 20;
/** One thesis per account in this time, over every coin and in any state: deleting one does not open the next. */
export const THESIS_EVERY_MS = 6 * 3_600_000;

/** Why the caller may or may not post: the first two may. */
export const COIN_THESIS_REASONS = ["holds", "traded", "syncing", "not_found_trade", "no_wallet", "no_callsign", "unknown"] as const;
export type CoinThesisReason = (typeof COIN_THESIS_REASONS)[number];
export type CoinThesisRefusal = Exclude<CoinThesisReason, "holds" | "traded">;

/** The copy for each refusal; `{symbol}` is the coin's symbol. */
export const COIN_THESIS_REFUSAL_COPY: Readonly<Record<CoinThesisRefusal, string>> = {
  syncing: "Your wallets are still syncing",
  not_found_trade: "We couldn't find a trade of {symbol} from your wallets",
  no_wallet: "Link a wallet to post",
  no_callsign: "Pick a callsign to post",
  unknown: "We couldn't confirm your trades of {symbol} yet",
};

/** The copy for a `private` position, in place of its figures. */
export const COIN_THESIS_POSITION_PRIVATE_COPY = "Position private";

const atoms = z.string().regex(/^(0|[1-9][0-9]*)$/);
const decimal = z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/);
const millis = z.number().int().nonnegative();
const coinType = z.string().regex(/^0x[0-9a-f]{64}::[A-Za-z0-9_]+::[A-Za-z0-9_]+$/);

/**
 * The position of the author's shared wallets when they posted. A `balance_atoms` of 0 is a shared position of
 * none. `eligibility` is what those wallets show: null when they hold none and no trade of the coin is known.
 */
export const coinThesisSharedStampSchema = z.strictObject({
  position: z.literal("shared"),
  eligibility: z.enum(["holds", "traded"]).nullable(),
  as_of_checkpoint: millis,
  as_of_ms: millis,
  balance_atoms: atoms,
  decimals: z.number().int().min(0).max(30),
  supply_atoms: atoms.nullable(),
  price_usd: decimal.nullable(),
  basis_complete: z.boolean(),
  avg_entry_usd: decimal.nullable(),
  bought_usd: decimal.nullable(),
  sold_usd: decimal.nullable(),
  realized_usd: decimal.nullable(),
});
export type CoinThesisSharedStamp = Readonly<z.infer<typeof coinThesisSharedStampSchema>>;

/** `position` tells a shared position from a `private` one, which carries no other field. */
export const coinThesisStampSchema = z.discriminatedUnion("position", [
  coinThesisSharedStampSchema,
  z.strictObject({ position: z.literal("private") }),
]);
export type CoinThesisStamp = Readonly<z.infer<typeof coinThesisStampSchema>>;

/** The largest `change_pct` answered; a bigger move reads as this. */
export const COIN_THESIS_CHANGE_PCT_MAX = 9_999;

/**
 * The author's position now against the stamp, from their current shared wallets: null while any of
 * them syncs, for a stamp of 0 they still don't hold, or for a private stamp. `wallets_changed`: the shared
 * set differs from the one stamped. Only a post's own answer has one now, and it is `still_holds`: the list says none.
 * `change_pct` (floored) only for `sold` and `added`; inside 5% it is `still_holds`.
 */
export const coinThesisLiveSchema = z.union([
  z.strictObject({ state: z.enum(["still_holds", "exited", "back_in", "wallets_changed"]) }),
  z.strictObject({ state: z.enum(["sold", "added"]), change_pct: z.number().int().positive().max(COIN_THESIS_CHANGE_PCT_MAX) }),
]);
export type CoinThesisLive = Readonly<z.infer<typeof coinThesisLiveSchema>>;

export const coinThesisSchema = z.strictObject({
  thesis_id: socialUuidSchema,
  author: feedItemAccountActorSchema,
  text: z.string().min(1),
  created_at_ms: millis,
  earlier_count: z.number().int().nonnegative().optional(),
  stamp: coinThesisStampSchema,
  live: coinThesisLiveSchema.nullable(),
});
export type CoinThesis = Readonly<z.infer<typeof coinThesisSchema>>;

export const coinThesesPageSchema = z.strictObject({
  coin_type: coinType,
  theses: z.array(coinThesisSchema).max(COIN_THESES_PAGE_SIZE),
  next_cursor: z.string().nullable(),
  as_of: socialAsOfSchema.nullable(),
});
export type CoinThesesPage = Readonly<z.infer<typeof coinThesesPageSchema>>;

export const coinThesisEligibilitySchema = z.strictObject({
  coin_type: coinType,
  eligible: z.boolean(),
  reason: z.enum(COIN_THESIS_REASONS),
  stamp: coinThesisStampSchema.nullable(),
});
export type CoinThesisEligibility = Readonly<z.infer<typeof coinThesisEligibilitySchema>>;

export const coinThesisCreateRequestSchema = z.strictObject({ coin_type: z.string().max(512), text: z.string(), card: z.literal(true).optional() });

/**
 * The list's cursor, `<created_at_ms>_<thesis_id>`: opaque to clients. At most 15 digits, so the time stays inside
 * Postgres's interval range (16 nines raise "interval out of range").
 */
export const COIN_THESES_CURSOR_PATTERN = /^(0|[1-9][0-9]{0,14})_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** Where a thesis stands in the lists: `top` or `new` (`feed`); its presence asks for cards. */
export const THESIS_FEEDS = ["top", "new"] as const;
export type ThesisFeedOrder = (typeof THESIS_FEEDS)[number];
export const THESES_TOP_SIZE = 50;
export const THESES_TOP_POOL = 500;
/** A result counts for at most this many times the posting price in Top: little money can push a tiny coin much further. */
export const THESES_TOP_MAX_MULTIPLE = 10;

/**
 * What the author did with the coin since the post, in the wallets the post was written from. Null, and so no word,
 * while they share no position or a wallet syncs. `sold` and `sold_part` only on a known sale, `added` on a known
 * buy, `moved` on a known plain send with no sale; `left` when they hold none and neither is known.
 * `pct` (`added`, `sold_part`) is of what they held at the post. The last known sale's time and the average sale
 * price come with `sold` and `sold_part`, the price null when a sale's dollars are not known.
 */
export const thesisPositionSchema = z.object({
  state: z.enum(["holds", "added", "sold_part", "sold", "moved", "left"]),
  pct: z.number().int().positive().max(COIN_THESIS_CHANGE_PCT_MAX).optional(),
  sold_at_ms: millis.nullable().optional(),
  sold_price_usd: decimal.nullable().optional(),
});
export type ThesisPosition = Readonly<z.infer<typeof thesisPositionSchema>>;

/**
 * What the author has in the coin now, only beside a `position`: a private one says nothing here either. The browser
 * values the balance at its live price. The profit is over all their trades of the coin, sold and still held together;
 * null while any of it is unknown.
 */
export const thesisHoldingSchema = z.object({
  balance_atoms: atoms,
  profit_usd: z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/).nullable(),
  profit_bps: z.number().int().nullable(),
});
export type ThesisHolding = Readonly<z.infer<typeof thesisHoldingSchema>>;

/** The most theses one request asks for: the longest list, Top. */
export const THESIS_HOLDINGS_MAX = 50;
/** By thesis id. One that is missing is not shared with this reader. A server without `positions` says them in its lists. */
export const thesisHoldingsSchema = z.object({
  positions: z.record(socialUuidSchema, thesisPositionSchema).optional(),
  holdings: z.record(socialUuidSchema, thesisHoldingSchema),
});
export type ThesisHoldings = Readonly<z.infer<typeof thesisHoldingsSchema>>;

/**
 * A thesis as every page shows it. `posted` is the coin's price and market cap at the post, for a private position
 * too: the browser divides its live price by `posted.price_usd`. `coin`'s own figures are for the first paint.
 */
export const thesisCardSchema = z.object({
  thesis_id: socialUuidSchema,
  author: feedItemAccountActorSchema,
  text: z.string().min(1),
  created_at_ms: millis,
  coin: z.object({
    coin_type: coinType,
    presale_id: z.string().nullable(),
    symbol: z.string().min(1),
    name: z.string().min(1),
    icon_url: z.string().nullable(),
    decimals: z.number().int().min(0),
    price_usd: decimal.nullable(),
    market_cap_usd: decimal.nullable(),
  }),
  posted: z.object({ price_usd: decimal.nullable(), market_cap_usd: decimal.nullable() }),
  likes: millis,
  /** Only a post's own answer says it. In a list it is null: `thesisHoldingsSchema` has it, for one reader at a time. */
  position: thesisPositionSchema.nullable(),
});
export type ThesisCard = Readonly<z.infer<typeof thesisCardSchema>>;

export const thesisFeedSchema = z.object({
  theses: z.array(thesisCardSchema).max(THESES_TOP_SIZE),
  next_cursor: z.string().nullable(),
  /** One author's newest 1,000 theses over every coin, the ones they deleted included: how many, how many are up now, the best multiple. */
  record: z.object({ theses: millis, up: millis, best: decimal.nullable() }).optional(),
});
export type ThesisFeed = Readonly<z.infer<typeof thesisFeedSchema>>;

/** When the caller may post their next thesis; null is now. */
export const thesisTurnSchema = z.object({ next_at_ms: millis.nullable() });
export type ThesisTurn = Readonly<z.infer<typeof thesisTurnSchema>>;

export const thesisPostedSchema = z.object({ thesis: thesisCardSchema, next_at_ms: millis });
export type ThesisPosted = Readonly<z.infer<typeof thesisPostedSchema>>;

export const thesisReportedSchema = z.object({ thesis_id: socialUuidSchema, already_reported: z.boolean() });

export const SOCIAL_THESES_FOLLOWING_ROUTE = `GET ${SOCIAL_COIN_THESIS_CREATE_PATH}`;
export const SOCIAL_THESIS_DELETE_ROUTE = `DELETE ${SOCIAL_COIN_THESIS_CREATE_PATH}/{thesis_id}`;
export const SOCIAL_THESIS_REPORT_ROUTE = `POST ${SOCIAL_COIN_THESES_PATH}/{thesis_id}/reports`;

/** The entry id a thesis's likes are kept under. */
export const thesisEntryId = (thesisId: string) => `t:${thesisId}`;
export const socialThesisPath = (thesisId: string) => `${SOCIAL_COIN_THESIS_CREATE_PATH}/${encodeURIComponent(thesisId)}`;
export const socialThesisReportsPath = (thesisId: string) => `${SOCIAL_COIN_THESES_PATH}/${encodeURIComponent(thesisId)}/reports`;

export function socialThesisFeedPath(feed: ThesisFeedOrder, options: Readonly<{ coin?: string; author?: string; before?: string }> = {}): string {
  const params = new URLSearchParams({ feed });
  for (const key of ["coin", "author", "before"] as const) if (options[key]) params.set(key, options[key]);
  return `${SOCIAL_COIN_THESES_PATH}?${params.toString()}`;
}

export const socialThesisHoldingsPath = (thesisIds: readonly string[], only?: "positions") => `${SOCIAL_THESIS_HOLDINGS_PATH}?${new URLSearchParams({ theses: thesisIds.join(), ...(only && { only }) }).toString()}`;

export function socialThesesFollowingPath({ coin, before }: Readonly<{ coin?: string; before?: string }> = {}): string {
  const params = new URLSearchParams({ ...(coin && { coin }), ...(before && { before }) });
  return params.size ? `${SOCIAL_COIN_THESIS_CREATE_PATH}?${params.toString()}` : SOCIAL_COIN_THESIS_CREATE_PATH;
}

export function socialCoinThesesPath(coin: string, options: Readonly<{ before?: string; author?: string }> = {}): string {
  const params = new URLSearchParams({ coin });
  if (options.author) params.set("author", options.author);
  if (options.before) params.set("before", options.before);
  return `${SOCIAL_COIN_THESES_PATH}?${params.toString()}`;
}

export function socialCoinThesisEligibilityPath(coin: string): string {
  return `${SOCIAL_COIN_THESIS_ELIGIBILITY_PATH}?${new URLSearchParams({ coin }).toString()}`;
}
