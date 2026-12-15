import { createHash } from "node:crypto";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import { z } from "zod";

export const maxAutoLifetimeMs = 2 * 60 * 60 * 1000;

const blasty = "0xe7a1a9ee8778d93fbbb968fa0cd82e4925c12dc972b631cc7dff82e1e103b235::blasty::BLASTY";
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const enrollment = z.strictObject({
  amount: z.enum(["0.001", "0.01"]).optional(),
  coinType: z.string().max(512).regex(COIN_TYPE),
  launchId: z.string().regex(/^0x[0-9a-f]{64}$/),
  address: z.string().regex(/^0x[0-9a-f]{64}$/),
  signerId: id,
  policyId: id,
  expiresAtMs: z.int().positive().multipleOf(1000),
  signerKeyHash: z.string().regex(/^[0-9a-f]{64}$/),
  grantHash: z.string().regex(/^[0-9a-f]{64}$/),
}).refine((grant) => grant.amount !== "0.01" || grant.coinType === blasty);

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

// Existing grants authorize only the original command and amount.
export function autoCommand(grant: Pick<AutoConfig, "amount" | "coinType">) {
  if (grant.amount === undefined || grant.amount === "0.001") return "swap";
  if (grant.amount === "0.01" && grant.coinType === blasty) return "swap 0.01 SUI to BLASTY";
  throw new TypeError("Invalid Offline Auto order");
}

// The wallet owner, not the service key, owns the Privy policy. Commit the
// approved order into that record before presenting its ID for enrollment.
export function policyName(grant: Omit<AutoConfig, "policyId">) {
  const amount = grant.amount ?? "0.001";
  const fee = amount === "0.01" ? "0.00015 SUI" : "0.000015 SUI";
  const scope = JSON.stringify([
    "sui:mainnet", autoCommand(grant), grant.grantHash, grant.address, grant.signerId, grant.signerKeyHash,
    grant.expiresAtMs, grant.launchId, grant.coinType, amount, 50, "50000000", fee,
  ]);
  return "Blast swap " + createHash("sha256").update(scope).digest("base64url");
}
