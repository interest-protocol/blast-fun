import { z } from "zod";

import { socialAddressSchema, socialCallsignSchema, socialUuidSchema } from "./primitives.ts";

/**
 * `GET /api/social/me` (200, `Cache-Control: private, no-store`): the caller's
 * Blast Account, or `account: null` when the signed-in caller has none. Privy
 * DIDs and X subjects never appear in it. JSON Schema:
 * `schemas/me-response.schema.json`.
 */

export const SOCIAL_ACCOUNT_KINDS = ["member", "new"] as const;
/** `member` extends a Mission Control profile; `new` holds its own callsign and Privy DID. */
export type SocialAccountKind = (typeof SOCIAL_ACCOUNT_KINDS)[number];

export const SOCIAL_PRIVACY = ["public", "private"] as const;
export type SocialPrivacy = (typeof SOCIAL_PRIVACY)[number];

export const SOCIAL_WALLET_KINDS = ["embedded", "slush", "external"] as const;
export type SocialWalletKind = (typeof SOCIAL_WALLET_KINDS)[number];

export const meResponseSchemaMetadata = z.registry<z.core.JSONSchemaMeta>();
const nullableText = z.xor([z.null(), z.string().min(1)])
  .register(meResponseSchemaMetadata, { id: "nullableText" });
const millis = z.number().nonnegative().refine(Number.isInteger).meta({ type: "integer" })
  .register(meResponseSchemaMetadata, { id: "millis", type: "integer" });

// Response schemas drop fields they do not know (Jose, 2026-12-04), so the server can add one without
// breaking a page that is already open or deployed: `z.object`, not `z.strictObject`, on everything `me` returns.
export const socialAccountWalletSchema = z.object({
  address: socialAddressSchema,
  kind: z.enum(SOCIAL_WALLET_KINDS),
  linked_at_ms: millis,
  app: z.string().min(1).optional().register(meResponseSchemaMetadata, {
    description: "The wallet app that signed the link, when known (its wallet-standard name). Absent from older servers.",
  }),
}).register(meResponseSchemaMetadata, { id: "wallet" });

export type SocialAccountWallet = Readonly<z.infer<typeof socialAccountWalletSchema>>;

export const socialMeAccountSchema = z.object({
  account_id: socialUuidSchema,
  kind: z.enum(SOCIAL_ACCOUNT_KINDS),
  callsign: socialCallsignSchema,
  display_name: nullableText,
  avatar_url: nullableText,
  x_handle: nullableText,
  verified: z.boolean().register(meResponseSchemaMetadata, { description: "OA-8: the account has a linked X account (a Mission Control member always has)." }),
  onboarding: z.object({ shown: z.boolean(), completed: z.boolean() }),
  privacy: z.enum(SOCIAL_PRIVACY),
  sharing_since_ms: z.xor([z.null(), millis]),
  wallets: z.array(socialAccountWalletSchema),
  x_or_google_sign_in: z.boolean().optional().register(meResponseSchemaMetadata, {
    description: "The account can sign in with X or Google (Privy), so unlinking its last wallet keeps it. Absent from older servers.",
  }),
  main_wallet: z.xor([z.null(), socialAddressSchema]).optional().register(meResponseSchemaMetadata, {
    description: "The account's main wallet, the only one that signs account changes such as an unlink: its Blast wallet, or for an account without one the wallet it signs in with. Null when there is none. Absent from older servers.",
  }),
  signing_wallet: z.xor([z.null(), socialAddressSchema]).optional().register(meResponseSchemaMetadata, {
    description: "The wallet that signs this session's account changes, such as an unlink with signer session: the main wallet, when this session signed in with it (an X or Google sign-in signs with the Blast wallet). Null otherwise. Absent from older servers.",
  }),
}).register(meResponseSchemaMetadata, { id: "account" });

export type SocialMeAccount = Readonly<Omit<z.infer<typeof socialMeAccountSchema>, "wallets"> & {
  wallets: readonly SocialAccountWallet[];
}>;

/** An account as routes see it once resolved: the `me` account without its wallets. */
export type SocialAccount = Omit<SocialMeAccount, "wallets">;

export const socialMeResponseSchema = z.object({
  account: z.xor([z.null(), socialMeAccountSchema]),
}).register(meResponseSchemaMetadata, {
  title: "Social account of the caller",
  description: "GET /api/social/me 200. Privy DIDs and X subjects never appear.",
});

export type SocialMeResponse = Readonly<{ account: SocialMeAccount | null }>;

/** Proof on the verified server-to-server page read. The browser API uses SocialMeResponse. */
export const privyAccountReadProofSchema = z.strictObject({
  did: z.string().startsWith("did:privy:").min("did:privy:".length + 1),
  expiresAtMs: z.number().int().positive(),
});

export type PrivyAccountReadProof = Readonly<z.infer<typeof privyAccountReadProofSchema>>;

export const SOCIAL_ME_ROUTE = "GET /api/social/me";
export const SOCIAL_ME_PATH = "/api/social/me";
/**
 * Says this client tolerates additive `me` fields (today `x_or_google_sign_in`, `main_wallet`, `signing_wallet` and each wallet's `app`). Tabs from
 * before the tolerant schema parse `me` strictly and never send it, so the server adds those fields only for a client
 * that can read them (as `PRESALE_COMMIT_FIELDS_HEADER` does).
 */
export const SOCIAL_ME_SIGN_IN_FIELD_HEADER = "x-blast-me-sign-in-field";

export const socialXHandleRefreshSchema = z.strictObject({ updated: z.boolean() });
