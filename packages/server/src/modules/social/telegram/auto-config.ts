import { createHash } from "node:crypto";
import { exactDecimal, exactText, unitsAt } from "@blast/core/lib/exact-amount.ts";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import { z } from "zod";

export const maxAutoLifetimeMs = 2 * 60 * 60 * 1000;

// Frozen web-review and v1 authorization terms. Never infer v2 authority from these.
export const legacyAmount = "0.001";
export const legacySlippageBps = 50;
export const legacyFee = "0.000015 SUI";
export const legacyTerms = {
  maxAmount: legacyAmount, slippageBps: legacySlippageBps,
  maxFeeBps: 150, gasBudgetMist: "50000000",
} as const;
const maxMist = (1n << 64n) - 1n;

export function mist(value: string) {
  if (typeof value !== "string" || value.length > 21) return null;
  const parsed = exactDecimal(value);
  if (!parsed || !parsed.n || parsed.scale > 9 || exactText(parsed) !== value) return null;
  const atoms = unitsAt(parsed, 9, "floor");
  return atoms <= maxMist ? atoms : null;
}

export function isAutoAmount(value: string, maximum?: string) {
  const input = mist(value);
  const ceiling = maximum === undefined ? maxMist : mist(maximum);
  return input !== null && ceiling !== null && input <= ceiling;
}

export const autoTerms = z.strictObject({
  repeat: z.literal(true).optional(),
  maxAmount: z.string().refine((value) => isAutoAmount(value)),
  slippageBps: z.int().positive().max(1000),
  maxFeeBps: z.int().positive().max(10_000),
  gasBudgetMist: z.string().refine((value) => /^[1-9]\d{0,19}$/.test(value) && BigInt(value) <= maxMist),
});
export type AutoTerms = Readonly<z.infer<typeof autoTerms>>;
export function sameTerms(a?: AutoTerms, b?: AutoTerms) {
  return a === b || (!!a && !!b && a.repeat === b.repeat && a.maxAmount === b.maxAmount && a.maxFeeBps === b.maxFeeBps &&
    a.slippageBps === b.slippageBps && a.gasBudgetMist === b.gasBudgetMist);
}

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const enrollment = z.strictObject({
  terms: autoTerms.optional(),
  coinType: z.string().max(512).regex(COIN_TYPE),
  launchId: z.string().regex(/^0x[0-9a-f]{64}$/),
  address: z.string().regex(/^0x[0-9a-f]{64}$/),
  signerId: id,
  supervised: z.literal(true).optional(),
  // "any": while Auto is on, the Privy policy lets the AI wallet sign any
  // transaction until expiry (owner decision 2026-12-17). Callers keep their
  // own checks on what they sign. Without it, only transfers to the AI wallet.
  scope: z.literal("any").optional(),
  policyId: id.nullable(),
  expiresAtMs: z.int().positive().multipleOf(1000).nullable(),
  signerKeyHash: z.string().regex(/^[0-9a-f]{64}$/),
  grantHash: z.string().regex(/^[0-9a-f]{64}$/),
}).refine((grant) => grant.supervised
  ? grant.policyId === null && grant.expiresAtMs === null && grant.terms?.repeat === true && !grant.scope
  : grant.policyId !== null && grant.expiresAtMs !== null);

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

export function swapAmount(text: string, symbol: string, maximum: string) {
  const match = /^swap (\d+(?:\.\d+)?) SUI to ([A-Za-z][A-Za-z_0-9]*)$/i.exec(text.trim());
  if (!match || match[2].toUpperCase() !== symbol.toUpperCase()) return null;
  return isAutoAmount(match[1], maximum) ? match[1] : null;
}

// Keep v1 byte-identical. v2 commits the complete grant, including the
// canonical launch identity and user-visible limits, in a fixed order.
export function policyName(grant: Omit<AutoConfig, "policyId">) {
  const { terms } = grant;
  const scope = JSON.stringify([
    "sui:mainnet", grant.supervised ? "supervised-swap" : terms?.repeat ? "explicit-swap-v3" : terms ? "explicit-swap-v2" : "swap",
    ...(grant.scope ? ["scope-" + grant.scope] : []),
    grant.grantHash, grant.address, grant.signerId, grant.signerKeyHash,
    grant.expiresAtMs, grant.launchId, grant.coinType,
    ...(terms
      ? [terms.maxAmount, terms.slippageBps, terms.gasBudgetMist, terms.maxFeeBps]
      : [legacyAmount, legacySlippageBps, legacyTerms.gasBudgetMist, legacyFee]),
  ]);
  return "Blast swap " + createHash("sha256").update(scope).digest("base64url");
}
