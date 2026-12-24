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
 *    `SocialWalletChallenge` (201), the same for every address: whether an
 *    account holds it is answered only once the caller has proved it (3).
 * 2. The wallet signs `message` as a Sui personal message.
 * 3. `POST /api/social/me/wallets { challenge_id, address, message,
 *    signature, wallet? }` verifies the signature (Ed25519, secp256k1,
 *    secp256r1, multisig or zkLogin) and links the address: answer
 *    `SocialWalletLinked` (201, or 200 when the address was already the
 *    caller's). A wrong, reused or expired signature, or a message that is not
 *    the challenge's, is `400 invalid_signature` and links nothing. A proven
 *    address another account holds, through any wallet source, is
 *    `409 wallet_taken`.
 *
 * The challenge service keeps only hashes of the message and its nonce, so
 * the client sends the message (and its address) back with the signature;
 * the service compares both with the stored challenge.
 *
 * `wallet` names the wallet that signed, for display: `slush` lists the
 * address as "Slush"; anything else (the default) as an external wallet.
 * `wallet_app` is the wallet-standard name of the app that signed; `me`
 * returns it as the wallet's `app`, so every device can show that app. Linking
 * an address the account already holds again updates it (never clears it).
 *
 * Unlinking (`DELETE /api/social/me/wallets`) takes a fresh signature over a
 * challenge issued with `purpose: "unlink"` (action `unlink_wallet`), one
 * time and expiring after 5 minutes. With `signer: "session"` the signing
 * wallet (`me`'s `signing_wallet`) signs: the account's main wallet, when this
 * session signed in with it (the Blast wallet for an X or Google sign-in). It
 * has already proven it belongs to the account, so a wallet the trader no
 * longer holds can still be unlinked; a session on another wallet cannot sign.
 * Without `signer` the wallet being removed signs (older pages).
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

/** What a wallet challenge is for: linking the wallet, or unlinking it. */
export const SOCIAL_WALLET_CHALLENGE_PURPOSES = ["link", "unlink"] as const;
export type SocialWalletChallengePurpose = (typeof SOCIAL_WALLET_CHALLENGE_PURPOSES)[number];

/** Who signs an unlink: the session's signing wallet (`me`'s `signing_wallet`). Left out, the wallet being removed signs. */
export const SOCIAL_WALLET_UNLINK_SIGNERS = ["session"] as const;
export type SocialWalletUnlinkSigner = (typeof SOCIAL_WALLET_UNLINK_SIGNERS)[number];

const unlinkSignerSchema = z.enum(SOCIAL_WALLET_UNLINK_SIGNERS).optional().meta({
  description: "session: the caller's signing wallet signs the unlink (the wallet this session signed in with, or the account's Blast wallet for an X or Google sign-in); a caller without one is 400 invalid_request. Left out, the wallet being removed signs.",
});

export const socialWalletChallengeRequestSchema = z.strictObject({
  address: socialAddressInputSchema,
  purpose: z.enum(SOCIAL_WALLET_CHALLENGE_PURPOSES).optional().meta({
    description: "link (the default) for POST /api/social/me/wallets; unlink for DELETE /api/social/me/wallets, where the address must be a wallet the caller's account lists as slush or external (else 409 wallet_unlink_changed).",
  }),
  signer: unlinkSignerSchema,
}).meta({
  title: "Wallet challenge request",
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
  description: "POST /api/social/me/wallets/challenge 201: the personal message to sign, bound to the caller's account, this site and the address. address is the wallet that signs: the requested address, or the signing wallet for signer session (the message then names the wallet it unlinks).",
});

export type SocialWalletChallenge = Readonly<z.infer<typeof socialWalletChallengeSchema>>;

/** A wallet app's wallet-standard name, as a link stores it: trimmed, 1 to 40 characters, no control characters. */
export const SOCIAL_WALLET_APP_MAX_LENGTH = 40;
export const socialWalletAppSchema = z.string().trim().min(1).max(SOCIAL_WALLET_APP_MAX_LENGTH).regex(/^[^\p{Cc}\p{Cf}]+$/u);

export const socialWalletLinkRequestSchema = z.strictObject({
  challenge_id: socialUuidSchema,
  address: socialAddressInputSchema,
  message: walletChallengeMessageSchema,
  signature: walletChallengeSignatureSchema,
  wallet: z.enum(SOCIAL_LINKED_WALLET_KINDS).optional(),
  wallet_app: socialWalletAppSchema.optional().meta({
    description: "The wallet-standard name of the app that signed (1 to 40 characters once trimmed, no control characters). GET /api/social/me returns it as the wallet's app.",
  }),
}).meta({
  title: "Wallet link request",
  description: "POST /api/social/me/wallets body. Closed: the challenge, its message and address as issued, the wallet's signature, and optionally which wallet and which wallet app signed.",
});

export type SocialWalletLinkRequest = Readonly<z.infer<typeof socialWalletLinkRequestSchema>>;

export const socialWalletUnlinkRequestSchema = z.strictObject({
  account_id: socialUuidSchema,
  address: socialAddressInputSchema,
  confirm_account_deletion: z.boolean(),
  challenge_id: socialWalletLinkRequestSchema.shape.challenge_id,
  message: socialWalletLinkRequestSchema.shape.message,
  signature: socialWalletLinkRequestSchema.shape.signature,
  signer: unlinkSignerSchema,
}).meta({
  title: "Linked wallet unlink request",
  description: "DELETE /api/social/me/wallets body. Any linked wallet (Slush or an outside wallet) can be unlinked, never the Blast wallet. A fresh signature is required: the challenge from POST /api/social/me/wallets/challenge with purpose \"unlink\" (and the same signer), its message as issued and the signature of the wallet it names; a wrong, reused or expired signature, or one bound to another wallet, is 400 invalid_signature and unlinks nothing. With signer session the caller's signing wallet signs; without it the wallet being removed signs. The account must match the caller. Deletion must be confirmed when unlinking closes the account (that wallet is its only wallet and it has no Privy sign-in); a confirmation it does not need closes nothing.",
});

export type SocialWalletUnlinkRequest = Readonly<z.infer<typeof socialWalletUnlinkRequestSchema>>;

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
