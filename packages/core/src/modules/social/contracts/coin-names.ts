import { z } from "zod";

import type { RoutePath } from "@blast/core/modules/backend-api/route-path.ts";
import { fromCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { isCleanCoinName } from "@blast/core/modules/social/create/coin-text-policy.ts";
import { isReservedCoinName, isReservedCoinNameLead } from "@blast/core/modules/social/create/reserved-coins.ts";

import { socialDigestSchema, socialUuidSchema } from "./primitives.ts";
import { promotionCoinKeySchema, promotionSponsorship } from "./promotions.ts";

/**
 * Coin names (Jose 2026-12-18): a coin's page at `blast.fun/coin/<name>`, bought
 * for a year with SUI. The money works exactly like a promoted coin's
 * (`contracts/promotions.ts`): the server writes the order, builds the payment
 * itself and only a payment the chain confirms turns the order into a name.
 *
 * The rules, all Jose's:
 *
 * - **First paid wins.** A name opens one coin; a coin can hold many names
 *   (2026-12-22), and anyone can buy them. A buyer holds the name for the two
 *   minutes they need to sign.
 * - **Paid in SUI for one year**, like everything Blast charges for (Jose
 *   2026-12-23; USDC before that). The price is the one the admin website set.
 *   When the year ends the name is free again.
 * - **It starts with the coin's own ticker.** `x69`, `x69army` for X69, never
 *   `pepe`. Letters and digits only, at most 20 characters.
 * - **For every coin with a page of its own** (2026-12-26): launched on Blast
 *   or on Blast's coin list.
 * - **Reserved and dirty names are refused**: major coins and brands, Blast's
 *   own words, slurs, profanity and sexual terms. A listed coin is the real one,
 *   so its own ticker is never reserved to it. Blast can revoke any name at any
 *   time when it breaks these rules.
 * - **Only through our frontend.** SUI sent any other way buys nothing.
 */

/** `POST` buys a name, `GET` lists the caller's own. */
export const COIN_NAMES_PATH = "/api/social/me/coin-names" satisfies RoutePath;
/** `POST` turns a signed and executed payment into a name. */
export const COIN_NAME_SETTLE_PATH = "/api/social/me/coin-names/:order_id/settle" satisfies RoutePath;
/** Public: a name's coin, or a coin's name. `:key` is either one. */
export const COIN_NAME_READ_PATH = "/api/launchpad/coin-names/:key" satisfies RoutePath;

/** How long a name lasts, before configuration. */
export const COIN_NAME_DEFAULT_DAYS = 365;

/** How long a buyer has to sign the payment before the hold goes. */
export const COIN_NAME_HOLD_MS = 120_000;

/** Open holds one buyer may have at once, so nobody can sit on names for free. */
export const COIN_NAME_HOLDS_PER_BUYER = 2;

/** Walked-away holds one buyer may leave on one coin in an hour before that buyer waits; other buyers are unaffected. */
export const COIN_NAME_LAPSED_PER_COIN = 3;

export const COIN_NAME_MAX_LENGTH = 20;
const NAME = /^[a-z0-9]{1,20}$/;

/** A name as it is stored and routed: lowercase letters and digits. */
export const coinNameSchema = z.string().regex(NAME);

/** A ticker's letters and digits, lowercased: what a name has to start with. Empty when it has none. */
export function tickerStem(symbol: string): string {
  return symbol.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export const COIN_NAME_ISSUES = [
  /** Not lowercase letters and digits, or longer than 20. */
  "invalid",
  /** Does not start with the coin's ticker, or the ticker has no letters or digits. */
  "not_ticker",
  /** A major coin, brand or one of Blast's own words; or the ticker of a coin that is not listed is one. */
  "reserved",
  /** A slur, profanity, founder name or sexual term. */
  "blocked",
] as const;
export type CoinNameIssue = (typeof COIN_NAME_ISSUES)[number];

/** The tickers of the coins on Blast's coin list, as names. */
const listedTickers = fromCatalog(({ coins }) => new Set(coins.map((coin) => tickerStem(coin.symbol))));

/**
 * Why `name` cannot belong to a coin with this ticker, or null when it can. The
 * same check runs in the sheet while the buyer types and on the server before
 * anything is held, so the browser never offers a name the server refuses.
 * `listed`: the coin is on Blast's coin list.
 */
export function coinNameIssue(name: string, symbol: string, listed = false): CoinNameIssue | null {
  if (!NAME.test(name) || name.startsWith("0x")) return "invalid";
  const stem = tickerStem(symbol);
  if (stem === "" || !name.startsWith(stem)) return "not_ticker";
  const ownTicker = listed && name === stem;
  // SUI must not take the name of suiUSDT.
  if (listed && !ownTicker && listedTickers().has(name)) return "reserved";
  if (!ownTicker && (isReservedCoinName(name) || (!listed && isReservedCoinName(stem)) || isReservedCoinNameLead(name, stem))) return "reserved";
  if (!isCleanCoinName(name) || !isCleanCoinName(stem)) return "blocked";
  return null;
}

export const coinNameOrderRequest = z.strictObject({
  coin_key: promotionCoinKeySchema,
  name: coinNameSchema,
  /**
   * What the page told the buyer they pay in. A page opened before names cost
   * SUI sends nothing here and still reads USDC, so it is answered `closed`.
   */
  currency: z.literal("SUI").optional(),
});
export type CoinNameOrderRequest = z.infer<typeof coinNameOrderRequest>;

/** Why a name cannot be bought right now. Each one is something the buyer can act on. */
export const COIN_NAME_REFUSALS = [
  ...COIN_NAME_ISSUES,
  /** Someone else holds or owns this name. */
  "name_taken",
  /** Too many open or walked-away holds. */
  "too_many_holds",
  /** This buyer started paying for this coin's names and walked away too often in the last hour. */
  "coin_busy",
  /** This buyer paid for a name earlier and that payment is still confirming; nothing new is charged meanwhile. */
  "payment_pending",
  /** This buyer's payment arrived after their hold ran out and someone else took the name: a refund is owed. */
  "paid_name_taken",
  /** We do not know this coin, or it is a Test SUI launch. */
  "unknown_coin",
  /** Names are switched off. */
  "closed",
  /** The payment could not be built: nearly always too little SUI. Nothing was held. */
  "cannot_pay",
] as const;
export type CoinNameRefusal = (typeof COIN_NAME_REFUSALS)[number];

export const coinNameOrderRefused = z.strictObject({
  status: z.literal("refused"),
  reason: z.enum(COIN_NAME_REFUSALS),
});

export const coinNameOrderReady = z.strictObject({
  status: z.literal("ready"),
  order_id: socialUuidSchema,
  name: coinNameSchema,
  price_mist: z.string().regex(/^[1-9][0-9]{0,19}$/),
  price_version: z.string().min(1).max(32),
  days: z.number().int().positive(),
  sponsorship: promotionSponsorship,
});

export const COIN_NAME_STATES = ["held", "paid", "ended", "revoked", "expired"] as const;
export type CoinNameState = (typeof COIN_NAME_STATES)[number];

/** One of the caller's own orders, and what a settle call answers. */
export const coinNameRecord = z.strictObject({
  order_id: socialUuidSchema,
  coin_key: promotionCoinKeySchema,
  name: coinNameSchema,
  state: z.enum(COIN_NAME_STATES),
  /** In the base units of the coin it was paid in. "0" for a name an operator granted; it then has no digest either. */
  price_units: z.string().regex(/^(0|[1-9][0-9]{0,19})$/),
  /**
   * Absent on an order made in USDC, before 2026-12-23: the page that made it
   * reads this answer exactly and would refuse a field it does not know.
   */
  currency: z.literal("SUI").optional(),
  price_version: z.string().min(1).max(32),
  days: z.number().int().positive(),
  digest: socialDigestSchema.nullable(),
  started_at_ms: z.number().int().positive().nullable(),
  ends_at_ms: z.number().int().positive().nullable(),
  /** An operator's reason, when they revoked it. Shown to the buyer as it is. */
  revoked_reason: z.string().min(1).max(200).nullable(),
});
export type CoinNameRecord = z.infer<typeof coinNameRecord>;

/** A settled order answers with the order; a payment-free answer is a refusal. */
export const coinNameOrderResponse = z.union([coinNameOrderReady, coinNameOrderRefused, coinNameRecord]);
/** What settling answers: the order as it is now, or why the payment cannot become this name. */
export const coinNameSettleResponse = z.union([coinNameOrderRefused, coinNameRecord]);
export type CoinNameSettleResponse = z.infer<typeof coinNameSettleResponse>;
export type CoinNameOrderResponse = z.infer<typeof coinNameOrderResponse>;

/** What the sheet shows before anyone pays. */
export const coinNameSale = z.strictObject({
  price_mist: z.string().regex(/^[1-9][0-9]{0,19}$/),
  price_version: z.string().min(1).max(32),
  days: z.number().int().positive(),
});
export type CoinNameSale = z.infer<typeof coinNameSale>;

const onSale = {
  /** Null while names are closed. Absent from a name's own link, which needs no price, and from a backend before names cost SUI. */
  sale: coinNameSale.nullable().default(null),
  /** Always null. A page opened before names cost SUI reads its USDC price here, so it sees names as closed. */
  offer: z.null().catch(null),
};

export const coinNamesList = z.strictObject({
  names: z.array(coinNameRecord).max(50),
  ...onSale,
});

/**
 * The public read: the live name and its coin, or null when `:key` has none;
 * and what a name costs today, null while names are closed. A coin with many
 * names answers with the one that stands for it (`readLiveCoinName`).
 */
export const coinNameRead = z.strictObject({
  ...onSale,
  name: z
    .strictObject({
      name: coinNameSchema,
      coin_key: promotionCoinKeySchema,
      ends_at_ms: z.number().int().positive(),
    })
    .nullable(),
});
export type CoinNameRead = z.infer<typeof coinNameRead>;
/** The same answer as the backend writes it. */
export type CoinNameAnswer = z.input<typeof coinNameRead>;
