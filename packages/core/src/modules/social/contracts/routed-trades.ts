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
  // Said out loud, because a reader leaves out fields it does not know: these make it another receipt.
  evidence: z.never().optional(),
  extra_credit: z.never().optional(),
  extra_recipient: z.never().optional(),
  paid_atoms: z.never().optional(),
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

/** History is opt-in. The original endpoint still returns reconciled receipts only. */
export const HISTORY_WINDOWS = 6;
export const WINDOW_EVENTS = 50;
export const HISTORY_BATCH = HISTORY_WINDOWS * WINDOW_EVENTS;
export const HISTORY_RESPONSE = HISTORY_BATCH * 3;
const receipt = z.union([
  swap,
  swap.extend({ recipient: z.null(), evidence: z.literal("output_unconfirmed") }),
  swap.extend({
    evidence: z.literal("extra_credit"), extra_credit: asset,
    extra_recipient: socialAddressSchema, paid_atoms: asset.shape.atoms,
  }),
]);
export type RoutedReceipt = z.infer<typeof receipt>;
export const routedHistorySchema = routedTradesSchema.extend({
  scope: z.literal("single_router_history"),
  through: z.number().int().positive(),
  trades: z.array(receipt).max(HISTORY_RESPONSE),
  skipped: z.number().int().min(0).max(HISTORY_RESPONSE),
  next: z.string().max(430).nullable(),
}).refine(value => value.trades.length + value.skipped <= HISTORY_RESPONSE);
export type RoutedHistory = z.infer<typeof routedHistorySchema>;
export type ReceiptPage = RoutedTrades | RoutedHistory;

// A fresh head and at most four exact, completed checkpoint ranges. The
// boundary is the time of the first *excluded* checkpoint, never a fill.
export const INDEX_PAGES = 4;
export const routedBundleSchema = z.strictObject({
  head: routedHistorySchema,
  indexed: z.array(routedHistorySchema).max(INDEX_PAGES),
  before_ms: z.number().int().positive().nullable(),
});
export type RoutedBundle = z.infer<typeof routedBundleSchema>;
