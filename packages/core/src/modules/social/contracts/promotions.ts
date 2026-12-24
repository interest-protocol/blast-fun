import { z } from "zod";

import type { RoutePath } from "@blast/core/modules/backend-api/route-path.ts";

import { socialAddressSchema, socialCoinTypeSchema, socialDigestSchema, socialUuidSchema } from "./primitives.ts";

/**
 * Promoted coins (Jose 2026-12-11): paying for visibility instead of borrowing
 * to buy. Someone pays SUI and their coin holds one of Trending's paid spots
 * for a day.
 *
 * The rules the product is built on, all of them Jose's:
 *
 * - **Spot 1 is never for sale.** Money reaches spots 2, 3, 4 and 5 only, so
 *   the coin at the top of Trending is always the one that earned it.
 * - **Four spots, one day, 25 SUI each** (`PROMOTION_DEFAULT_*`, overridable
 *   by configuration so the price can move without a deploy of this file).
 * - **The same card, marked Boosted** (Jose 2026-12-22, an icon since
 *   2026-12-24). A promoted coin is the ordinary row in the ordinary list with a
 *   gold megaphone on its picture; tapping it says that someone paid for the
 *   spot. Only a client that shows the mark asks for paid spots (`HOME_PROMOTED_PARAM`). Never a separate card.
 * - **Anyone can pay, and pay again.** The coin page shows everyone whether the
 *   coin is boosted and until when, and sells the next day while this one runs
 *   (`promotionRenewable`).
 * - **Nobody is watched.** We do not follow the buyer's wallet and we do not
 *   end a promotion because they sold. They can sell anywhere; traders know
 *   what a promoted coin is.
 *
 * The money, in order:
 *
 * 1. `POST /api/social/me/promotions` with the coin: the server checks the
 *    coin may be promoted and a spot is free, writes a `held` order, and
 *    builds the payment itself — the buyer's own SUI to the promotions
 *    treasury. The order's row id is the gas pool's reservation id, so the
 *    order is bound to the exact transaction before any money moves, and
 *    asking twice returns the first answer rather than charging twice.
 * 2. The browser has the wallet sign exactly those bytes and executes them
 *    through the sponsor's execute route, as every other Blast payment does.
 * 3. `POST /api/social/me/promotions/:promotion_id/settle`: the server reads
 *    the reservation it registered, and only a checkpointed success turns the
 *    order into a paid day. The browser never reports that it paid.
 */

/** `POST` buys a promotion, `GET` lists the caller's own. */
export const PROMOTIONS_PATH = "/api/social/me/promotions" satisfies RoutePath;
/**
 * `GET`, public: whether this coin (`promotionCoinKeySchema`) is boosted now and
 * what a day costs. It never reads the caller, so the edge shares it.
 */
export const PROMOTION_READ_PATH = "/api/launchpad/promotions/:key" satisfies RoutePath;
/** `POST` turns a signed and executed payment into a paid day. */
export const PROMOTION_SETTLE_PATH = "/api/social/me/promotions/:promotion_id/settle" satisfies RoutePath;

/** What a promotion costs, how many run at once and how long each lasts, before configuration. */
export const PROMOTION_DEFAULT_PRICE_MIST = 25_000_000_000n;
export const PROMOTION_DEFAULT_SPOTS = 4;
export const PROMOTION_DEFAULT_HOURS = 24;

/** The price list an order was bought from; stored on the order so a later change never rewrites it. */
export const PROMOTION_PRICE_VERSION = "2026-12-11";

/**
 * Trending's spots a promotion can reach, best first. Spot 1 is absent on
 * purpose and this list is the only place that decides it.
 */
export const PROMOTION_SPOTS = [2, 3, 4, 5] as const;

/** The rows a paid coin can reach: spot 1, which is earned, and the four that are sold. */
export const PROMOTED_TOP = PROMOTION_SPOTS.length + 1;
const TOP = PROMOTED_TOP;

/** How long a buyer has to sign the payment before the hold goes. */
export const PROMOTION_HOLD_MS = 120_000;

/** Open holds one buyer may have at once, so nobody can sit on every spot for free. */
export const PROMOTION_HOLDS_PER_BUYER = 2;

/** How long before a coin's paid time runs out anyone may pay for another day. */
export const PROMOTION_RENEW_MS = 24 * 3_600_000;

