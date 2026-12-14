import { z } from "zod";

import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { socialRequestAuth, type AccessTokenSource } from "#web/components/social/social-fetch.ts";

const aiAddress = z.string().regex(/^0x(?!0{64}$)[0-9a-f]{64}$/);
const recoveryTarget = z.strictObject({
  address: aiAddress,
  walletId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
});
const aiWallet = z.object({
  address: aiAddress,
  network: z.literal("sui:mainnet"),
  balanceMist: z.string().regex(/^(0|[1-9][0-9]{0,19})$/).refine(
    (amount) => amount.length < 20 || amount <= "18446744073709551615",
  ).nullable(),
  depositEnabled: z.boolean(),
  tradingEnabled: z.literal(false),
});

const status = z.object({
  address: z.string().regex(/^0x[0-9a-f]{64}$/i),
  botUsername: z.string().regex(/^[a-z][a-z0-9_]{1,28}bot$/i),
  grantId: z.uuid().nullable(),
  linked: z.boolean(),
  // An unavailable or malformed wallet must never block disconnect or imply eligibility.
  ownerRecoveryEnabled: z.literal(true).optional().catch(undefined),
  telegramId: z.string().regex(/^[1-9][0-9]{0,15}$/).optional().catch(undefined),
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
    const response = await gatedFetch("/api/social/telegram", {
      ...auth,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      ...(body && {
        method: "POST",
        headers: { ...auth.headers, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    const data: unknown = await response.json();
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
    disconnect: (grantId: string) => request(accepted, { action: "disconnect", grantId }),
  };
}
