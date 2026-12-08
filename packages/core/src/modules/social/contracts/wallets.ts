import { z } from "zod";

import { SOCIAL_WALLET_KINDS } from "./me.ts";
import { socialAddressInputSchema, socialAddressSchema, socialUuidSchema } from "./primitives.ts";
import { walletChallengeMessageSchema, walletChallengeSignatureSchema, walletTimestampSchema } from "./wallet-sign-in.ts";

/**
 * Linking an external Sui wallet to the caller's Blast Account by a signed
 * challenge (T-017; canonical UI §14.3). Both routes need an account, count
 * in the `social_wallet_link` bucket (10 per hour per account) and answer
 * `private, no-store`.
 *
 * 1. `POST /api/social/me/wallets/challenge { address }` issues a
 *    personal-message challenge through Mission Control's wallet-challenge
 *    service (action `link_wallet`, bound to the account, this site's origin
 *    and the address; it expires after 5 minutes). Answer
 *    `SocialWalletChallenge` (201). An address another account already holds,
 *    through any wallet source, is `409 wallet_taken` before anything is
 *    signed.
 * 2. The wallet signs `message` as a Sui personal message.
 * 3. `POST /api/social/me/wallets { challenge_id, address, message,
 *    signature, wallet? }` verifies the signature (Ed25519, secp256k1,
 *    secp256r1, multisig or zkLogin) and links the address: answer
 *    `SocialWalletLinked` (201, or 200 when the address was already the
 *    caller's). A wrong, reused or expired signature, or a message that is not
 *    the challenge's, is `400 invalid_signature` and links nothing. An address
 *    another account holds is `409 wallet_taken`.
 *
 * The challenge service keeps only hashes of the message and its nonce, so
 * the client sends the message (and its address) back with the signature;
 * the service compares both with the stored challenge.
 *
 * `wallet` names the wallet that signed, for display: `slush` lists the
 * address as "Slush"; anything else (the default) as an external wallet.
 */
export const SOCIAL_WALLET_CHALLENGE_ROUTE = "POST /api/social/me/wallets/challenge";
export const SOCIAL_WALLET_CHALLENGE_PATH = "/api/social/me/wallets/challenge";
export const SOCIAL_WALLET_LINK_ROUTE = "POST /api/social/me/wallets";
export const SOCIAL_WALLET_LINK_PATH = "/api/social/me/wallets";
export const SOCIAL_WALLET_UNLINK_ROUTE = "DELETE /api/social/me/wallets";
/**
 * `POST /api/social/me/wallets/session { address }`: a Privy-signed-in caller
 * trades from a wallet already linked to their account, with no new signed
 * message (the link was the proof). The address must be listed on the
 * caller's account (`GET /api/social/me`) as `slush` or `external`; an
 * embedded wallet, an unlisted address or one another account also holds is
 * `409 wallet_unlink_changed` (the caller's list is out of date). Answer 201
 * `{ expires_at_ms }` with the wallet session cookies that wallet sign-in sets
 * (`contracts/wallet-sign-in.ts`); every trade still asks the wallet to sign.
 * A wallet-session caller is `400 invalid_request`: only a Privy session may
 * open a linked wallet, so unlinking a wallet ends every session it opened.
 * Bucket `social_account_update` (per account); `Origin` must be the site's.
 */
export const SOCIAL_WALLET_SWITCH_ROUTE = "POST /api/social/me/wallets/session";
export const SOCIAL_WALLET_SWITCH_PATH = "/api/social/me/wallets/session";

export const socialWalletUnlinkRequestSchema = z.strictObject({
  account_id: socialUuidSchema,
  address: socialAddressInputSchema,
  confirm_account_deletion: z.boolean(),
}).meta({
  title: "Linked wallet unlink request",
  description: "DELETE /api/social/me/wallets body. Any linked wallet (Slush or an outside wallet) can be unlinked, never the Blast wallet. The account must match the caller. Deletion must be confirmed when unlinking closes the account (that wallet is its only wallet and it has no Privy sign-in); a confirmation it does not need closes nothing.",
});