/**
 * Whether a day can be bought for a coin whose paid time ends at `endsAtMs` (null:
 * it holds no spot). The new day starts when the last one ends, so one day ahead
 * is the most a coin can hold, and nobody can buy a spot for weeks.
 */
export function promotionRenewable(endsAtMs: number | null, nowMs: number): boolean {
  return endsAtMs === null || endsAtMs - nowMs <= PROMOTION_RENEW_MS;
}

/** A coin's key on Home: a launch id for a Blast launch, a coin type for anything else. */
export const promotionCoinKeySchema = z.union([socialAddressSchema, socialCoinTypeSchema]);

export const promotionOrderRequest = z.strictObject({
  coin_key: promotionCoinKeySchema,
  /**
   * When the coin's paid time ends, as the buyer was shown it; null for a coin
   * shown without a boost. A coin boosted since is refused (`changed`), so
   * nobody signs for a day that starts later than the screen said.
   */
  ends_at_ms: z.number().int().positive().nullable(),
});
export type PromotionOrderRequest = z.infer<typeof promotionOrderRequest>;

/** Why a coin cannot be promoted right now. Each one is something the buyer can act on. */
export const PROMOTION_REFUSALS = [
  /** Every spot is taken. The answer says when the next one frees up. */
  "no_spot",
  /** This coin is paid for more than a day ahead, or someone is paying for it right now. */
  "already_promoted",
  /** Someone paid for this coin since the buyer's screen read it. The answer says when that time ends. */
  "changed",
  /** We do not know this coin, or it is not one Home shows. */
  "unknown_coin",
  /** The coin is too small, or Home hides it (a test coin, a hidden one). */
  "coin_not_eligible",
  /** Promotions are switched off. */
  "closed",
  /**
   * The payment could not be built or sponsored. Nearly always too little SUI
   * in the wallet; also a fullnode that would not answer. Nothing was charged
   * and nothing was held, so asking again with enough SUI is the whole fix.
   */
  "cannot_pay",
] as const;
export type PromotionRefusal = (typeof PROMOTION_REFUSALS)[number];

export const promotionOrderRefused = z.strictObject({
  status: z.literal("refused"),
  reason: z.enum(PROMOTION_REFUSALS),
  /** When a spot frees up next, for `no_spot`; absent when nothing is ending. */
  free_at_ms: z.number().int().positive().optional(),
  /** When the coin's paid time ends now, for `changed`. */
  ends_at_ms: z.number().int().positive().optional(),
});

/** What the browser signs: the sponsor's own answer, unchanged. */
export const promotionSponsorship = z.strictObject({
  reservation_id: socialUuidSchema,
  transaction_bytes: z.string().min(1),
  sponsor_signature: z.string(),
  expires_at_ms: z.number().int().positive(),
  gas_budget: z.string().regex(/^[0-9]{1,20}$/),
});

export const promotionOrderReady = z.strictObject({
  status: z.literal("ready"),
  promotion_id: socialUuidSchema,
  /** What this promotion costs, in MIST, and the price list that asked it. */
  price_mist: z.string().regex(/^[1-9][0-9]{0,19}$/),
  price_version: z.string().min(1).max(32),
  hours: z.number().int().positive(),
  sponsorship: promotionSponsorship,
});

export const promotionOrderResponse = z.discriminatedUnion("status", [promotionOrderReady, promotionOrderRefused]);
export type PromotionOrderResponse = z.infer<typeof promotionOrderResponse>;

export const PROMOTION_STATES = ["held", "paid", "ended", "pulled", "expired"] as const;
export type PromotionState = (typeof PROMOTION_STATES)[number];

/** One of the caller's own promotions, and what a settle call answers. */
export const promotionRecord = z.strictObject({
  promotion_id: socialUuidSchema,
  coin_key: promotionCoinKeySchema,
  state: z.enum(PROMOTION_STATES),
  /** What this order charges, and the price list it was sold from. Both are
   * written when the order is made, so changing the price never rewrites what
   * somebody already bought. */
  price_mist: z.string().regex(/^[1-9][0-9]{0,19}$/),
  price_version: z.string().min(1).max(32),
  /** How long the day lasts, as it was sold. */
  hours: z.number().int().positive(),
  digest: socialDigestSchema.nullable(),
  started_at_ms: z.number().int().positive().nullable(),
  ends_at_ms: z.number().int().positive().nullable(),
  /** An operator's reason, when they took it down. Shown to the buyer as it is. */
  pulled_reason: z.string().min(1).max(200).nullable(),
});
export type PromotionRecord = z.infer<typeof promotionRecord>;

