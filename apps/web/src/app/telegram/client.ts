import { z } from "zod";

import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { socialRequestAuth, type AccessTokenSource } from "#web/components/social/social-fetch.ts";

const status = z.object({
  address: z.string().regex(/^0x[0-9a-f]{64}$/i),
  botUsername: z.string().regex(/^[a-z][a-z0-9_]{1,28}bot$/i),
  grantId: z.uuid().nullable(),
  linked: z.boolean(),
}).refine((value) => value.linked === !!value.grantId);
const started = z.object({ challenge: z.uuid() });
const accepted = z.object({ ok: z.literal(true) });
export type LinkStatus = z.infer<typeof status>;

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
    disconnect: (grantId: string) => request(accepted, { action: "disconnect", grantId }),
  };
}
