import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import { z } from "zod";

export const maxAutoLifetimeMs = 2 * 60 * 60 * 1000;

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const auto = z.strictObject({
  coinType: z.string().max(512).regex(COIN_TYPE),
  launchId: z.string().regex(/^0x[0-9a-f]{64}$/),
  address: z.string().regex(/^0x[0-9a-f]{64}$/),
  signerId: id,
  policyId: id,
  expiresAtMs: z.int().positive().multipleOf(1000),
  signerKeyHash: z.string().regex(/^[0-9a-f]{64}$/),
  grantHash: z.string().regex(/^[0-9a-f]{64}$/),
});

export type AutoConfig = Readonly<z.infer<typeof auto>>;

// Non-secret enrollment metadata only. Expired signers must remain removable.
export function autoConfig(env: Readonly<Record<string, string | undefined>>): AutoConfig | null {
  const raw = env.BLAST_TELEGRAM_AUTO_CONFIG;
  if (!raw || raw.length > 1024) return null;
  try {
    return auto.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}
