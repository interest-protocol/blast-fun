import { z } from "zod";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import { socialAddressSchema } from "./primitives.ts";

export const ROUTED_LIMIT = 25;
const asset = z.strictObject({
  coin_type: z.string().regex(COIN_TYPE),
  atoms: z.string().regex(/^[1-9]\d{0,19}$/),
});
const swap = z.strictObject({
  digest: z.string().min(1).max(44),
  timestamp: z.iso.datetime(),
  checkpoint: z.number().int().positive(),
  payer: socialAddressSchema,
  recipient: socialAddressSchema,
  input: asset,
  output: asset,
  net_gas_mist: z.string().regex(/^-?\d+$/),
});

/** A receipt with reconciled net balances. Never merge with indexed fills or position accounting. */
export const routedTradesSchema = z.strictObject({
  address: socialAddressSchema,
  scope: z.literal("single_router_receipts"),
  trades: z.array(swap).max(ROUTED_LIMIT),
  skipped: z.number().int().min(0).max(ROUTED_LIMIT),
  next: z.string().max(400).nullable(),
});
export type RoutedTrades = z.infer<typeof routedTradesSchema>;
export type RoutedTrade = z.infer<typeof swap>;
