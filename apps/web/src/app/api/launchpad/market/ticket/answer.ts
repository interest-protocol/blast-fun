import type { NextRequest } from "next/server";
import { appGatePerson, gateCookieName, gateTokenIssuedAt, isSecureRequest, type GateKeys } from "@blast/core/lib/web-security/gate-cookie.ts";
import { LIVE_APP_ORIGIN, liveBrowserBucket, mintLiveTicket } from "@blast/core/modules/launchpad-contract/live-ticket.ts";

export type LiveTicketConfig = Readonly<{
  gate: Readonly<{ keys: GateKeys | null }>;
  liveSocket: Readonly<{ url: string }> | null;
  relay: Readonly<{ siteOrigin: string; hints: Readonly<{ secret: string }> | null }>;
}>;

/**
 * A 60-second, single-use ticket for the direct market socket. 204 while the
 * socket is off (`BLAST_LIVE_SOCKET_URL` unset): the tab has no live stream
 * and asks again later. The proxy's API gate admits only first-party browsers;
 * the socket's per-address limits bound how often tickets are spent.
 *
 * The iPhone app's gate cookie comes from its sign-in, and gets a ticket for a
 * socket without an Origin, counted per person.
 */
export function liveTicketAnswer(request: NextRequest, { gate, liveSocket, relay }: LiveTicketConfig): Response {
  const headers = { "Cache-Control": "no-store" };
  if (!liveSocket || !relay.hints) {
    return new Response(null, { status: 204, headers });
  }
  // Share the existing gate cookie across tabs. Only its site-specific HMAC
  // reaches the relay. Without a verified gate token the legacy limits apply.
  const cookie = request.cookies.get(gateCookieName(isSecureRequest(request)))?.value;
  const now = Date.now();
  const person = cookie && gate.keys ? appGatePerson(cookie, gate.keys, now) : null;
  const origin = person ? LIVE_APP_ORIGIN : relay.siteOrigin;
  const browser = cookie && gate.keys && gateTokenIssuedAt(cookie, gate.keys, now) !== null
    ? liveBrowserBucket(relay.hints.secret, origin, person ?? cookie) : undefined;
  const { ticket, expiresAtMs } = mintLiveTicket(relay.hints.secret, origin, now, browser);
  return Response.json({ url: liveSocket.url, ticket, expires_at_ms: expiresAtMs }, { headers });
}
