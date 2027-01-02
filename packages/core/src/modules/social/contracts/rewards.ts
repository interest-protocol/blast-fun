import { z } from "zod";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { rewardSourceMatches } from "./rewards-terms.ts";

export * from "./rewards-terms.ts";

/** A pair of amounts: the sale coin (`meme`) and its quote coin, in atoms. */
export type RewardAmounts = Readonly<z.infer<typeof rewardsAmountsSchema>>;

export type SocialRewardPayout = Readonly<
  z.infer<typeof socialRewardsPageSchema>["payouts"][number]
>;

export type SocialRewardCoin = Readonly<
  NonNullable<z.infer<typeof socialRewardsPageSchema>["coins"]>[number]
>;

export type SocialRewardsPage = Readonly<z.infer<typeof socialRewardsPageSchema>>;

// Scoped metadata retains this document's definitions and descriptions during generation.
export const rewardsSchemaMetadata = z.registry<z.core.JSONSchemaMeta>();
const rewardUsd = z.string().regex(/^[0-9]+(?:\.[0-9]+)?$/).nullable();

export const rewardsAtomsSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,39})$/)
  .register(rewardsSchemaMetadata, { id: "atoms" });

export const rewardsObjectIdSchema = z
  .string()
  .regex(SUI_OBJECT_ID_PATTERN)
  .register(rewardsSchemaMetadata, { id: "object_id" });

export const rewardsAmountsSchema = z
  .strictObject({
    meme: rewardsAtomsSchema,
    quote: rewardsAtomsSchema,
  })
  .register(rewardsSchemaMetadata, { id: "amounts" });

export const socialRewardsPageSchema = z
  .strictObject({
    waiting_complete: z.boolean().optional(),
    coins: z.xor([
      z.null(),
      z
        .array(
          z
            .strictObject({
              presale_id: z.union([rewardsObjectIdSchema, z.null()]),
              name: z
                .string()
                .refine((value) => [...value].length <= 200)
                .register(rewardsSchemaMetadata, { maxLength: 200 }),
              symbol: z
                .string()
                .refine((value) => [...value].length <= 64)
                .register(rewardsSchemaMetadata, { maxLength: 64 }),
              icon_url: z
                .string()
                .refine((value) => [...value].length <= 2048)
                .register(rewardsSchemaMetadata, { maxLength: 2048 }),
              sale_decimals: z
                .number()
                .min(0)
                .max(255)
                .refine(Number.isInteger)
                .register(rewardsSchemaMetadata, { type: "integer" }),
              quote_type: z
                .string()
                .refine((value) => [...value].length >= 8)
                .refine((value) => [...value].length <= 512)
                .register(rewardsSchemaMetadata, { minLength: 8, maxLength: 512 }),
              quote_symbol: z
                .string()
                .refine((value) => [...value].length <= 64)
                .register(rewardsSchemaMetadata, { maxLength: 64 }),
              quote_decimals: z
                .number()
                .min(0)
                .max(255)
                .refine(Number.isInteger)
                .register(rewardsSchemaMetadata, { type: "integer" }),
              rounds: z
                .number()
                .min(1)
                .refine(Number.isInteger)
                .register(rewardsSchemaMetadata, { type: "integer" })
                .nullable(),
              payouts: z
                .number()
                .min(0)
                .refine(Number.isInteger)
                .register(rewardsSchemaMetadata, { type: "integer" }),
              received: rewardsAmountsSchema,
              current_usd: z.strictObject({
                received: rewardUsd,
                next: rewardUsd,
                unpayable: rewardUsd,
              }).optional(),
              last_payout_ms: z
                .number()
                .min(0)
                .refine(Number.isInteger)
                .register(rewardsSchemaMetadata, { type: "integer" })
                .nullable(),
              waiting: z.xor([
                z.null(),
                z.strictObject({
                  next: z.xor([z.null(), rewardsAmountsSchema]),
                  unpayable: z.xor([z.null(), rewardsAmountsSchema]),
                }),
              ]),
              source_id: rewardsObjectIdSchema.optional(),
              vault_id: rewardsObjectIdSchema.optional(),
            })
            .refine(
              (value) =>
                value.presale_id !== null ||
                (value.vault_id !== undefined && value.source_id !== undefined),
              "Standalone rewards require vault_id and source_id",
            )
            .register(rewardsSchemaMetadata, {
              allOf: [
                {
                  if: { properties: { presale_id: { type: "null" } } },
                  then: {
                    required: ["vault_id", "source_id"],
                    properties: {
                      vault_id: { $ref: "#/$defs/object_id" },
                      source_id: { $ref: "#/$defs/object_id" },
                    },
                  },
                },
              ],
            }),
        )
        .readonly(),
    ]),
    payouts: z
      .array(
        z
          .strictObject({
            presale_id: z.union([rewardsObjectIdSchema, z.null()]),
            round_id: rewardsObjectIdSchema,
            round_number: z.string().regex(/^(0|[1-9][0-9]{0,19})$/),
            meme_amount: rewardsAtomsSchema,
            quote_amount: rewardsAtomsSchema,
            digest: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
            timestamp_ms: z
              .number()
              .min(0)
              .refine(Number.isInteger)
              .register(rewardsSchemaMetadata, { type: "integer" }),
            relayed_by: rewardsObjectIdSchema,
            self_claimed: z.boolean(),
            source_id: rewardsObjectIdSchema.optional(),
            vault_id: rewardsObjectIdSchema.optional(),
          })
          .refine(
            (value) =>
              value.presale_id !== null ||
              (value.vault_id !== undefined && value.source_id !== undefined),
            "Standalone rewards require vault_id and source_id",
          )
          .register(rewardsSchemaMetadata, {
            allOf: [
              {
                if: { properties: { presale_id: { type: "null" } } },
                then: {
                  required: ["vault_id", "source_id"],
                  properties: {
                    vault_id: { $ref: "#/$defs/object_id" },
                    source_id: { $ref: "#/$defs/object_id" },
                  },
                },
              },
            ],
          }),
      )
      .max(50)
      .readonly(),
    next_cursor: z.xor([
      z.null(),
      z
        .string()
        .refine((value) => [...value].length >= 1)
        .refine((value) => [...value].length <= 200)
        .register(rewardsSchemaMetadata, { minLength: 1, maxLength: 200 }),
    ]),
  })
  .register(rewardsSchemaMetadata, {
    title: "Holder rewards page",
    description:
      "GET /api/social/me/rewards 200: a private keyset page of the caller's holder rewards, with a source summary on the first unfiltered page. Sources are presales or standalone vaults.",
  });

export const socialRewardsResponseSchema = socialRewardsPageSchema.refine(({ coins, payouts }) =>
  (coins === null || coins.every(rewardSourceMatches)) && payouts.every(rewardSourceMatches));