/**
 * What the Promote control shows before anyone pays: the price, how long a day
 * lasts, how many spots there are and how many are taken. Null while
 * promotions are closed, which is how the control knows not to offer one.
 */
export const promotionOffer = z.strictObject({
  price_mist: z.string().regex(/^[1-9][0-9]{0,19}$/),
  price_version: z.string().min(1).max(32),
  hours: z.number().int().positive(),
  spots: z.number().int().nonnegative(),
  taken: z.number().int().nonnegative(),
  /** When the next spot frees up, while every one is taken. */
  free_at_ms: z.number().int().positive().nullable(),
});
export type PromotionOffer = z.infer<typeof promotionOffer>;

export const promotionsList = z.strictObject({
  promotions: z.array(promotionRecord).max(50),
  offer: promotionOffer.nullable(),
});

/** What a coin page shows anyone (`PROMOTION_READ_PATH`). */
export const promotionRead = z.strictObject({
  /** When the coin's paid time ends, every day already paid for it included; null while it is not boosted. */
  ends_at_ms: z.number().int().positive().nullable(),
  /** Null while nothing is for sale to everyone. */
  offer: promotionOffer.nullable(),
});
export type PromotionRead = z.infer<typeof promotionRead>;

/** A coin holding a paid spot right now, earliest payer first. */
export type LivePromotion = Readonly<{ coinKey: string; startedAtMs: number; endsAtMs: number }>;

/**
 * Where promoted coins sit in an ordered list: spot 1 untouched, then the paid
 * spots in `PROMOTION_SPOTS`, earliest payer first.
 *
 * A promoted coin that already ranks inside those spots on its own keeps the
 * exact place it earned: it is never moved down, never shown twice, and the
 * spot it holds is not sold again. Every other promoted coin takes the best
 * free paid spot, and the rows it passes each move down one, in their order.
 *
 * `keyOf` reads a row's coin key. The answer holds exactly the rows `rows`
 * held: nothing is added, nothing is dropped, nothing is repeated.
 */
export function promotedOrder<Row>(
  rows: readonly Row[],
  promoted: readonly string[],
  keyOf: (row: Row) => string,
): readonly Row[] {
  const waiting = [...promotionsToLift(rows, promoted, keyOf)];
  if (waiting.length === 0) return rows;
  const lifted = new Set(waiting);
  const head = rows.slice(0, TOP).filter((row) => !lifted.has(keyOf(row)));
  const rest = rows.slice(TOP).filter((row) => !lifted.has(keyOf(row)));
  const byKey = new Map(rows.map((row) => [keyOf(row), row] as const));
  const held = (spot: number) => {
    const row = rows[spot - 1];
    return row !== undefined && promoted.includes(keyOf(row)) ? row : null;
  };

  // The rows a paid spot takes from, in their own order: the top rows a
  // promoted coin is not already holding.
  const displaced = head.filter((row) => !PROMOTION_SPOTS.some((spot) => held(spot) === row));
  const top: Row[] = [];
  const first = displaced.shift();
  if (first !== undefined) top.push(first);
  for (const spot of PROMOTION_SPOTS) {
    const keeper = held(spot);
    const next = keeper ?? byKey.get(waiting.shift() ?? "") ?? displaced.shift();
    if (next === undefined) break;
    top.push(next);
  }
  return [...top, ...displaced, ...rest];
}

/**
 * The promoted coins this list has to move, in the order they take spots:
 * every promoted coin the list holds but the top rows do not, earliest payer
 * first, and only as many as there are free paid spots.
 */
export function promotionsToLift<Row>(
  rows: readonly Row[],
  promoted: readonly string[],
  keyOf: (row: Row) => string,
): readonly string[] {
  const top = new Set(rows.slice(0, TOP).map(keyOf));
  const present = new Set(rows.map(keyOf));
  const free = PROMOTION_SPOTS.filter((spot) => {
    const row = rows[spot - 1];
    return row === undefined || !promoted.includes(keyOf(row));
  });
  return promoted.filter((key) => present.has(key) && !top.has(key)).slice(0, free.length);
}
