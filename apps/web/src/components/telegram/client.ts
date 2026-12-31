import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import { exactDecimal, exactText, unitsAt } from "@blast/core/web/exact-amount.ts";
import { socialDigestSchema, socialRequestIdSchema } from "@blast/core/web/contracts/primitives.ts";
import { z } from "@blast/core/lib/zod.ts";

import { withAnyAbort } from "#web/lib/any-abort.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { socialRequestAuth, type AccessTokenSource } from "#web/components/social/social-fetch.ts";

const aiAddress = z.string().regex(/^0x(?!0{64}$)[0-9a-f]{64}$/);
const recoveryTarget = z.strictObject({
  address: aiAddress,
  walletId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
});
const maxU64 = (1n << 64n) - 1n;
const mist = z.string().regex(/^(0|[1-9][0-9]{0,19})$/).refine(
  (value) => value.length < 20 || value <= maxU64.toString(),
);
const autoTerms = z.strictObject({
  // Only an explicitly recurring grant permits a second order.
  repeat: z.literal(true).optional(),
  maxAmount: z.string().refine((text) => {
    if (text.length > 21) return false;
    const value = exactDecimal(text);
    return !!value && value.n > 0n && value.scale <= 9 && exactText(value) === text &&
      unitsAt(value, 9, "floor") <= maxU64;
  }),
  maxFeeBps: z.int().positive().max(10_000),
  slippageBps: z.int().positive().max(1_000),
  gasBudgetMist: mist.refine((value) => value !== "0"),
});
// Only an absent terms object selects the legacy grant. Never accept retired flat amount fields.
const offlineAuto = z.strictObject({
  ...recoveryTarget.shape,
  terms: autoTerms.optional(),
  coinType: z.string().max(512).regex(COIN_TYPE),
  signerId: recoveryTarget.shape.walletId,
  policyId: recoveryTarget.shape.walletId.nullable(),
  supervised: z.literal(true).optional(),
  expiresAtMs: z.int().positive().max(8_640_000_000_000_000).nullable(),
  enabled: z.boolean(),
  revokeOnly: z.literal(true).optional(),
}).refine((grant) => grant.supervised
  ? grant.policyId === null && grant.expiresAtMs === null && grant.terms?.repeat === true
  : grant.policyId !== null && grant.expiresAtMs !== null);
const aiWallet = z.object({
  address: aiAddress,
  network: z.literal("sui:mainnet"),
  balanceMist: mist.nullable(),
  depositEnabled: z.boolean(),
  tradingEnabled: z.literal(false),
});

const telegramId = z.string().regex(/^[1-9][0-9]{0,15}$/);
const tokenAmount = z.string().regex(/^(?:0|[1-9][0-9]{0,19})(?:[.][0-9]{1,10})?$/).regex(/[1-9]/);
// The live pilot has one buy size, slippage limit and gas cap. Refuse changes until reviewed.
const buyReview = z.strictObject({
  id: socialRequestIdSchema,
  userId: z.string().regex(/^did:privy:[a-zA-Z0-9_-]+$/),
  accountId: z.uuid(),
  grantId: z.uuid(),
  telegramId,
  mainAddress: aiAddress,
  address: aiAddress,
  walletId: recoveryTarget.shape.walletId,
  externalId: z.string().regex(/^blast_ai_[a-zA-Z0-9_-]{43}$/),
  network: z.literal("sui:mainnet"),
  transactionBytes: z.base64().min(1).max(180_000),
  digest: socialDigestSchema,
  expiresAtMs: z.int().positive(),
  quote: z.strictObject({
    launchId: aiAddress,
    coinType: z.string().regex(COIN_TYPE),
    symbol: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/),
    amount: z.literal("0.001"),
    decimals: z.int().min(0).max(10),
    output: tokenAmount,
    minimum: tokenAmount,
    slippageBps: z.literal(50),
    fee: z.string().min(1).max(512).regex(/^[0-9a-zA-Z_.+ ]+$/),
    gasBudgetMist: z.literal("50000000"),
    checkpoint: z.string().regex(/^[1-9][0-9]{0,19}$/),
    asOf: z.iso.datetime(),
  }).refine((quote) => quote.coinType.endsWith("::" + quote.symbol)),
});
const buyCheck = recoveryTarget.extend({
  valid: z.literal(true),
  expiresAtMs: z.int().positive(),
});
const buyResult = z.strictObject({
  digest: socialDigestSchema,
  status: z.enum(["confirmed", "submitted", "failed"]),
});
export type ReviewedAiBuy = Readonly<z.infer<typeof buyReview>>;

