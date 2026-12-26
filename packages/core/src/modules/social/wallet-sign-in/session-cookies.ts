import { z } from "zod";

import { SOCIAL_WALLET_HINT_COOKIE, SOCIAL_WALLET_SESSION_COOKIE } from "../contracts/wallet-sign-in.ts";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The session token from a request's cookies; null when absent, malformed or sent twice. */
export function readWalletSessionToken(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  let token: string | null = null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 1 || part.slice(0, separator).trim() !== SOCIAL_WALLET_SESSION_COOKIE) continue;
    if (token !== null) return null;
    token = part.slice(separator + 1).trim();
  }
  return z.string().regex(TOKEN).safeParse(token).success ? token : null;
}

/**
 * The two cookies of a new session: the HttpOnly token and the readable hint.
 * Both are `__Host-` (Secure, Path=/, no Domain) and `SameSite=Strict`: only
 * same-site requests carry them, and the routes that read them are fetches.
 */
export function walletSessionCookies(token: string, maxAgeSeconds: number): readonly string[] {
  if (!z.tuple([z.string().regex(TOKEN), z.number().int().min(1)]).safeParse([token, maxAgeSeconds]).success) {
    throw new TypeError("Invalid wallet session cookie.");
  }
  return [
    `${SOCIAL_WALLET_SESSION_COOKIE}=${token}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=Strict`,
    `${SOCIAL_WALLET_HINT_COOKIE}=1; Path=/; Max-Age=${maxAgeSeconds}; Secure; SameSite=Strict`,
  ];
}

/** Clears both cookies. */
export function clearedWalletSessionCookies(): readonly string[] {
  return [
    `${SOCIAL_WALLET_SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`,
    `${SOCIAL_WALLET_HINT_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Strict`,
  ];
}
