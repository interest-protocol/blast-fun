/**
 * The stub's social backend: health, the viewer's account and wallet session (sign-in accepts the stub
 * wallet's signature without verifying it: there is no key, and nothing here is production code), and the
 * social reads Home shows. Shapes follow `packages/core/src/modules/social/contracts/*`.
 */
import { randomBytes, randomUUID } from "node:crypto";

import { VIEWER } from "./board.ts";
import { ALTERNATE_ADDRESS, ALTERNATE_DID, ALTERNATE_TOKEN, HEADER_AVATAR } from "./header-account.ts";
import { json, sessionOf, unauthorized, type Route } from "./route.ts";

const SESSION_COOKIE = "__Host-blast_wallet";
const HINT_COOKIE = "__Host-blast_wallet_hint";
const DAY_S = 86_400;

export const viewerAccount = () => ({
  account_id: VIEWER.accountId, kind: "new", callsign: VIEWER.callsign, display_name: VIEWER.displayName, avatar_url: process.env.E2E_HEADER_SIGN_IN === "1" ? HEADER_AVATAR : null, x_handle: null,
  verified: false, onboarding: { shown: true, completed: true }, privacy: "public", sharing_since_ms: null,
  wallets: [
    { address: VIEWER.address, kind: "external", linked_at_ms: Date.now() - 86_400_000 },
    // The wallet picker requires a linked address before it can verify a switch.
    ...(process.env.E2E_HEADER_SIGN_IN === "1" ? [{ address: ALTERNATE_ADDRESS, kind: "embedded", linked_at_ms: Date.now() - 86_400_000 }] : []),
  ],
});

const asOf = () => ({ checkpoint: 1000, timestamp_ms: Date.now() - 1000, lag_ms: 1000 });
const challenges = new Map<string, string>();

export function socialRoutes(): Route[] {
  return [
    { method: "GET", path: "/api/social/health", handle: () => json({ checkedAt: Date.now(), backend: "healthy", sui: { status: "healthy", checkpoint: "1000", timestampMs: Date.now() - 1_000 } }) },
    {
      method: "GET", path: `/api/social/profiles/${VIEWER.callsign}`, handle: () => {
        const { callsign, display_name, avatar_url, x_handle, verified } = viewerAccount();
        return json({ callsign, display_name, avatar_url, x_handle, verified, private: false, portfolio_public: true, as_of: asOf() });
      },
    },
    {
      method: "GET", path: `/api/social/profiles/${VIEWER.callsign}/calls`,
      handle: () => json({ calls: [], track_record: { presales_backed: 0, launched: 0, pnl_usd: null }, as_of: asOf() }),
    },
    { method: "GET", path: "/api/social/me/presales", handle: (r) => sessionOf(r)
      ? json({ positions: [], created: [], watchlist: [], coins: [], vestings: [] }) : unauthorized() },
    { method: "GET", path: "/api/social/me", handle(r) {
      const session = sessionOf(r);
      if (!session) return unauthorized();
      // The backend proves whose Privy token the page's server sent; the browser's reader drops the field.
      return json({ account: viewerAccount(), ...(session === ALTERNATE_TOKEN ? { privy: { did: ALTERNATE_DID, expiresAtMs: Date.now() + 3_600_000 } } : {}) });
    } },
    {
      method: "POST", path: "/api/social/sign-in/challenge", async handle(r) {
        const { address } = await r.request.json() as { address: string };
        const id = randomUUID();
        const message = `Sign in to Blast (local e2e stub)\nAddress: ${address}\nOrigin: ${r.origin}\nNonce: ${randomBytes(8).toString("hex")}`;
        challenges.set(id, message);
        return json({ challenge_id: id, message, expires_at_ms: Date.now() + 300_000 });
      },
    },
    {
      method: "POST", path: "/api/social/sign-in/session", async handle(r) {
        const body = await r.request.json() as { challenge_id: string; message: string };
        if (challenges.get(body.challenge_id) !== body.message) return json({ error: { code: "wallet_proof_invalid" } }, 400);
        challenges.delete(body.challenge_id);
        const token = randomBytes(32).toString("base64url");
        r.sessions.add(token);
        const headers = new Headers({ "cache-control": "no-store" });
        headers.append("set-cookie", `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${30 * DAY_S}; HttpOnly; Secure; SameSite=Strict`);
        headers.append("set-cookie", `${HINT_COOKIE}=1; Path=/; Max-Age=${30 * DAY_S}; Secure; SameSite=Strict`);
        return Response.json({ expires_at_ms: Date.now() + 30 * DAY_S * 1000 }, { status: 201, headers });
      },
    },
    {
      method: "DELETE", path: "/api/social/sign-in/session", handle(r) {
        const token = sessionOf(r);
        if (token && token !== VIEWER.sessionToken) r.sessions.delete(token);
        const headers = new Headers({ "cache-control": "no-store" });
        headers.append("set-cookie", `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`);
        headers.append("set-cookie", `${HINT_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Strict`);
        return Response.json({ signed_in: false }, { headers });
      },
    },
  ];
}
