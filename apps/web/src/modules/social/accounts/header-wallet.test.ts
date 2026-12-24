import assert from "node:assert/strict";
import test from "node:test";

import type { SocialMeAccount } from "@blast/core/modules/social/contracts/me.ts";
import { READY_PORTFOLIO } from "#web/test/fixtures/social/ready-portfolio.ts";

import { readHeaderWallet } from "./header-wallet.ts";

const origin = "https://blast.fun";
const did = "did:privy:pilot";
const own = `0x${"a".repeat(64)}`;
const slush = `0x${"b".repeat(64)}`;
const accountWith = (...wallets: SocialMeAccount["wallets"]): SocialMeAccount => ({
  account_id: "00000000-0000-4000-8000-000000000001", kind: "new", callsign: "pilot", display_name: "Pilot", avatar_url: null,
  x_handle: null, verified: false, onboarding: { shown: true, completed: true }, privacy: "private", sharing_since_ms: null, wallets,
});
const embedded = { address: own, kind: "embedded", linked_at_ms: 1 } as const;
const seed = { did, expiresAtMs: Date.now() + 60_000, account: accountWith(embedded, { address: slush, kind: "external", linked_at_ms: 1 }) };
const page = (headers: Record<string, string> = {}) => new Request(`${origin}/api/social/me`, {
  headers: { cookie: "privy-token=a.b.c", "sec-fetch-dest": "document", authorization: "Bearer untrusted-page-header", ...headers },
});

test("a page load reads the summary of the reader's own Blast wallet with the reader's own sign-in", async () => {
  const asked: Request[] = [];
  const portfolio = READY_PORTFOLIO;
  const served = await readHeaderWallet(page(), seed, async (request) => { asked.push(request); return Response.json(portfolio); });
  assert.deepEqual([served?.did, served?.address, served?.portfolio], [did, own, portfolio]);
  assert.equal(asked.length, 1);
  const url = new URL(asked[0]!.url);
  assert.deepEqual([url.origin + url.pathname, url.searchParams.get("wallet"), url.searchParams.get("view")], [`${origin}/api/social/me/portfolio`, own, "summary"]);
  assert.equal(asked[0]!.headers.get("authorization"), "Bearer a.b.c", "never the header the page came with");
  assert.doesNotMatch(JSON.stringify(served), /a\.b\.c/);
});

test("nothing is asked without a verified Privy account, one Blast wallet, its token and a page load", () => {
  const none = async () => { throw new Error("Unexpected balance read"); };
  assert.equal(readHeaderWallet(page(), undefined, none), undefined, "a visitor, or a wallet session");
  assert.equal(readHeaderWallet(page(), { ...seed, account: accountWith({ address: slush, kind: "external", linked_at_ms: 1 }) }, none), undefined, "no Blast wallet");
  assert.equal(readHeaderWallet(page({ cookie: "privy-session=t" }), seed, none), undefined, "no token");
  assert.equal(readHeaderWallet(page({ "sec-fetch-dest": "empty" }), seed, none), undefined, "a refresh in place");
});

test("a refused, failed, malformed or still syncing read leaves the balance to the browser", async () => {
  const syncing = { ...READY_PORTFOLIO, wallet_sync: { status: "syncing", checkpoint: null, as_of_ms: null } };
  const answers = [
    async () => new Response(null, { status: 401 }),
    async () => new Response(null, { status: 403 }),
    async () => { throw new Error("Unreachable"); },
    async () => Response.json({ balances: "?" }),
    async () => Response.json(syncing),
  ];
  for (const answer of answers) assert.equal(await readHeaderWallet(page(), seed, answer), null);
});

test("a slow read is given up, so the page's response does not stay open", { timeout: 5_000 }, async () => {
  const stalled = ({ signal }: Request) => new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  assert.equal(await readHeaderWallet(page(), seed, stalled), null);
});
