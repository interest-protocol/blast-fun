import { z } from "zod";

import { feedItemAccountActorSchema, socialAsOfSchema } from "./items.ts";
import { socialUuidSchema } from "./primitives.ts";

/**
 * Theses on a coin with a market (a tracked pool's, a presale's once it trades, or a launch's from its live curve on), each with
 * the position its author wrote it from, frozen at posting (migrations 0217 and 0223, `server/modules/social/coin-theses/`).
 * A position counts the author's shared wallets only: the ones the wallet page names. It is
 * `{ "position": "private" }` with none, and while the shared set is not the one it was stamped from.
 * Any other coin is `404 not_found` on every route.
 *
 * - `GET /api/social/home/theses?coin=&before=&author=`: no authentication, bucket `social_read`,
 *   read on the replica, cached 10 s at origin and edge and never served stale. A fixed page of 20.
 *   Without `author`, one row per author (their newest thesis, with `earlier_count`); with
 *   `author=<callsign>`, that author's theses. Newest first; `before` is the previous page's
 *   `next_cursor`. Closed accounts and accounts without a callsign are left out.
 * - `GET /api/social/me/home/theses/eligibility?coin=`: account required, bucket `social_read`, read on
 *   the replica, `private, no-store`. Whether the caller may post, from all their linked wallets, and
 *   the stamp a post would carry, from the shared ones: `reason` can be `holds` with a private stamp.
 * - `POST /api/social/me/home/theses { coin_type, text }`: account required, bucket `social_why`, on the
 *   primary. `201` with the new list item. Refusals: the why text codes and `blocked_term` (422),
 *   `403 not_eligible` with `reason`, `503 position_syncing`, `429 thesis_limit` (3 per account per coin
 *   per 24 h), `429 coin_busy` (the per-coin hourly cap).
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
export const SOCIAL_COIN_THESIS_ELIGIBILITY_PATH = "/api/social/me/home/theses/eligibility";
export const SOCIAL_COIN_THESIS_ELIGIBILITY_ROUTE = `GET ${SOCIAL_COIN_THESIS_ELIGIBILITY_PATH}`;
export const SOCIAL_COIN_THESIS_CREATE_PATH = "/api/social/me/home/theses";
export const SOCIAL_COIN_THESIS_CREATE_ROUTE = `POST ${SOCIAL_COIN_THESIS_CREATE_PATH}`;

export const COIN_THESES_PAGE_SIZE = 20;
/** Theses one account may post on one coin in any 24 hours, removed ones included. */
export const COIN_THESES_PER_ACCOUNT_DAY = 3;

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
 * set differs from the one stamped; no route sends it at the moment, as the stamp is private then.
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

export const coinThesisCreateRequestSchema = z.strictObject({ coin_type: z.string().max(512), text: z.string() });

/**
 * The list's cursor, `<created_at_ms>_<thesis_id>`: opaque to clients. At most 15 digits, so the time stays inside
 * Postgres's interval range (16 nines raise "interval out of range").
 */
export const COIN_THESES_CURSOR_PATTERN = /^(0|[1-9][0-9]{0,14})_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export function socialCoinThesesPath(coin: string, options: Readonly<{ before?: string; author?: string }> = {}): string {
  const params = new URLSearchParams({ coin });
  if (options.author) params.set("author", options.author);
  if (options.before) params.set("before", options.before);
  return `${SOCIAL_COIN_THESES_PATH}?${params.toString()}`;
}

export function socialCoinThesisEligibilityPath(coin: string): string {
  return `${SOCIAL_COIN_THESIS_ELIGIBILITY_PATH}?${new URLSearchParams({ coin }).toString()}`;
}
