import { z } from "zod";

import type { RoutePath } from "@blast/core/modules/backend-api/route-path.ts";

import { socialAddressSchema, socialDigestSchema, socialRequestIdSchema } from "./primitives.ts";

/**
 * One airdrop at a time for a wallet. The browser builds, signs and sends every batch itself, so it asks here right
 * before each send, and sends only on `go`: the server is what every browser of the wallet has in common.
 */
export const AIRDROP_SEND_PATH = "/api/social/me/airdrops" satisfies RoutePath;

/** A full list, 10,000 wallets, at 500 a batch. */
export const AIRDROP_BATCHES_MAX = 20;

export const airdropSendRequest = z.strictObject({
  sender: socialAddressSchema,
  /** The airdrop, named by the browser that started it. */
  run_id: socialRequestIdSchema,
  batches: z.number().int().min(1).max(AIRDROP_BATCHES_MAX),
  /** The signed batch about to go out. Without it the answer only says whether one could, before the wallet is asked. */
  send: z.strictObject({ batch: z.number().int().min(0), digest: socialDigestSchema }).optional(),
  /** The earlier airdrop the sender knows of and leaves behind, as the answer told it: once more of it has paid, the sender is asked again. */
  replaces: z.strictObject({ run_id: socialRequestIdSchema, sent: z.number().int().min(0) }).optional(),
}).refine(({ batches, send }) => !send || send.batch < batches);
export type AirdropSendRequest = z.infer<typeof airdropSendRequest>;

/** The airdrop in the way: how many of its batches are known to have paid their wallets. */
const earlier = { run_id: socialRequestIdSchema, sent: z.number().int(), batches: z.number().int(), /** Of them, how many never got an answer: these may have paid too. */ unsure: z.number().int() };

export const airdropSendResponse = z.discriminatedUnion("status", [
  z.object({ status: z.literal("go") }),
  /** A batch of it may still land. */
  z.object({ status: z.literal("waiting"), ...earlier }),
  /** It paid wallets, some or all: only the sender knows whether this is the same list. */
  z.object({ status: z.literal("paid_before"), ...earlier }),
  /** This very batch already paid its wallets, in the transaction named here. */
  z.object({ status: z.literal("paid"), digest: socialDigestSchema }),
  /** A later airdrop took this one's place. `sent` counts this one's own batches that paid. */
  z.object({ status: z.literal("replaced"), ...earlier }),
]);
export type AirdropSendResponse = z.infer<typeof airdropSendResponse>;
