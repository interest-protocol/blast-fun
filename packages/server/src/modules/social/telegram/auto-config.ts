import { createHash } from "node:crypto";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import { z } from "zod";

export const maxAutoLifetimeMs = 2 * 60 * 60 * 1000;

export const blasty = "0xe7a1a9ee8778d93fbbb968fa0cd82e4925c12dc972b631cc7dff82e1e103b235::blasty::BLASTY";
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const enrollment = z.strictObject({
  maxAmount: z.literal("1").optional(),
  coinType: z.string().max(512).regex(COIN_TYPE),
  launchId: z.string().regex(/^0x[0-9a-f]{64}$/),
  address: z.string().regex(/^0x[0-9a-f]{64}$/),
  signerId: id,
  policyId: id,
  expiresAtMs: z.int().positive().multipleOf(1000),
  signerKeyHash: z.string().regex(/^[0-9a-f]{64}$/),
  grantHash: z.string().regex(/^[0-9a-f]{64}$/),
}).refine((grant) => grant.maxAmount === undefined || grant.coinType === blasty);

export type AutoConfig = Readonly<z.infer<typeof enrollment>>;

// Non-secret enrollment metadata only. Expired signers must remain removable.
export function autoConfig(env: Readonly<Record<string, string | undefined>>): AutoConfig | null {
  const raw = env.BLAST_TELEGRAM_AUTO_CONFIG;
  if (!raw || raw.length > 1024) return null;
  try {
    return enrollment.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}

// A canonical positive SUI amount at most 1, with no fractional MIST.
export function isAutoAmount(value: string) {
  return typeof value === "string" && /^(?:1|0\.\d{0,8}[1-9])$/.test(value);
}

export function swapAmount(text: string) {
  const match = /^swap (\d+(?:\.\d+)?) SUI to BLASTY$/i.exec(text.trim());
  return match && isAutoAmount(match[1]) ? match[1] : null;
}

// The wallet owner, not the service key, owns the Privy policy. Commit the
// approved order into that record before presenting its ID for enrollment.
export function policyName(grant: Omit<AutoConfig, "policyId">) {
  // Preserve the original hash exactly. Only a separate owner-approved
  // policy can authorize variable-sized orders from explicit messages.
  const capped = grant.maxAmount === "1";
  const scope = JSON.stringify([
    "sui:mainnet", capped ? "swap <amount> SUI to BLASTY" : "swap",
    grant.grantHash, grant.address, grant.signerId, grant.signerKeyHash,
    grant.expiresAtMs, grant.launchId, grant.coinType, capped ? "max:1" : "0.001",
    50, "50000000", capped ? "max:150bps" : "0.000015 SUI",
  ]);
  return "Blast swap " + createHash("sha256").update(scope).digest("base64url");
}
