import { z } from "zod";

import { socialAddressSchema, socialCoinTypeSchema, socialDigestSchema, socialPositiveAtomsSchema, socialRequestIdSchema } from "./primitives.ts";

/**
 * What the iPhone app needs beyond the website's routes (docs/social/iphone-app-server.md).
 * The website signs in the page with Privy's browser kit. Privy's Swift kit
 * has no Sui wallet, so the app sends its owner's proof for one transaction
 * and the server passes it to Privy.
 */

/** Trades the app's Privy token for the API gate's cookie. */
export const APP_SESSION_PATH = "/api/social/me/app-session";
export const APP_WALLET_PATH = "/api/social/me/app-wallet";
export const APP_WALLET_SIGN_PATH = "/api/social/me/app-wallet/sign";
/** Builds a withdrawal for the phone to check and approve. Records and sends nothing. */
export const APP_WALLET_WITHDRAW_PATH = "/api/social/me/app-wallet/withdraw";
/** Sends a signed transaction that no gas reservation carries: a USDC withdrawal, or a trade the wallet pays for. */
export const APP_WALLET_SEND_PATH = "/api/social/me/app-wallet/send";

export const appSessionSchema = z.object({ expires_in_seconds: z.number().int().positive() });
export type AppSession = Readonly<z.infer<typeof appSessionSchema>>;

export const appWalletSchema = z.object({
  /** Null until the person has a Blast wallet; `POST` makes it. */
  wallet: z.object({
    /** Privy's wallet id: the app signs the request URL that contains it. */
    id: z.string().min(1),
    address: socialAddressSchema,
    /** A key other than the owner's, such as the Telegram bot's, may also sign for this wallet. */
    other_signers: z.boolean(),
  }).nullable(),
});
export type AppWallet = Readonly<z.infer<typeof appWalletSchema>>;

/** Sui's largest transaction is 128 KiB; base64 makes it a third larger. */
export const APP_SIGN_BODY_BYTES = 192 * 1024;
/** A phone's clock may be wrong, but a proof must not stay usable for long. */
export const APP_PROOF_LIFETIME_MS = 5 * 60_000;

export const appSignRequestSchema = z.strictObject({
  wallet_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  /** Base64 of the transaction's BCS bytes, exactly as the build route returned them. */
  transaction_bytes: z.base64().min(1),
  /** The `privy-request-expiry` inside the signed payload. */
  expires_at_ms: z.number().int().positive(),
  /** Base64 P-256 signature from Privy's `generateAuthorizationSignature`. */
  authorization_signature: z.base64().min(1).max(512),
});
export type AppSignRequest = Readonly<z.infer<typeof appSignRequestSchema>>;

export const appSignResponseSchema = z.object({
  /** The serialized Sui signature that execute takes as `user_signature`. */
  signature: z.string().min(1),
});
export type AppSignResponse = Readonly<z.infer<typeof appSignResponseSchema>>;

export const appWithdrawRequestSchema = z.strictObject({
  /** The id the app records the withdrawal under (`PUT /api/social/me/transfers/{request_id}`). */
  request_id: socialRequestIdSchema,
  coin_type: socialCoinTypeSchema,
  amount: socialPositiveAtomsSchema,
  recipient: socialAddressSchema,
});
export type AppWithdrawRequest = Readonly<z.infer<typeof appWithdrawRequestSchema>>;

export const appWithdrawResponseSchema = z.object({
  transaction_bytes: z.base64(),
  digest: socialDigestSchema,
  /** Null for USDC, which needs no gas: send it with `APP_WALLET_SEND_PATH`. */
  reservation_id: z.string().nullable(),
  /** Null for USDC: it stays valid for up to two days, so only its result on Sui settles it. */
  expires_at_ms: z.number().int().positive().nullable(),
});
export type AppWithdrawResponse = Readonly<z.infer<typeof appWithdrawResponseSchema>>;

export const appSendRequestSchema = z.strictObject({
  transaction_bytes: z.base64().min(1),
  signature: z.base64().min(1).max(4096),
});

export const appSendResponseSchema = z.object({
  digest: socialDigestSchema,
  /** `unknown`: it may be on Sui. Settle its digest; never build a second one. */
  outcome: z.enum(["success", "failure", "unknown"]),
});
export type AppSendResponse = Readonly<z.infer<typeof appSendResponseSchema>>;
