import { z } from "zod";
import { socialAddressSchema } from "./primitives.ts";

export const ACCOUNT_HISTORY_PATH = "/api/social/me/history";
export const HISTORY_LIMIT = 100;
const uint = z.string().regex(/^[0-9]+$/);
const event = z.strictObject({
  id: z.string().min(1),
  wallet: socialAddressSchema,
  timestamp_ms: uint,
  kind: z.enum(["trade_buy", "trade_sell", "presale_commit", "presale_claim", "transfer_in", "transfer_out", "reward_paid"]),
  digest: z.string().min(1),
  coin_type: z.string(),
  symbol: z.string(),
  decimals: z.number().int().min(0).max(255).nullable(),
  coin_atoms: uint.nullable(),
  quote_type: z.string().nullable(),
  quote_atoms: uint.nullable(),
  quote_decimals: z.number().int().min(0).max(255).nullable().optional(),
  quote_symbol: z.string().nullable().optional(),
  settlement: z.enum(["wallet", "gross"]).nullable().optional(),
  transfers_from: uint.nullable().optional(),
  counterparty: socialAddressSchema.nullable().optional(),
  refund_atoms: uint.nullable(),
  venue: z.string().nullable(),
  usd_value: z.string().regex(/^[0-9]+(?:\.[0-9]+)?$/).nullable(),
});

export const accountHistorySchema = z.strictObject({
  scope: z.literal("blast_activity"),
  transfers_through: uint.nullable().optional(),
  events: z.array(event).max(HISTORY_LIMIT),
  next: z.string().max(200).nullable(),
});
export type HistoryEvent = z.infer<typeof event>;
export type AccountHistory = z.infer<typeof accountHistorySchema>;
