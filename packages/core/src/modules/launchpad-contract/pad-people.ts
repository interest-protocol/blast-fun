import { z } from "zod";

import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";

/**
 * Who holds a coin and who traded it, as blast-infra answers it (its docs/api.md, "Every launchpad's coins"). Only the
 * fields the coin page draws are named; the answer has more. Null is a figure nobody knows, never a zero.
 */
const atoms = z.string().regex(/^[0-9]+$/);
const usd = z.string().regex(/^[0-9]+(\.[0-9]+)?$/).nullable().default(null);
const signedUsd = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/).nullable().default(null);
const bps = z.string().regex(/^-?[0-9]+$/).nullable().default(null);
const millis = z.number().int().nonnegative().nullable().default(null);

/** What a wallet's trade was to it. */
export const padActionSchema = z.enum(["first_buy", "buy_more", "buy_back", "sell_part", "sell_all"]);

/** Whether every coin that came or went is accounted for. Not said, or not worked out yet, is no: a figure over part of a history is not the figure. */
export const historyKnown = z.boolean().nullish().transform((known) => known === true);

const person = {
  address: z.string().regex(SUI_OBJECT_ID_PATTERN),
  balance: atoms,
  bought_usd: usd,
  sold_usd: usd,
  avg_buy_market_cap_usd: usd,
  /** Sold and still held, together. */
  profit_usd: signedUsd,
  profit_bps: bps,
  labels: z.array(z.string()).default([]),
  // A new kind of action, or of service, must not cost the reader the whole list.
  last_action: padActionSchema.nullable().catch(null).default(null),
  last_action_ms: millis,
  history_known: historyKnown,
  service: z.object({ kind: z.string(), name: z.string() }).nullable().catch(null).default(null),
};

export const padHolderSchema = z.object({
  ...person,
  share_bps: bps,
  value_usd: usd,
  bought: atoms.nullable().default(null),
  held_since_ms: millis,
  trend: z.enum(["buying", "selling", "holding"]).nullable().catch(null).default(null),
});
export type PadHolder = Readonly<z.infer<typeof padHolderSchema>>;

export const padTraderSchema = z.object({
  ...person,
  rank: z.number().int().positive().nullable(),
  avg_sell_market_cap_usd: usd,
  /** How much of all it ever bought it still holds. */
  held_bps: bps,
});
export type PadTrader = Readonly<z.infer<typeof padTraderSchema>>;

/** `total` is every row the filters match, whatever page this is. A server without it cannot sort either. */
const page = { total: z.number().int().nonnegative(), next_offset: z.number().int().positive().nullable() };
export const padHoldersSchema = z.object({ ...page, holders: z.array(padHolderSchema) });
/** One wallet for all time; null when it never held or traded the coin. */
export const padWalletSchema = z.object({ wallet: padHolderSchema.nullable() });
/** `wallets_checkpoint`: the checkpoint every figure is of. */
export const padTradersSchema = z.object({ ...page, wallets_checkpoint: z.number().int().nonnegative().nullable().default(null), traders: z.array(padTraderSchema), wallet: padTraderSchema.nullable().default(null) });