const status = z.object({
  address: z.string().regex(/^0x[0-9a-f]{64}$/i),
  botUsername: z.string().regex(/^[a-z][a-z0-9_]{1,28}bot$/i),
  grantId: z.uuid().nullable(),
  linked: z.boolean(),
  // An unavailable or malformed wallet must never block disconnect or imply eligibility.
  ownerRecoveryEnabled: z.literal(true).optional().catch(undefined),
  offlineAuto: offlineAuto.nullish().catch(null),
  offlineAutoRemoved: recoveryTarget.nullish().catch(null),
  ownerBuyEnabled: z.literal(true).optional().catch(undefined),
  submittedDigest: socialDigestSchema.optional(),
  telegramId: telegramId.optional().catch(undefined),
  aiWallet: aiWallet.nullable().optional().catch(undefined),
}).refine((value) => value.linked === !!value.grantId);
const started = z.object({ challenge: z.uuid() });
const accepted = z.object({ ok: z.literal(true) });
export type LinkStatus = z.infer<typeof status>;

export function linkedAIAccount(status?: LinkStatus, depositsEnabled = false) {
  if (!status?.linked || !status.grantId || !status.telegramId || status.aiWallet === undefined) {
    return;
  }
  if (status.aiWallet?.address === status.address.toLowerCase()) {
    return;
  }

  const wallet = status.aiWallet && {
    ...status.aiWallet,
    depositEnabled: depositsEnabled && !!status.ownerRecoveryEnabled && status.aiWallet.depositEnabled,
  };
  return { grantId: status.grantId, telegramId: status.telegramId, wallet };
}

export function telegramClient(token: AccessTokenSource, signal: AbortSignal) {
  async function request<T>(schema: z.ZodType<T>, body?: Record<string, unknown>): Promise<T> {
    const auth = await socialRequestAuth(token);
    if (!auth?.headers.authorization) throw Error("unauthorized");
    signal.throwIfAborted();
    const [response, data] = await withAnyAbort([signal], 15_000, async (deadline): Promise<[Response, unknown]> => {
      const answer = await gatedFetch("/api/social/telegram", {
        ...auth,
        cache: "no-store",
        redirect: "error",
        signal: deadline,
        ...(body && {
          method: "POST",
          headers: { ...auth.headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      });
      return [answer, await answer.json()];
    });
    if (!response.ok) {
      const result = z.object({ error: z.object({ code: z.string() }) }).safeParse(data);
      throw Error(result.success ? result.data.error.code : "invalid_response");
    }
    return schema.parse(data);
  }
  return {
    status: () => request(status),
    start: (address: string) => request(started, { action: "start", address }),
    confirm: (challenge: string, code: string) => request(accepted, { action: "confirm", challenge, code, approved: true }),
    cancel: (challenge: string) => request(accepted, { action: "cancel", challenge }),
    createAIWallet: (grantId: string, telegramId: string) =>
      request(accepted, { action: "create_ai_wallet", grantId, telegramId, approved: true }),
    recoverAIWallet: () => request(recoveryTarget, { action: "recover_ai_wallet" }),
    reviewOwnerBuy: () => request(buyReview, { action: "review_owner_buy" }),
    checkOwnerBuy: (id: string, digest: string, grantId: string) =>
      request(buyCheck, { action: "check_owner_buy", id, digest, grantId }),
    submitOwnerBuy: (id: string, digest: string, signature: string) =>
      request(buyResult, { action: "submit_owner_buy", id, digest, signature }),
    ownerBuyReceipt: (digest: string) => request(buyResult, { action: "owner_buy_receipt", digest }),
    disconnect: (grantId: string) => request(accepted, { action: "disconnect", grantId }),
  };
}
