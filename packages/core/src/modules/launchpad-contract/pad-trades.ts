import { z } from "zod";

import { historyKnown, padActionSchema } from "./pad-people.ts";

/**
 * A coin's trades with what each was to its wallet, as blast-infra answers them (its docs/api.md, "Every launchpad's
 * coins"). Only the fields the coin page draws are named; the answer has more. Null is a figure nobody knows, never a zero.
 */
const atoms = z.string().regex(/^[0-9]+$/);
const usd = z.string().regex(/^[0-9]+(\.[0-9]+)?$/).nullable().default(null);
const signedUsd = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/).nullable().default(null);

export const padTradeSchema = z.object({
  cursor: z.string().regex(/^[0-9]{1,16}(?:-[0-9]{1,10}){2,3}$/),
  timestamp_ms: z.number().int().nonnegative(),
  digest: z.string(),
  venue: z.string(),
  /** Null for an opening round's joint buy, which no one wallet made. */
  trader: z.string().nullable(),
  side: z.enum(["buy", "sell"]),
  quote_amount: atoms,
  coin_amount: atoms,
  amount_usd: usd,
  labels: z.array(z.string()).default([]),
  /**
   * Null until the wallet's history is worked out, a second or so after the trade. Always sent: an older server leaves it
   * out, and cannot filter either. A new kind of action must not cost the reader the whole list.
   */
  action: padActionSchema.nullable().or(z.string().transform(() => null)),
  sold_bps: z.string().regex(/^[0-9]+$/).nullable().default(null),
  held: atoms.nullable().default(null),
  gain_usd: signedUsd,
  history_known: historyKnown,
  /** Our own route left the figures out: whoever made it keeps their portfolio to themselves. Waiting brings none. */
  withheld: z.boolean().default(false),
});
export type PadTradeFacts = Readonly<z.infer<typeof padTradeSchema>>;

export const padTradesPageSchema = z.object({ trades: z.array(padTradeSchema), next_before: z.string().nullable() });
export type PadTradesPage = Readonly<z.infer<typeof padTradesPageSchema>>;

/** The trade's place as every other list of trades writes it, `checkpoint:transaction:event:part`. */
export function padTradePosition(cursor: string): string {
  const parts = cursor.split("-");
  return (parts.length === 3 ? [...parts, "0"] : parts).join(":");
}
