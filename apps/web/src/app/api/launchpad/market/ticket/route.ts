import type { NextRequest } from "next/server";
import { gateCookieName, gateTokenIssuedAt, isSecureRequest } from "@blast/core/lib/web-security/gate-cookie.ts";
import { liveBrowserBucket, mintLiveTicket } from "@blast/core/modules/launchpad-contract/live-ticket.ts";
import { webConfig } from "#web/lib/server-config.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A 60-second, single-use ticket for the direct market socket. 204 while the
 * socket is off (`BLAST_LIVE_SOCKET_URL` unset): the tab has no live stream
 * and asks again later. The proxy's API gate admits only first-party browsers;
 * the socket's per-address limits bound how often tickets are spent.
 */
export function POST(request: NextRequest): Response {
  const { gate, liveSocket, relay } = webConfig();
  const headers = { "Cache-Control": "no-store" };
  if (!liveSocket || !relay.hints) {
    return new Response(null, { status: 204, headers });
  }
  // Share the existing gate cookie across tabs. Only its site-specific HMAC
  // reaches the relay. Without a verified gate token the legacy limits apply.
  const cookie = request.cookies.get(gateCookieName(isSecureRequest(request)))?.value;
  const now = Date.now();
  const browser = cookie && gate.keys && gateTokenIssuedAt(cookie, gate.keys, now) !== null
    ? liveBrowserBucket(relay.hints.secret, relay.siteOrigin, cookie) : undefined;
  const { ticket, expiresAtMs } = mintLiveTicket(relay.hints.secret, relay.siteOrigin, now, browser);
  return Response.json({ url: liveSocket.url, ticket, expires_at_ms: expiresAtMs }, { headers });
}
