import { z } from "zod";
import { socialAddressSchema, socialCoinTypeSchema, socialPositiveAtomsSchema } from "./primitives.ts";

export const GROUP_ACTIVITY_PAGE = 50;
export const GROUP_ACTIVITY_MEMBERS = 200;
export const GROUP_ACTIVITY_SPAN = 100_000;
const checkpoint = z.string().regex(/^(0|[1-9][0-9]{0,18})$/)
  .pipe(z.string().refine((value) => BigInt(value) <= 9_223_372_036_854_775_807n));
const cursor = z.string().min(1).max(1024);
const wallet = socialAddressSchema.refine((value) => !/^0x0{60}(?:0000|dead)$/.test(value));

export const groupActivityRequestSchema = z.strictObject({
  wallets: z.array(wallet).min(1).max(GROUP_ACTIVITY_MEMBERS).refine((values) => new Set(values).size === values.length),
  after_checkpoint: checkpoint,
  map_checkpoint: checkpoint,
  before: cursor.optional(),
});
export type GroupActivityRequest = z.infer<typeof groupActivityRequestSchema>;

const common = {
  id: z.string().min(1).max(256),
  digest: z.string().min(1).max(64),
  checkpoint,
  tx_slot: checkpoint,
  timestamp_ms: checkpoint,
  coin_atoms: socialPositiveAtomsSchema,
};
const event = z.discriminatedUnion("kind", [
  z.strictObject({
    ...common,
    kind: z.enum(["trade_buy", "trade_sell"]),
    wallet,
    quote_type: z.string().min(1),
    quote_atoms: z.string().regex(/^[0-9]+$/).nullable(),
    settlement: z.enum(["wallet", "gross"]),
    venue: z.string().nullable(),
  }),
  z.strictObject({
    ...common,
    kind: z.enum(["transfer_in", "transfer_out", "transfer_internal"]),
    from: wallet,
    to: wallet,
  }),
]);

export const groupActivityGapSchema = z.enum([
  "early_history", "receipts_lag", "market_lag", "presale_lag", "window_limit",
  "receipt_coverage_missing", "checkpoint_history_missing", "unclassified_movements",
]);

/** Events are oldest first. Count distinct digests across pages. Only a
 * covered window with no gaps and no continuation can establish inactivity. */
export const groupActivitySchema = z.strictObject({
  coin_type: socialCoinTypeSchema,
  after_checkpoint: checkpoint,
  map_checkpoint: checkpoint,
  through_checkpoint: checkpoint.nullable(),
  first_checkpoint: checkpoint.nullable(),
  status: z.enum(["covered", "behind", "unavailable"]),
  gaps: z.array(groupActivityGapSchema),
  events: z.array(event).max(GROUP_ACTIVITY_PAGE),
  next: cursor.nullable(),
});
export type GroupActivity = z.infer<typeof groupActivitySchema>;
export type GroupEvent = z.infer<typeof event>;