export type SocialWalletUnlinkRequest = Readonly<z.infer<typeof socialWalletUnlinkRequestSchema>>;

export const socialWalletUnlinkedSchema = z.strictObject({
  account_deleted: z.boolean(),
  signed_out: z.boolean(),
}).meta({
  title: "Unlinked wallet",
  description: "DELETE /api/social/me/wallets 200. Indicates whether the account was closed and whether the caller must sign in again.",
});

export type SocialWalletUnlinked = Readonly<z.infer<typeof socialWalletUnlinkedSchema>>;

export const socialWalletSwitchRequestSchema = z.strictObject({
  address: socialAddressInputSchema,
}).meta({
  title: "Linked wallet session request",
  description: "POST /api/social/me/wallets/session body. Closed: a wallet linked to the caller's account.",
});

export type SocialWalletSwitchRequest = Readonly<z.infer<typeof socialWalletSwitchRequestSchema>>;

export const socialWalletSwitchedSchema = z.strictObject({
  expires_at_ms: walletTimestampSchema,
}).meta({
  title: "Linked wallet session",
  description: "POST /api/social/me/wallets/session 201: the wallet session's expiry; the response sets the wallet session cookies.",
});

export type SocialWalletSwitched = Readonly<z.infer<typeof socialWalletSwitchedSchema>>;

/** What a linked wallet is listed as: "Slush", or an external wallet. */
export const SOCIAL_LINKED_WALLET_KINDS = ["slush", "external"] as const;
export type SocialLinkedWalletKind = (typeof SOCIAL_LINKED_WALLET_KINDS)[number];

export const socialWalletChallengeRequestSchema = z.strictObject({
  address: socialAddressInputSchema,
}).meta({
  title: "Wallet link challenge request",
  description: "POST /api/social/me/wallets/challenge body. Closed.",
});

export type SocialWalletChallengeRequest = Readonly<z.infer<typeof socialWalletChallengeRequestSchema>>;

export const socialWalletChallengeSchema = z.strictObject({
  challenge_id: socialUuidSchema,
  address: socialAddressSchema,
  message: walletChallengeMessageSchema,
  expires_at_ms: walletTimestampSchema,
}).meta({
  title: "Wallet link challenge",
  description: "POST /api/social/me/wallets/challenge 201: the personal message to sign, bound to the caller's account, this site and the address.",
});

export type SocialWalletChallenge = Readonly<z.infer<typeof socialWalletChallengeSchema>>;

export const socialWalletLinkRequestSchema = z.strictObject({
  challenge_id: socialUuidSchema,
  address: socialAddressInputSchema,
  message: walletChallengeMessageSchema,
  signature: walletChallengeSignatureSchema,
  wallet: z.enum(SOCIAL_LINKED_WALLET_KINDS).optional(),
}).meta({
  title: "Wallet link request",
  description: "POST /api/social/me/wallets body. Closed: the challenge, its message and address as issued, the wallet's signature, and optionally which wallet signed.",
});

export type SocialWalletLinkRequest = Readonly<z.infer<typeof socialWalletLinkRequestSchema>>;

export const socialWalletLinkedSchema = z.strictObject({
  wallet: z.strictObject({
    address: socialAddressSchema,
    kind: z.enum(SOCIAL_WALLET_KINDS),
    linked_at_ms: walletTimestampSchema,
  }),
}).meta({
  title: "Linked wallet",
  description: "POST /api/social/me/wallets 201 (200 when it was already linked): the wallet as GET /api/social/me lists it.",
});

export type SocialWalletLinked = Readonly<z.infer<typeof socialWalletLinkedSchema>>;

export { isSuiAddressInput } from "@blast/core/lib/sui/ids.ts";
