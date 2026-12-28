import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";

import { gateCookieName, issueAppGateCookie, mintGateToken, rotatingGateKeys, type GateKeys } from "@blast/core/lib/web-security/gate-cookie.ts";
import { LIVE_APP_ORIGIN, verifyLiveTicket } from "@blast/core/modules/launchpad-contract/live-ticket.ts";

import { liveTicketAnswer } from "./answer.ts";

const SITE = "https://blast.fun";
const SECRET = "h".repeat(48);
const KEYS = rotatingGateKeys("g".repeat(48), null);
const config = { gate: { keys: KEYS }, liveSocket: { url: "wss://live.blast.fun/v1/socket" }, relay: { siteOrigin: SITE, hints: { secret: SECRET } } };

async function ticketFor(cookie: string | null) {
  const request = new NextRequest(`${SITE}/api/launchpad/market/ticket`, { method: "POST", headers: cookie ? { cookie } : {} });
  return ((await liveTicketAnswer(request, config).json()) as { ticket: string }).ticket;
}
const site = new Request(SITE);
const appCookie = (person: string, keys: GateKeys = KEYS) => issueAppGateCookie(site, keys, person).split(";", 1)[0]!;

test("the app's cookie gets an app ticket, the same person every time", async () => {
  const [one, two, other] = await Promise.all(["did:privy:a", "did:privy:a", "did:privy:b"].map((person) => ticketFor(appCookie(person))));
  const person = (ticket: string) => verifyLiveTicket(SECRET, ticket, LIVE_APP_ORIGIN)?.browser;
  assert.ok(person(one!));
  assert.equal(person(one!), person(two!));
  assert.notEqual(person(one!), person(other!));
  assert.equal(verifyLiveTicket(SECRET, one!, SITE), null);
});

test("a browser's cookie, a strange one and none get the website's ticket", async () => {
  const browser = `${gateCookieName(true)}=${mintGateToken(KEYS)}`;
  for (const cookie of [browser, appCookie("did:privy:a", rotatingGateKeys("x".repeat(48), null)), null]) {
    const ticket = await ticketFor(cookie);
    assert.ok(verifyLiveTicket(SECRET, ticket, SITE));
    assert.equal(verifyLiveTicket(SECRET, ticket, LIVE_APP_ORIGIN), null);
  }
});

test("while the socket is off there is no ticket", () => {
  assert.equal(liveTicketAnswer(new NextRequest(SITE), { ...config, liveSocket: null }).status, 204);
});
