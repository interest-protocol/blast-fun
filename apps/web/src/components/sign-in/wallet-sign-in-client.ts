import { withdrawalSwitchBlock } from "../social/coins/withdraw-attempt.ts";
import { gatedFetch, type GatedInit } from "#web/lib/api-gate-client.ts";
import { isWalletRejection } from "#web/lib/sui-signing.ts";
import {
  SOCIAL_WALLET_SIGN_IN_CHALLENGE_PATH,
  SOCIAL_WALLET_HINT_COOKIE,
  SOCIAL_WALLET_SESSION_PATH,
  socialWalletSignInChallengeSchema,
} from "@blast/core/modules/social/contracts/wallet-sign-in.ts";

/**
 * The browser side of wallet sign-in (contracts in
 * `modules/social/contracts/wallet-sign-in.ts`). Every call is a same-origin
 * fetch: the session cookie is HttpOnly and `SameSite=Strict`, so it travels
 * only with same-origin requests and script never reads it. The readable
 * hint cookie only says that a session may exist, so the page knows to read
 * `me` with the cookie (a visitor without it never does).
 */

/** The wallet that signs: a Sui wallet (dApp Kit) in the app, a stub in tests. */
export type WalletSigner = Readonly<{
  /** Connects (asking the user) and answers the account's address. */
  connect(): Promise<string>;
  /** Signs the challenge text as a Sui personal message; answers the serialized signature. */
  signPersonalMessage(message: string): Promise<string>;
  /** Records the wallet app that holds the address, once the proof has succeeded. */
  remember?(): void;
  /** Forgets the connection: sign-in did not finish. */
  disconnect(): Promise<void>;
}>;

export type WalletSignInResult = "signed-in" | "cancelled" | "failed" | "rate-limited";

type Fetch = typeof globalThis.fetch;

/** Browser storage for the social sign-in kit and the wallet names it has connected. */
export const WALLET_SIGN_IN_STORAGE_KEY = "blast:social:sign-in:v1";
export const SLUSH_WEB_WALLET_ID = "com.mystenlabs.suiwallet.web";
/** The Slush web wallet's button name, which a linked wallet's app may be saved as. */
export const SLUSH_WEB_NAME = "Slush web";

const SLUSH_IDS = new Set(["com.mystenlabs.suiwallet", SLUSH_WEB_WALLET_ID, "Slush"]);

/** Slush's extension and its web wallet: one app, either of which signs for a Slush address. */
export function isSlushWalletId(id: string): boolean {
  return SLUSH_IDS.has(id);
}

/**
 * A wallet's name on its button. Slush's extension and its web wallet both call
 * themselves "Slush", so the web one says so: two identical buttons would not
 * tell the trader which opens a popup.
 */
export function suiWalletDisplayName(id: string, name: string): string {
  return id === SLUSH_WEB_WALLET_ID ? SLUSH_WEB_NAME : name;
}

export function rememberedWalletName(address: string): string | null {
  try {
    const name = localStorage.getItem(`${WALLET_SIGN_IN_STORAGE_KEY}:wallet:${address}`);
    const id = localStorage.getItem(`${WALLET_SIGN_IN_STORAGE_KEY}:wallet-id:${address}`);
    return name ?? (id && SLUSH_IDS.has(id) ? "Slush" : null);
  } catch {
    return null;
  }
}

/** Whether this browser holds the wallet session hint (a session may be live). */
export function hasWalletSessionHint(cookie: string): boolean {
  return cookie.split(";").some((part) => part.trim() === `${SOCIAL_WALLET_HINT_COOKIE}=1`);
}

async function post(fetchImpl: Fetch, path: string, body?: unknown, method = "POST", signal?: AbortSignal, retrySignal?: AbortSignal): Promise<Response> {
  const init: GatedInit = {
    retrySignal,
    method,
    cache: "no-store",
    signal,
    credentials: "same-origin",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
  return fetchImpl(path, init);
}

/**
 * Connect, ask for a challenge, sign it and prove it: on success the
 * response has set the session cookies. A signed-in wallet stays connected,
 * so the first trade opens one wallet popup (sign) instead of two (connect,
 * then sign); any other outcome drops the connection. A 429 anywhere is
 * `rate-limited`.
 */
export async function signInWithWallet(signer: WalletSigner, fetchImpl: Fetch = gatedFetch, signal?: AbortSignal, keepConnection = false): Promise<WalletSignInResult> {
  let address: string;
  try {
    address = await signer.connect();
  } catch (error) {
    return isWalletRejection(error) ? "cancelled" : "failed";
  }
  const result = await proveWallet(signer, address, fetchImpl, signal);
  if (result === "signed-in") signer.remember?.();
  else if (!keepConnection && !signal?.aborted) await signer.disconnect().catch(() => undefined);
  return result;
}

async function proveWallet(signer: WalletSigner, address: string, fetchImpl: Fetch, signal?: AbortSignal): Promise<WalletSignInResult> {
  try {
    signal?.throwIfAborted();
    const issued = await post(fetchImpl, SOCIAL_WALLET_SIGN_IN_CHALLENGE_PATH, { address }, "POST", signal);
    if (issued.status === 429) return "rate-limited";
    if (issued.status !== 200) return "failed";
    const challenge = socialWalletSignInChallengeSchema.safeParse(await issued.json());
    if (!challenge.success) return "failed";
    let signature: string;
    try {
      signal?.throwIfAborted();
      signature = await signer.signPersonalMessage(challenge.data.message);
    } catch (error) {
      return isWalletRejection(error) ? "cancelled" : "failed";
    }
    signal?.throwIfAborted();
    if (withdrawalSwitchBlock()) return "failed";
    const proved = await post(fetchImpl, SOCIAL_WALLET_SESSION_PATH, {
      challenge_id: challenge.data.challenge_id,
      address,
      message: challenge.data.message,
      signature,
    }, "POST", undefined, signal);
    if (proved.status === 429) return "rate-limited";
    return proved.status === 201 ? "signed-in" : "failed";
  } catch {
    return "failed";
  }
}

/** Ends the wallet session (if any) and clears its cookies; false when the server could not be reached. */
export async function endWalletSession(fetchImpl: Fetch = gatedFetch): Promise<boolean> {
  try {
    return (await post(fetchImpl, SOCIAL_WALLET_SESSION_PATH, undefined, "DELETE")).ok;
  } catch {
    return false;
  }
}
