import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import type { Signer } from "@mysten/sui/cryptography";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { MLDSA65Keypair } from "@mysten/sui/keypairs/mldsa65";
import type { Pool } from "pg";

import { createPrivyTokenVerifier } from "@blast/core/lib/privy-adapter/token-verifier.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { walletChallengeRateLimiter } from "@blast/core/lib/web-security/rate-limits.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { syntheticSlushSigner } from "../../../../../core/test/fixtures/modules/mission-control/wallet-challenges/testing.ts";
import { WalletChallengeService } from "@blast/server/modules/mission-control/wallet-challenges/index.ts";
import { createSuiPersonalMessageVerifier } from "@blast/server/modules/mission-control/wallet-challenges/service.ts";
import { createSocialMeRoute } from "@blast/server/modules/social/accounts/me-route.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { SOCIAL_ME_SIGN_IN_FIELD_HEADER, type SocialMeResponse } from "@blast/core/modules/social/contracts/me.ts";
import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import { SOCIAL_WALLET_SESSION_COOKIE } from "@blast/core/modules/social/contracts/wallet-sign-in.ts";
import { createWalletSessionToken, liveWalletSession, walletSessionTokenHash } from "@blast/core/modules/social/wallet-sign-in/sessions.ts";
import type { SocialWalletChallenge, SocialWalletLinked, SocialWalletUnlinkRequest } from "@blast/core/modules/social/contracts/wallets.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { createSocialWalletRoutes } from "@blast/server/modules/social/wallets/route.ts";
import { uuid } from "../../../../../core/test/kit.ts";
import { aliasNode } from "../../../../test/fixtures/lib/alias-node.ts";

/**
 * Social-feed T-017 (AC-015, AC-016, AC-126): linking an external Sui wallet
 * by signed challenge, over the migrations as the web runtime role
 * `blast_web`, with a real Privy token verifier over a fixture ES256 key,
 * the Postgres rate limiter and Mission Control's real wallet-challenge
 * service, on a fixture node that knows one account's replacement key.
 */

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const MIGRATIONS = new URL("../../../../../core/src/modules/database/migrations/", import.meta.url);
const skip = databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const APP_ID = "social-wallets-app";
const NOW = Math.floor(Date.now() / 1_000);
const PEPPER = "social-wallets-fixture-pepper-0123456789";
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const verificationKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
const validator = createSocialValidator();
const POOL_SETTINGS = {
  connectionTimeoutMs: 5_000,
  idleInTransactionMs: 5_000,
  idleTimeoutMs: 1_000,
  lockTimeoutMs: 2_000,
  max: 8,
  statementTimeoutMs: 5_000,
};
const wallet = (tag: string) => `0x${tag.padStart(64, "0")}`;
const signer = (seed: number) => Ed25519Keypair.fromSecretKey(Uint8Array.from({ length: 32 }, (_, index) => (index * 7 + seed) % 256));

/** An account that kept its address and moved to a quantum-safe key, as Slush's upgrade does. */
const REKEYED = signer(91).toSuiAddress();
const QUANTUM_KEY = MLDSA65Keypair.fromSecretKey(new Uint8Array(32).fill(92));

/** The daily check of a session's key is not looked at here. */
const SIGNER_KEPT = () => ({ nodesDown: false });

const KAI = { id: uuid(0xb1), did: "did:privy:wallets-kai", callsign: "wal_kai" };
const NOVA = { id: uuid(0xb2), did: "did:privy:wallets-nova", callsign: "wal_nova" };
const NOBODY_DID = "did:privy:wallets-nobody";
/** A Mission Control member who never opened the social feed (no social account row). */
const MEMBER = { profileId: uuid(0xc1), did: "did:privy:wallets-member", callsign: "wal_member", slush: signer(43) };

function token(did: string): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "ES256", typ: "JWT" });
  const payload = encode({ aud: APP_ID, exp: NOW + 3_600, iat: NOW - 60, iss: "privy.io", sid: "s-1", sub: did });
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), { dsaEncoding: "ieee-p1363", key: keys.privateKey });
  return `${header}.${payload}.${signature.toString("base64url")}`;
}

function post(path: string, did: string | null, body: unknown, ip = "203.0.113.7"): readonly [Request, ReturnType<typeof testClient>] {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": ip };
  if (did) headers.authorization = `Bearer ${token(did)}`;
  return [new Request(`${ORIGIN}${path}`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }), testClient(ip)] as const;
}

type Clock = { now: number };

type Fixture = Readonly<{
  admin: Pool;
  web: Pool;
  clock: Clock;
  routes: ReturnType<typeof createSocialWalletRoutes>;
  me: ReturnType<typeof createSocialMeRoute>;
}>;

async function withDatabase(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const { url } = database;
  const admin = createPool(url, { max: 4 });
  const web = createRuntimePool(urlAs(url, "blast_web"), POOL_SETTINGS, "social-wallets-test");
  try {
    for (const account of [KAI, NOVA]) {
      await admin.query(
        `INSERT INTO social_accounts (account_id, privy_did, callsign, onboarding_shown_at, onboarded_at)
         VALUES ($1, $2, $3, now(), now())`,
        [account.id, account.did, account.callsign],
      );
    }
    await admin.query(
      `INSERT INTO mission_control_profiles (
         profile_id, privy_did, x_subject, sui_address, provider_wallet_reference, callsign, disclosure_version, disclosure_accepted_at
       ) VALUES ($1, $2, 'x-wallets-member', $3, 'wallet-member', $4, 'fixture-v1', now())`,
      [MEMBER.profileId, MEMBER.did, MEMBER.slush.toSuiAddress(), MEMBER.callsign],
    );
    const limiter = new PostgresRateLimitEnforcer({ pool: web, subjectPepper: PEPPER });
    const clock: Clock = { now: Date.now() };
    const challenges = new WalletChallengeService(web, {
      clock: () => new Date(clock.now),
      rateLimiter: walletChallengeRateLimiter(limiter),
      verifyPersonalMessage: createSuiPersonalMessageVerifier({ clients: [aliasNode({ [REKEYED]: [QUANTUM_KEY.toSuiAddress()] })] }),
    });
    const accounts = new PostgresSocialAccounts(() => web);
    const kit = createSocialRouteKit({
      tradingVisible: () => true,
      expectedOrigin: ORIGIN,
      verifyAccessToken: createPrivyTokenVerifier({ appId: APP_ID, verificationKey }),
      limiter,
      accounts,
      primary: () => web,
      walletSessions: { live: (sessionToken) => liveWalletSession(web, sessionToken, new Date(), SIGNER_KEPT) },
    });
    await run({
      admin,
      web,
      clock,
      routes: createSocialWalletRoutes({ kit, challenges: () => challenges, origin: ORIGIN }),
      me: createSocialMeRoute({ kit, accounts }),
    });
  } finally {
    await web.end();
    await admin.end();
    await database.drop();
  }
}

async function json<T>(response: Response, status: number, schema?: Parameters<typeof validator.validate>[0]): Promise<T> {
  const body: unknown = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  if (schema) assert.deepEqual(validator.validate(schema, body).errors, []);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.ok(response.headers.get("x-request-id"));
  return body as T;
}

async function refusal(response: Response, status: number, code: string): Promise<void> {
  const body = await json<{ error: { code: string } }>(response, status, "error");
  assert.equal(body.error.code, code);
}

async function challenge(routes: Fixture["routes"], did: string, address: string): Promise<SocialWalletChallenge> {
  return json<SocialWalletChallenge>(
    await routes.challenge.POST(...post("/api/social/me/wallets/challenge", did, { address })),
    201,
    "wallet-challenge-response",
  );
}

async function signed(keypair: Signer, issued: SocialWalletChallenge): Promise<string> {
  return (await keypair.signPersonalMessage(new TextEncoder().encode(issued.message))).signature;
}

/** A whole answer and the rate-limit budget it used, without what every request makes new: ids, the nonce, times and the address. */
async function plainAnswer(admin: Pool, response: Response, address: string) {
  const plain = (text: string) => text.replaceAll(address, "<address>")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<id>")
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>")
    .replace(/"expires_at_ms":\d+/, '"expires_at_ms":"<time>"')
    .replace(/Nonce: [\w-]+/i, "Nonce: <nonce>");
  const headers = [...response.headers].filter(([name]) => name !== "x-request-id" && name !== "date");
  const limits = (await admin.query("SELECT count(*)::int AS windows, sum(request_count)::int AS used FROM mission_control_rate_limit_windows")).rows[0];
  return { status: response.status, headers: headers.map(([name, value]) => [name, plain(value)]), body: plain(await response.text()), limits };
}

function linkBody(issued: SocialWalletChallenge, signature: string, extra: Record<string, unknown> = {}) {
  return { challenge_id: issued.challenge_id, address: issued.address, message: issued.message, signature, ...extra };
}

/** Empties the rate-limit windows, so a test can take more steps than one account's hourly link budget. */
async function resetLimits(admin: Pool): Promise<void> {
  await admin.query("DELETE FROM mission_control_rate_limit_windows");
}

async function proven(admin: Pool): Promise<Array<{ address: string; account_id: string; kind: string }>> {
  return (await admin.query("SELECT address, account_id::text AS account_id, kind FROM social_account_wallets ORDER BY address")).rows;
}

async function meWallets(me: Fixture["me"], did: string) {
  const body = await json<SocialMeResponse>(
    await me.GET(new Request(`${ORIGIN}/api/social/me`, { headers: { authorization: `Bearer ${token(did)}` } }), testClient()),
    200,
    "me-response",
  );
  return body.account?.wallets ?? [];
}

type UnlinkProof = Pick<SocialWalletUnlinkRequest, "challenge_id" | "message" | "signature">;

function challengeRequest(body: unknown, headers: Record<string, string>): Request {
  return new Request(`${ORIGIN}/api/social/me/wallets/challenge`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });
}

/** The removed wallet's signature over an unlink challenge, as the caller (`headers`) asks for it. */
async function unlinkProof(routes: Fixture["routes"], headers: Record<string, string>, keypair: Signer, address = keypair.toSuiAddress()): Promise<UnlinkProof> {
  const issued = await json<SocialWalletChallenge>(
    await routes.challenge.POST(challengeRequest({ address, purpose: "unlink" }, headers), testClient()),
    201,
    "wallet-challenge-response",
  );
  return { challenge_id: issued.challenge_id, message: issued.message, signature: await signed(keypair, issued) };
}

function unlinkRequest(body: SocialWalletUnlinkRequest | Record<string, unknown>, headers: Record<string, string>): Request {
  return new Request(`${ORIGIN}/api/social/me/wallets`, {
    method: "DELETE",
    headers: { "content-type": "application/json", origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });
}

test("unlinking Slush with a backup keeps the account and permits a signed link elsewhere", { skip }, () =>
  withDatabase(async ({ admin, routes, me }) => {
    const slush = signer(41);
    const address = slush.toSuiAddress();
    const backup = wallet("aa");
    await admin.query(
      `INSERT INTO social_account_wallets (address, account_id, kind, verified_at)
       VALUES ($1, $3, 'slush', now()), ($2, $3, 'external', now())`,
      [address, backup, KAI.id],
    );
    const headers = { authorization: `Bearer ${token(KAI.did)}` };
    const original = { account_id: KAI.id, address, confirm_account_deletion: false, ...await unlinkProof(routes, headers, slush) };
    const unlink = (body: SocialWalletUnlinkRequest) => routes.unlink.DELETE(unlinkRequest(body, headers), testClient());
    await refusal(await unlink({ ...original, account_id: NOVA.id }), 409, "wallet_unlink_changed");
    // An address the account does not list gets no unlink challenge to sign.
    await refusal(await routes.challenge.POST(challengeRequest({ address: wallet("ab"), purpose: "unlink" }, headers), testClient()), 409, "wallet_unlink_changed");
    assert.equal((await meWallets(me, KAI.did)).length, 2);

    assert.deepEqual(await json(await unlink(original), 200, "wallet-unlink-response"), { account_deleted: false, signed_out: false });
    assert.deepEqual((await meWallets(me, KAI.did)).map(({ address }) => address), [backup]);
    const issued = await challenge(routes, NOVA.did, address);
    await json(await routes.link.POST(...post("/api/social/me/wallets", NOVA.did, linkBody(issued, await signed(slush, issued), { wallet: "slush" }))), 201, "wallet-link-response");
    assert.deepEqual((await meWallets(me, NOVA.did)).map(({ address, kind }) => [address, kind]), [[address, "slush"]]);
  }));

test("the last Slush wallet requires confirmation, retains a deleted account, and revokes its sessions", { skip }, () =>
  withDatabase(async ({ admin, web, routes, me }) => {
    const accountId = uuid(0xee);
    const slush = signer(42);
    const address = slush.toSuiAddress();
    const walletToken = createWalletSessionToken();
    const sessionId = uuid(0xef);
    const headers = { cookie: `${SOCIAL_WALLET_SESSION_COOKIE}=${walletToken}` };
    await admin.query(
      "INSERT INTO social_accounts (account_id, sui_address, callsign) VALUES ($1, $2, 'retiring')",
      [accountId, address],
    );
    await admin.query(
      "INSERT INTO social_account_wallets (address, account_id, kind, verified_at) VALUES ($1, $2, 'slush', now())",
      [address, accountId],
    );
    await admin.query(
      `INSERT INTO social_wallet_sessions (session_id, token_hash, wallet_address, challenge_id, created_at, expires_at, last_used_at)
       VALUES ($1, $2, $3, $4, now(), now() + interval '1 day', now())`,
      [sessionId, walletSessionTokenHash(walletToken), address, uuid(0xfe)],
    );
    // Each attempt signs anew: a refused unlink has already consumed its proof.
    const unlink = async (confirm: boolean) => routes.unlink.DELETE(
      unlinkRequest({ account_id: accountId, address, confirm_account_deletion: confirm, ...await unlinkProof(routes, headers, slush) }, headers),
      testClient(),
    );
    // Me tells the wallet session there is no X or Google sign-in, so Settings warns before the account closes.
    const read = await json<SocialMeResponse>(await me.GET(new Request(`${ORIGIN}/api/social/me`, { headers: { ...headers, origin: ORIGIN, [SOCIAL_ME_SIGN_IN_FIELD_HEADER]: "1" } }), testClient()), 200, "me-response");
    assert.equal(read.account?.x_or_google_sign_in, false);
    await refusal(await unlink(false), 409, "wallet_unlink_changed");
    assert.equal((await liveWalletSession(web, walletToken, new Date(), SIGNER_KEPT))?.sessionId, sessionId);
    const closed = await unlink(true);
    // The ended session's cookie and hint are cleared in the same answer.
    assert.equal(closed.headers.getSetCookie().filter((cookie) => /Max-Age=0/i.test(cookie)).length, 2);
    assert.deepEqual(await json(closed, 200, "wallet-unlink-response"), { account_deleted: true, signed_out: true });

    const retired = await admin.query("SELECT deleted_at, sui_address, privacy FROM social_accounts WHERE account_id = $1", [accountId]);
    assert.equal(retired.rowCount, 1);
    assert.ok(retired.rows[0].deleted_at instanceof Date);
    assert.equal(retired.rows[0].sui_address, null);
    assert.equal(retired.rows[0].privacy, "private");
    assert.equal((await admin.query("SELECT 1 FROM social_account_callsigns WHERE account_id = $1", [accountId])).rowCount, 0);

    await resetLimits(admin);
    const issued = await challenge(routes, NOVA.did, address);
    await json(await routes.link.POST(...post("/api/social/me/wallets", NOVA.did, linkBody(issued, await signed(slush, issued), { wallet: "slush" }))), 201, "wallet-link-response");
    assert.equal(await liveWalletSession(web, walletToken, new Date(), SIGNER_KEPT), null);
    const accounts = new PostgresSocialAccounts(() => web);
    await assert.rejects(accounts.resolveWallet(address, sessionId), { code: "unauthorized" });
    const destination = await accounts.resolveWallet(address);
    assert.equal(destination?.account_id, NOVA.id);
    const response = await me.GET(new Request(`${ORIGIN}/api/social/me`, { headers: { ...headers, "sec-fetch-site": "same-origin" } }), testClient());
    await refusal(response, 401, "unauthorized");
    assert.match(response.headers.get("set-cookie") ?? "", /Max-Age=0/);
  }));

test("a Season Zero member releases their only Slush wallet and keeps their account through its Privy sign-in", { skip }, () =>
  withDatabase(async ({ admin, web, routes }) => {
    const slush = MEMBER.slush;
    const address = slush.toSuiAddress();
    await admin.query(
      `INSERT INTO mission_control_account_identities (profile_id, provider, provider_subject, verified_at)
       VALUES ($1, 'privy', $2, now())`,
      [MEMBER.profileId, MEMBER.did],
    );
    await admin.query(
      `INSERT INTO mission_control_account_wallets (wallet_id, profile_id, wallet_kind, sui_address, provider_wallet_reference, is_primary, verified_at)
       VALUES ($1, $2, 'slush', $3, 'ref-member', true, now())`,
      [uuid(0xf1), MEMBER.profileId, address],
    );
    const accounts = new PostgresSocialAccounts(() => web);
    const account = await accounts.resolve(MEMBER.did);
    assert.ok(account);
    const bearer = { authorization: `Bearer ${token(MEMBER.did)}` };
    assert.deepEqual(await json(await routes.unlink.DELETE(
      unlinkRequest({ account_id: account.account_id, address, confirm_account_deletion: true, ...await unlinkProof(routes, bearer, slush) }, bearer),
      testClient(),
    ), 200, "wallet-unlink-response"), { account_deleted: false, signed_out: false });
    assert.equal((await admin.query("SELECT 1 FROM mission_control_profiles WHERE profile_id = $1 AND sui_address = $2", [MEMBER.profileId, address])).rowCount, 1);
    assert.equal((await admin.query("SELECT 1 FROM mission_control_account_wallets WHERE sui_address = $1", [address])).rowCount, 0);
    assert.equal((await accounts.resolve(MEMBER.did))?.account_id, account.account_id);
    assert.equal(await accounts.resolveWallet(address), null);
  }));

test("T-017-AC-1 (AC-015): challenge, then a personal-message signature, links the address; me lists it", { skip }, () =>
  withDatabase(async ({ admin, routes, me }) => {
    const keypair = syntheticSlushSigner;
    const address = keypair.toSuiAddress();
    // Any accepted spelling: the challenge binds the canonical address.
    const issued = await challenge(routes, KAI.did, address.toUpperCase().replace("0X", "0x"));
    assert.equal(issued.address, address);
    assert.match(issued.message, /^BLAST\.FUN wallet verification\n/);
    assert.match(issued.message, /\nAction: link_wallet\n/);
    assert.match(issued.message, new RegExp(`\\nAddress: ${address}\\n`));
    assert.match(issued.message, new RegExp(`\\nBlast account: social:${KAI.id}\\n`));
    assert.match(issued.message, /\nOrigin: https:\/\/blast\.fun\n/);
    assert.ok(issued.expires_at_ms > Date.now() + 4 * 60_000 && issued.expires_at_ms <= Date.now() + 5 * 60_000 + 1_000);

    const before = Date.now();
    const linked = await json<SocialWalletLinked>(
      await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(issued, await signed(keypair, issued)))),
      201,
      "wallet-link-response",
    );
    assert.equal(linked.wallet.address, address);
    assert.equal(linked.wallet.kind, "external");
    assert.ok(linked.wallet.linked_at_ms >= before - 1_000 && linked.wallet.linked_at_ms <= Date.now() + 1_000);
    assert.deepEqual(await meWallets(me, KAI.did), [linked.wallet]);
    assert.deepEqual(await proven(admin), [{ address, account_id: KAI.id, kind: "external" }]);

    // Linking the same address again (a new challenge) is a no-op: 200 with the same wallet.
    const again = await challenge(routes, KAI.did, address);
    const relinked = await json<SocialWalletLinked>(
      await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(again, await signed(keypair, again), { wallet: "slush" }))),
      200,
      "wallet-link-response",
    );
    assert.deepEqual(relinked, linked);

    // A Slush wallet is listed as Slush.
    const slush = signer(11);
    const slushChallenge = await challenge(routes, KAI.did, slush.toSuiAddress());
    const slushLinked = await json<SocialWalletLinked>(
      await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(slushChallenge, await signed(slush, slushChallenge), { wallet: "slush" }))),
      201,
      "wallet-link-response",
    );
    assert.equal(slushLinked.wallet.kind, "slush");
    assert.deepEqual((await meWallets(me, KAI.did)).map((w) => [w.address, w.kind]), [[address, "external"], [slush.toSuiAddress(), "slush"]]);
  }));

test("regression (Slush quantum-safe key): a wallet that replaced its key links and unlinks at its old address", { skip }, () =>
  withDatabase(async ({ routes, me }) => {
    const linkPath = "/api/social/me/wallets";
    const issued = await challenge(routes, KAI.did, REKEYED);
    const signature = await signed(QUANTUM_KEY, issued);
    const linkRequest = post(linkPath, KAI.did, linkBody({ ...issued, address: REKEYED }, signature, { wallet: "slush" }));
    // The bug behind the bug: the longer signature did not fit the route's 4 KiB body.
    assert.ok((await linkRequest[0].clone().arrayBuffer()).byteLength > 4_096);
    await json(await routes.link.POST(...linkRequest), 201, "wallet-link-response");
    assert.deepEqual((await meWallets(me, KAI.did)).map((entry) => entry.address), [REKEYED]);

    // The key it replaced neither links nor unlinks.
    const replaced = signer(91);
    const old = await challenge(routes, NOVA.did, REKEYED);
    await refusal(await routes.link.POST(...post(linkPath, NOVA.did, linkBody({ ...old, address: REKEYED }, await signed(replaced, old)))), 400, "invalid_signature");
    const oldProof = await unlinkProof(routes, { authorization: `Bearer ${token(KAI.did)}` }, replaced, REKEYED);
    await refusal(await routes.unlink.DELETE(unlinkRequest({ account_id: KAI.id, address: REKEYED, confirm_account_deletion: false, ...oldProof },
      { authorization: `Bearer ${token(KAI.did)}` }), testClient()), 400, "invalid_signature");
    assert.deepEqual((await meWallets(me, KAI.did)).map((entry) => entry.address), [REKEYED]);

    // The same key cannot sign for an address that never accepted it.
    const other = signer(93).toSuiAddress();
    const theirs = await challenge(routes, KAI.did, other);
    await refusal(await routes.link.POST(...post(linkPath, KAI.did, linkBody(theirs, await signed(QUANTUM_KEY, theirs)))), 400, "invalid_signature");

    const bearer = { authorization: `Bearer ${token(KAI.did)}` };
    const proof = await unlinkProof(routes, bearer, QUANTUM_KEY, REKEYED);
    const body = { account_id: KAI.id, address: REKEYED, confirm_account_deletion: false, ...proof };
    await json(await routes.unlink.DELETE(unlinkRequest(body, bearer), testClient()), 200, "wallet-unlink-response");
    assert.deepEqual(await meWallets(me, KAI.did), []);
  }));

test("T-017-AC-2 (AC-016): a taken address is wallet_taken; a wrong, reused or expired signature links nothing", { skip }, () =>
  withDatabase(async ({ admin, clock, routes, me }) => {
    // Taken through each source: answered once the address is proven, and like any other address until then.
    const memberWallet = signer(21).toSuiAddress();
    await admin.query(
      `INSERT INTO mission_control_account_wallets (wallet_id, profile_id, wallet_kind, sui_address, provider_wallet_reference, is_primary, verified_at)
       VALUES ($1, $2, 'slush', $3, 'ref-member', true, now())`,
      [uuid(0xd1), MEMBER.profileId, memberWallet],
    );
    const embedded = signer(22).toSuiAddress();
    await admin.query("INSERT INTO presale_embedded_wallets (privy_did, address) VALUES ($1, $2)", [NOVA.did, embedded]);
    const novaProven = signer(23).toSuiAddress();
    await admin.query(
      "INSERT INTO social_account_wallets (address, account_id, kind, verified_at) VALUES ($1, $2, 'external', now())",
      [novaProven, NOVA.id],
    );
    const signInWallet = signer(25).toSuiAddress();
    await admin.query("INSERT INTO social_accounts (account_id, sui_address, callsign) VALUES ($1, $2, 'walletonly')", [uuid(0xd2), signInWallet]);
    const before = await proven(admin);
    const answers: unknown[] = [];
    for (const [key, address] of [[24, signer(24).toSuiAddress()], [21, memberWallet], [22, embedded], [23, novaProven], [25, signInWallet]] as const) {
      await resetLimits(admin);
      const asked = await routes.challenge.POST(...post("/api/social/me/wallets/challenge", KAI.did, { address }));
      const unproven = await json<SocialWalletChallenge>(asked.clone(), 201, "wallet-challenge-response");
      const refused = await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(unproven, await signed(signer(32), unproven))));
      await refusal(refused.clone(), 400, "invalid_signature");
      answers.push([await plainAnswer(admin, asked, address), await plainAnswer(admin, refused, address)]);
      if (key === 24) continue;
      const issuedTaken = await challenge(routes, KAI.did, address);
      await refusal(
        await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(issuedTaken, await signed(signer(key), issuedTaken)))),
        409,
        "wallet_taken",
      );
    }
    // The first address is in no wallet source; the others answer exactly like it.
    for (const answer of answers.slice(1)) assert.deepEqual(answer, answers[0]);
    assert.deepEqual(await proven(admin), before);
    await resetLimits(admin);
    // Nova's own embedded wallet is hers: she may prove it (no duplicate source row is written).
    const ownEmbedded = await challenge(routes, NOVA.did, embedded);
    const ownLinked = await json<SocialWalletLinked>(
      await routes.link.POST(...post("/api/social/me/wallets", NOVA.did, linkBody(ownEmbedded, await signed(signer(22), ownEmbedded)))),
      200,
      "wallet-link-response",
    );
    assert.equal(ownLinked.wallet.kind, "embedded");

    await resetLimits(admin);
    const keypair = signer(31);
    const address = keypair.toSuiAddress();
    const rows = await proven(admin);

    // A signature by another key.
    const issued = await challenge(routes, KAI.did, address);
    await refusal(
      await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(issued, await signed(signer(32), issued)))),
      400,
      "invalid_signature",
    );
    // A tampered message (the stored hash differs), and the right signature over a different message.
    const tampered = { ...issued, message: issued.message.replace("Action: link_wallet", "Action: link_wallet ") };
    await refusal(
      await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(tampered, await signed(keypair, tampered)))),
      400,
      "invalid_signature",
    );
    // Another account cannot redeem Kai's challenge (it binds his account).
    await refusal(
      await routes.link.POST(...post("/api/social/me/wallets", NOVA.did, linkBody(issued, await signed(keypair, issued)))),
      400,
      "invalid_signature",
    );
    // Expired: the service's clock passes the five minutes.
    const late = await challenge(routes, KAI.did, address);
    clock.now += 5 * 60_000;
    await refusal(
      await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(late, await signed(keypair, late)))),
      400,
      "invalid_signature",
    );
    clock.now = Date.now();
    assert.deepEqual(await proven(admin), rows);
    assert.deepEqual(await meWallets(me, KAI.did), []);

    await resetLimits(admin);
    // A good signature links once; the same signature again is invalid (the challenge is consumed).
    const good = await challenge(routes, KAI.did, address);
    const signature = await signed(keypair, good);
    await json(await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(good, signature))), 201, "wallet-link-response");
    await refusal(await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(good, signature))), 400, "invalid_signature");

    await resetLimits(admin);
    // Taken between challenge and link: Nova proves the address first; Kai's valid signature is wallet_taken.
    const contested = signer(41);
    const kaiFirst = await challenge(routes, KAI.did, contested.toSuiAddress());
    const novaSecond = await challenge(routes, NOVA.did, contested.toSuiAddress());
    await json(
      await routes.link.POST(...post("/api/social/me/wallets", NOVA.did, linkBody(novaSecond, await signed(contested, novaSecond)))),
      201,
      "wallet-link-response",
    );
    await refusal(
      await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(kaiFirst, await signed(contested, kaiFirst)))),
      409,
      "wallet_taken",
    );
    assert.deepEqual(
      (await proven(admin)).filter((row) => row.address === contested.toSuiAddress()),
      [{ address: contested.toSuiAddress(), account_id: NOVA.id, kind: "external" }],
    );

    await resetLimits(admin);
    // Two accounts racing to link one address: exactly one wins.
    const raced = signer(51);
    const [a, b] = await Promise.all([challenge(routes, KAI.did, raced.toSuiAddress()), challenge(routes, NOVA.did, raced.toSuiAddress())]);
    const [first, second] = await Promise.all([
      routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(a, await signed(raced, a)))),
      routes.link.POST(...post("/api/social/me/wallets", NOVA.did, linkBody(b, await signed(raced, b)))),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [201, 409]);
    assert.equal((await proven(admin)).filter((row) => row.address === raced.toSuiAddress()).length, 1);
  }));

test("T-017-AC-3 (AC-126): social_wallet_link allows 10 per hour per account; the 11th is rate_limited", { skip }, () =>
  withDatabase(async ({ admin, routes }) => {
    const address = signer(61).toSuiAddress();
    for (let n = 1; n <= 10; n += 1) {
      const response = await routes.challenge.POST(...post("/api/social/me/wallets/challenge", KAI.did, { address }, `198.51.100.${n}`));
      assert.equal(response.status, 201, `request ${n}`);
    }
    const limited = await routes.link.POST(...post("/api/social/me/wallets", KAI.did, { challenge_id: uuid(1), address, message: "m", signature: "s" }));
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    await refusal(limited, 429, "rate_limited");
    assert.deepEqual(await proven(admin), []);
    // Per account: Nova is not limited.
    assert.equal((await routes.challenge.POST(...post("/api/social/me/wallets/challenge", NOVA.did, { address }))).status, 201);
  }));

test("T-017: closed bodies, sign-in and an account are required", { skip }, () =>
  withDatabase(async ({ admin, routes }) => {
    const path = "/api/social/me/wallets/challenge";
    await refusal(await routes.challenge.POST(...post(path, null, { address: wallet("1") })), 401, "unauthorized");
    await refusal(await routes.challenge.POST(...post(path, NOBODY_DID, { address: wallet("1") })), 409, "account_required");
    for (const body of [
      {}, { address: "1" }, { address: `0x${"g".repeat(64)}` }, { address: `0x${"1".repeat(65)}` }, { address: wallet("1"), kind: "slush" }, [wallet("1")],
      { address: wallet("1"), purpose: "switch" },
    ]) {
      await refusal(await routes.challenge.POST(...post(path, KAI.did, body)), 400, "invalid_request");
    }
    // Refusals count in the bucket too; start the link checks with a fresh window.
    await resetLimits(admin);
    const link = "/api/social/me/wallets";
    const base = { challenge_id: uuid(1), address: wallet("1"), message: "m", signature: "s" };
    for (const body of [
      { ...base, wallet: "phantom" },
      { ...base, challenge_id: "not-a-uuid" },
      { ...base, message: "" },
      { ...base, extra: true },
      { challenge_id: base.challenge_id, address: base.address, signature: "s" },
      // The wallet app's name: 1 to 40 characters once trimmed, no control or format characters.
      { ...base, wallet_app: "" },
      { ...base, wallet_app: "   " },
      { ...base, wallet_app: "w".repeat(41) },
      { ...base, wallet_app: "Test\u0007Wallet" },
      { ...base, wallet_app: "Test\u202eWallet" },
      { ...base, wallet_app: 7 },
    ]) {
      // More refusals than one account's hourly budget: each starts with a fresh window.
      await resetLimits(admin);
      await refusal(await routes.link.POST(...post(link, KAI.did, body)), 400, "invalid_request");
    }
    // A well-formed link whose challenge does not exist is an invalid signature.
    await refusal(await routes.link.POST(...post(link, KAI.did, base)), 400, "invalid_signature");
    assert.deepEqual(await proven(admin), []);
  }));

async function walletApps(admin: Pool): Promise<Array<{ address: string; wallet_app: string | null }>> {
  return (await admin.query("SELECT address, wallet_app FROM social_account_wallets ORDER BY address")).rows;
}

test("a link remembers the wallet app that signed it; a re-link names it again; me returns it only to clients that ask", { skip }, () =>
  withDatabase(async ({ admin, routes, me }) => {
    const keypair = signer(71);
    const address = keypair.toSuiAddress();
    const link = async (extra: Record<string, unknown>, status: number) => {
      const issued = await challenge(routes, KAI.did, address);
      return json<SocialWalletLinked>(
        await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(issued, await signed(keypair, issued), extra))),
        status,
        "wallet-link-response",
      );
    };
    const meRead = async (tolerant: boolean) => (await json<SocialMeResponse>(await me.GET(new Request(`${ORIGIN}/api/social/me`, {
      headers: { authorization: `Bearer ${token(KAI.did)}`, ...(tolerant ? { [SOCIAL_ME_SIGN_IN_FIELD_HEADER]: "1" } : {}) },
    }), testClient()), 200, "me-response")).account?.wallets ?? [];

    // Trimmed on the way in. The link answer keeps its strict shape.
    const linked = await link({ wallet_app: "  Test Wallet " }, 201);
    assert.deepEqual(Object.keys(linked.wallet).sort(), ["address", "kind", "linked_at_ms"]);
    assert.deepEqual(await walletApps(admin), [{ address, wallet_app: "Test Wallet" }]);
    assert.deepEqual(await meRead(true), [{ ...linked.wallet, app: "Test Wallet" }]);
    // A strict older tab never asks, so it reads exactly today's shape.
    assert.deepEqual(await meRead(false), [linked.wallet]);

    // A re-link names the app again; one that names none keeps it.
    await link({ wallet_app: "Other Wallet" }, 200);
    assert.deepEqual(await walletApps(admin), [{ address, wallet_app: "Other Wallet" }]);
    await resetLimits(admin);
    await link({}, 200);
    assert.deepEqual(await walletApps(admin), [{ address, wallet_app: "Other Wallet" }]);
    assert.equal((await meRead(true))[0]?.app, "Other Wallet");

    // A link that names no app lists none.
    const other = signer(72);
    const issued = await challenge(routes, KAI.did, other.toSuiAddress());
    await json(await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(issued, await signed(other, issued)))), 201, "wallet-link-response");
    const listed = await meRead(true);
    assert.equal(listed.length, 2);
    assert.ok(!("app" in listed.find((entry) => entry.address === other.toSuiAddress())!));
  }));

test("a re-link of a wallet the account holds through Mission Control records its app and keeps its listed kind", { skip }, () =>
  withDatabase(async ({ admin, web, routes, me }) => {
    const keypair = signer(73);
    const address = keypair.toSuiAddress();
    await admin.query(
      `INSERT INTO mission_control_account_identities (profile_id, provider, provider_subject, verified_at)
       VALUES ($1, 'privy', $2, now())`,
      [MEMBER.profileId, MEMBER.did],
    );
    await admin.query(
      `INSERT INTO mission_control_account_wallets (wallet_id, profile_id, wallet_kind, sui_address, provider_wallet_reference, is_primary, verified_at)
       VALUES ($1, $2, 'slush', $3, 'ref-member-app', false, now())`,
      [uuid(0xf3), MEMBER.profileId, address],
    );
    assert.ok(await new PostgresSocialAccounts(() => web).resolve(MEMBER.did));
    const meRead = async () => (await json<SocialMeResponse>(await me.GET(new Request(`${ORIGIN}/api/social/me`, {
      headers: { authorization: `Bearer ${token(MEMBER.did)}`, [SOCIAL_ME_SIGN_IN_FIELD_HEADER]: "1" },
    }), testClient()), 200, "me-response")).account?.wallets ?? [];
    const before = (await meRead()).find((wallet) => wallet.address === address);
    assert.equal(before?.kind, "slush");

    const issued = await challenge(routes, MEMBER.did, address);
    await json(
      await routes.link.POST(...post("/api/social/me/wallets", MEMBER.did, linkBody(issued, await signed(keypair, issued), { wallet_app: "Test Wallet" }))),
      200,
      "wallet-link-response",
    );
    assert.deepEqual(await walletApps(admin), [{ address, wallet_app: "Test Wallet" }]);
    assert.deepEqual((await meRead()).find((wallet) => wallet.address === address), { ...before, app: "Test Wallet" });
  }));

test("unlinking takes the removed wallet's signature over an unlink challenge, once", { skip }, () =>
  withDatabase(async ({ admin, routes, me }) => {
    const outside = signer(73);
    const address = outside.toSuiAddress();
    const backup = wallet("5f2");
    const theirs = wallet("5f3");
    await admin.query(
      `INSERT INTO social_account_wallets (address, account_id, kind, verified_at)
       VALUES ($1, $3, 'external', now()), ($2, $3, 'slush', now()), ($4, $5, 'external', now())`,
      [address, backup, KAI.id, theirs, NOVA.id],
    );
    const bearer = { authorization: `Bearer ${token(KAI.did)}` };
    const listed = async () => (await meWallets(me, KAI.did)).map((entry) => entry.address).sort();
    const unlink = (body: Record<string, unknown>) => routes.unlink.DELETE(unlinkRequest(body, bearer), testClient());
    const base = { account_id: KAI.id, address, confirm_account_deletion: false };

    // No unlink challenge for an address the account does not list, or another account's.
    for (const other of [wallet("5f4"), theirs]) {
      await refusal(await routes.challenge.POST(challengeRequest({ address: other, purpose: "unlink" }, bearer), testClient()), 409, "wallet_unlink_changed");
    }
    // The challenge names what signing does.
    const issued = await json<SocialWalletChallenge>(
      await routes.challenge.POST(challengeRequest({ address, purpose: "unlink" }, bearer), testClient()),
      201,
      "wallet-challenge-response",
    );
    assert.match(issued.message, /\nAction: unlink_wallet\n/);
    assert.match(issued.message, /\nPurpose: Unlink this wallet from my BLAST\.FUN account\n/);
    assert.match(issued.message, new RegExp(`\\nBlast account: social:${KAI.id}\\n`));

    // No proof at all.
    await refusal(await unlink(base), 400, "invalid_request");
    // Another key's signature.
    await refusal(await unlink({ ...base, challenge_id: issued.challenge_id, message: issued.message, signature: await signed(signer(74), issued) }), 400, "invalid_signature");
    // An unlink challenge does not link.
    await refusal(await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(issued, await signed(outside, issued)))), 400, "invalid_signature");
    // A link challenge does not unlink.
    const linkChallenge = await challenge(routes, KAI.did, address);
    await refusal(await unlink({ ...base, ...linkBody(linkChallenge, await signed(outside, linkChallenge)) }), 400, "invalid_signature");
    assert.deepEqual(await listed(), [address, backup].sort());

    await resetLimits(admin);
    // The wallet's own signature unlinks it, once.
    const proof = await unlinkProof(routes, bearer, outside);
    assert.deepEqual(await json(await unlink({ ...base, ...proof }), 200, "wallet-unlink-response"), { account_deleted: false, signed_out: false });
    assert.deepEqual(await listed(), [backup]);
    // Linked again, the spent proof still cannot unlink it.
    const relink = await challenge(routes, KAI.did, address);
    await json(await routes.link.POST(...post("/api/social/me/wallets", KAI.did, linkBody(relink, await signed(outside, relink)))), 201, "wallet-link-response");
    await refusal(await unlink({ ...base, ...proof }), 400, "invalid_signature");
    assert.deepEqual(await listed(), [address, backup].sort());
  }));

function switchRequest(address: string, headers: Record<string, string>): readonly [Request, ReturnType<typeof testClient>] {
  return [new Request(`${ORIGIN}/api/social/me/wallets/session`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "sec-fetch-site": "same-origin", ...headers },
    body: JSON.stringify({ address }),
  }), testClient()] as const;
}

function sessionToken(response: Response): string {
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith(`${SOCIAL_WALLET_SESSION_COOKIE}=`));
  assert.ok(cookie, "the wallet session cookie is set");
  return cookie.slice(SOCIAL_WALLET_SESSION_COOKIE.length + 1).split(";", 1)[0]!;
}

test("a Privy caller opens a linked wallet with no signature; the session resolves to the same account and ends on unlink", { skip }, () =>
  withDatabase(async ({ admin, web, routes, me }) => {
    const slushSigner = signer(44);
    const slush = slushSigner.toSuiAddress();
    const backup = wallet("5a2");
    await admin.query(
      `INSERT INTO social_account_wallets (address, account_id, kind, verified_at)
       VALUES ($1, $3, 'slush', now()), ($2, $3, 'external', now())`,
      [slush, backup, KAI.id],
    );
    const bearer = { authorization: `Bearer ${token(KAI.did)}` };
    const response = await routes.session.POST(...switchRequest(slush, bearer));
    const walletToken = sessionToken(response);
    assert.ok((await json<{ expires_at_ms: number }>(response, 201, "wallet-switch-response")).expires_at_ms > Date.now());
    assert.equal(response.headers.getSetCookie().length, 2);
    const live = await liveWalletSession(web, walletToken, new Date(), SIGNER_KEPT);
    assert.equal(live?.address, slush);
    const { rows: [opened] } = await admin.query("SELECT signer_address, signer_check_at FROM social_wallet_sessions WHERE session_id = $1", [live!.sessionId]);
    assert.deepEqual(opened, { signer_address: null, signer_check_at: null }, "no wallet key opened it, so none is checked");
    const accounts = new PostgresSocialAccounts(() => web);
    assert.equal((await accounts.resolveWallet(slush, live!.sessionId))?.account_id, KAI.id);
    // The wallet session sees the account's X sign-in, so Settings never offers to close it.
    const walletMe = await json<SocialMeResponse>(await me.GET(new Request(`${ORIGIN}/api/social/me`, {
      headers: { cookie: `${SOCIAL_WALLET_SESSION_COOKIE}=${walletToken}`, origin: ORIGIN, [SOCIAL_ME_SIGN_IN_FIELD_HEADER]: "1" },
    }), testClient()), 200, "me-response");
    assert.equal(walletMe.account?.x_or_google_sign_in, true);

    // Unlinking the wallet ends the session it opened.
    const unlinked = await routes.unlink.DELETE(
      unlinkRequest({ account_id: KAI.id, address: slush, confirm_account_deletion: false, ...await unlinkProof(routes, bearer, slushSigner) }, bearer),
      testClient(),
    );
    assert.deepEqual(unlinked.headers.getSetCookie(), [], "an X caller's wallet cookies are not touched");
    await json(unlinked, 200, "wallet-unlink-response");
    assert.equal(await liveWalletSession(web, walletToken, new Date(), SIGNER_KEPT), null);
    await refusal(await routes.session.POST(...switchRequest(slush, bearer)), 409, "wallet_unlink_changed");
  }));

test("an outside wallet unlinks like Slush and ends its sessions; the Blast wallet does not unlink", { skip }, () =>
  withDatabase(async ({ admin, web, routes, me }) => {
    const outsideSigner = signer(45);
    const outside = outsideSigner.toSuiAddress();
    const backup = wallet("5c2");
    const embedded = wallet("5c3");
    await admin.query(
      `INSERT INTO social_account_wallets (address, account_id, kind, verified_at)
       VALUES ($1, $3, 'external', now()), ($2, $3, 'slush', now())`,
      [outside, backup, KAI.id],
    );
    await admin.query("INSERT INTO presale_embedded_wallets (privy_did, address) VALUES ($1, $2)", [KAI.did, embedded]);
    const bearer = { authorization: `Bearer ${token(KAI.did)}` };
    const walletToken = sessionToken(await routes.session.POST(...switchRequest(outside, bearer)));
    // The Blast wallet gets no unlink challenge to sign.
    await refusal(await routes.challenge.POST(challengeRequest({ address: embedded, purpose: "unlink" }, bearer), testClient()), 409, "wallet_unlink_changed");

    const unlink = routes.unlink.DELETE(
      unlinkRequest({ account_id: KAI.id, address: outside, confirm_account_deletion: false, ...await unlinkProof(routes, bearer, outsideSigner) }, bearer),
      testClient(),
    );
    assert.deepEqual(await json(await unlink, 200, "wallet-unlink-response"), { account_deleted: false, signed_out: false });
    assert.equal(await liveWalletSession(web, walletToken, new Date(), SIGNER_KEPT), null);
    assert.deepEqual((await meWallets(me, KAI.did)).map(({ address }) => address).sort(), [backup, embedded].sort());
  }));

test("an X account unlinking its only listed wallet keeps the account and its X sign-in", { skip }, () =>
  withDatabase(async ({ admin, routes, me }) => {
    const slushSigner = signer(46);
    const slush = slushSigner.toSuiAddress();
    await admin.query(
      "INSERT INTO social_account_wallets (address, account_id, kind, verified_at) VALUES ($1, $2, 'slush', now())",
      [slush, KAI.id],
    );
    await admin.query("UPDATE social_accounts SET sui_address = $2 WHERE account_id = $1", [KAI.id, slush]);
    const bearer = { authorization: `Bearer ${token(KAI.did)}` };
    assert.deepEqual((await meWallets(me, KAI.did)).map(({ address }) => address), [slush]);
    const read = await json<SocialMeResponse>(await me.GET(new Request(`${ORIGIN}/api/social/me`, { headers: { ...bearer, [SOCIAL_ME_SIGN_IN_FIELD_HEADER]: "1" } }), testClient()), 200, "me-response");
    assert.equal(read.account?.x_or_google_sign_in, true);
    // A browser that cannot see the X sign-in may still confirm deletion; nothing closes.
    const body = { account_id: KAI.id, address: slush, confirm_account_deletion: true, ...await unlinkProof(routes, bearer, slushSigner) };
    assert.deepEqual(await json(await routes.unlink.DELETE(unlinkRequest(body, bearer), testClient()), 200, "wallet-unlink-response"),
      { account_deleted: false, signed_out: false });
    const { rows: [account] } = await admin.query("SELECT deleted_at, sui_address FROM social_accounts WHERE account_id = $1", [KAI.id]);
    assert.deepEqual(account, { deleted_at: null, sui_address: null });
    assert.deepEqual(await meWallets(me, KAI.did), []);
  }));

test("opening a wallet refuses unlisted, embedded and other accounts' wallets, wallet-session callers and other sites", { skip }, () =>
  withDatabase(async ({ admin, routes }) => {
    const mine = wallet("5b1");
    const theirs = wallet("5b2");
    const embedded = wallet("5b3");
    await admin.query(
      `INSERT INTO social_account_wallets (address, account_id, kind, verified_at)
       VALUES ($1, $3, 'external', now()), ($2, $4, 'slush', now())`,
      [mine, theirs, KAI.id, NOVA.id],
    );
    await admin.query("INSERT INTO presale_embedded_wallets (privy_did, address) VALUES ($1, $2)", [KAI.did, embedded]);
    const bearer = { authorization: `Bearer ${token(KAI.did)}` };
    await refusal(await routes.session.POST(...switchRequest(wallet("5b4"), bearer)), 409, "wallet_unlink_changed");
    await refusal(await routes.session.POST(...switchRequest(theirs, bearer)), 409, "wallet_unlink_changed");
    await refusal(await routes.session.POST(...switchRequest(embedded, bearer)), 409, "wallet_unlink_changed");
    await refusal(await routes.session.POST(...switchRequest(mine, { ...bearer, "sec-fetch-site": "cross-site" })), 403, "origin_invalid");
    const [noOrigin, client] = switchRequest(mine, bearer);
    const headers = new Headers(noOrigin.headers);
    headers.delete("origin");
    await refusal(await routes.session.POST(new Request(noOrigin.url, { method: "POST", headers, body: JSON.stringify({ address: mine }) }), client), 403, "origin_invalid");

    // A wallet session (opened from Privy) cannot open another wallet.
    const walletToken = sessionToken(await routes.session.POST(...switchRequest(mine, bearer)));
    const other = wallet("5b5");
    await admin.query("INSERT INTO social_account_wallets (address, account_id, kind, verified_at) VALUES ($1, $2, 'external', now())", [other, KAI.id]);
    await refusal(await routes.session.POST(...switchRequest(other, { cookie: `${SOCIAL_WALLET_SESSION_COOKIE}=${walletToken}` })), 400, "invalid_request");
    assert.equal((await admin.query("SELECT 1 FROM social_wallet_sessions WHERE wallet_address = $1", [other])).rowCount, 0);
  }));

test("a wallet session whose wallet left the account while it waited on the lock cannot change the account's wallets", { skip }, () =>
  withDatabase(async ({ admin, routes, me }) => {
    const raced = wallet("5e1");
    const backupSigner = signer(47);
    const backup = backupSigner.toSuiAddress();
    await admin.query(
      `INSERT INTO social_account_wallets (address, account_id, kind, verified_at)
       VALUES ($1, $3, 'external', now()), ($2, $3, 'slush', now())`,
      [raced, backup, KAI.id],
    );
    const walletToken = sessionToken(await routes.session.POST(...switchRequest(raced, { authorization: `Bearer ${token(KAI.did)}` })));
    const walletCookie = { cookie: `${SOCIAL_WALLET_SESSION_COOKIE}=${walletToken}` };
    const proof = await unlinkProof(routes, walletCookie, backupSigner);
    // The account resolves for the session; the unlink then waits on the account lock this connection holds.
    const holder = await admin.connect();
    let pending: Promise<Response> | undefined;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM social_accounts WHERE account_id = $1 FOR UPDATE", [KAI.id]);
      pending = routes.unlink.DELETE(
        unlinkRequest({ account_id: KAI.id, address: backup, confirm_account_deletion: false, ...proof }, walletCookie),
        testClient(),
      );
      for (let waited = 0; ; waited += 1) {
        const { rows: [blocked] } = await admin.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
        );
        if (blocked!.n > 0) break;
        assert.ok(waited < 200, "the unlink waits on the account lock");
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      // A wallet sign-in that raced an unlink of this address: the wallet left the account, its session lives on.
      await holder.query("DELETE FROM social_account_wallets WHERE account_id = $1 AND address = $2", [KAI.id, raced]);
      await holder.query("COMMIT");
      const response = await pending;
      await refusal(response, 401, "unauthorized");
    } finally {
      // A failure before COMMIT must not leave the lock held, or the waiting unlink (and the test) would hang.
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
      await pending?.catch(() => undefined);
    }
    assert.deepEqual((await meWallets(me, KAI.did)).map(({ address }) => address), [backup]);
  }));

/** The signing wallet's signature over a `signer: "session"` unlink challenge for `address`. */
async function sessionUnlinkProof(
  routes: Fixture["routes"],
  headers: Record<string, string>,
  address: string,
  keypair: Ed25519Keypair,
): Promise<{ issued: SocialWalletChallenge; proof: UnlinkProof }> {
  const issued = await json<SocialWalletChallenge>(
    await routes.challenge.POST(challengeRequest({ address, purpose: "unlink", signer: "session" }, headers), testClient()),
    201,
    "wallet-challenge-response",
  );
  return { issued, proof: { challenge_id: issued.challenge_id, message: issued.message, signature: await signed(keypair, issued) } };
}

test("only the main wallet signs an unlink: the Blast wallet for the X sign-in, bound to the removed wallet, once", { skip }, () =>
  withDatabase(async ({ admin, routes, me }) => {
    const sessionSigner = signer(81);
    const session = sessionSigner.toSuiAddress();
    const lostSigner = signer(82);
    const lost = lostSigner.toSuiAddress();
    const kept = wallet("6a3");
    const embeddedSigner = signer(83);
    const embedded = embeddedSigner.toSuiAddress();
    await admin.query(
      `INSERT INTO social_account_wallets (address, account_id, kind, verified_at)
       VALUES ($1, $4, 'slush', now()), ($2, $4, 'external', now()), ($3, $4, 'external', now())`,
      [session, lost, kept, KAI.id],
    );
    await admin.query("INSERT INTO presale_embedded_wallets (privy_did, address) VALUES ($1, $2)", [KAI.did, embedded]);
    const bearer = { authorization: `Bearer ${token(KAI.did)}` };
    const walletToken = sessionToken(await routes.session.POST(...switchRequest(session, bearer)));
    const walletCookie = { cookie: `${SOCIAL_WALLET_SESSION_COOKIE}=${walletToken}` };
    const listed = async () => (await meWallets(me, KAI.did)).map((entry) => entry.address).sort();
    const unlink = (body: Record<string, unknown>, headers: Record<string, string>) =>
      routes.unlink.DELETE(unlinkRequest(body, headers), testClient());
    const base = { account_id: KAI.id, address: lost, confirm_account_deletion: false, signer: "session" };

    // `me` names the main wallet, and the signing wallet only for a session on it: the X sign-in's Blast wallet.
    const meRead = async (headers: Record<string, string>) => (await json<SocialMeResponse>(await me.GET(new Request(`${ORIGIN}/api/social/me`, {
      headers: { ...headers, origin: ORIGIN, [SOCIAL_ME_SIGN_IN_FIELD_HEADER]: "1" },
    }), testClient()), 200, "me-response")).account;
    const bySession = await meRead(walletCookie);
    assert.deepEqual([bySession?.main_wallet, bySession?.signing_wallet], [embedded, null]);
    const byX = await meRead(bearer);
    assert.deepEqual([byX?.main_wallet, byX?.signing_wallet], [embedded, embedded]);
    // Older tabs never see them.
    const strict = await json<SocialMeResponse>(await me.GET(new Request(`${ORIGIN}/api/social/me`, { headers: bearer }), testClient()), 200, "me-response");
    assert.equal(strict.account && ("signing_wallet" in strict.account || "main_wallet" in strict.account), false);

    // A session on another linked wallet cannot sign for the account.
    await refusal(await routes.challenge.POST(challengeRequest({ address: lost, purpose: "unlink", signer: "session" }, walletCookie), testClient()), 400, "invalid_request");
    await refusal(await unlink({ ...base, challenge_id: uuid(0x6a4), message: "m", signature: "s" }, walletCookie), 400, "invalid_request");

    // The challenge asks the Blast wallet to sign and names the wallet it removes.
    const { issued } = await sessionUnlinkProof(routes, bearer, lost, embeddedSigner);
    assert.equal(issued.address, embedded);
    assert.match(issued.message, new RegExp(`\nAddress: ${embedded}\n`));
    assert.match(issued.message, new RegExp(`\nPurpose: Unlink wallet ${lost} from my BLAST\.FUN account\n`));
    // The removed wallet's key does not sign for the session.
    await refusal(await unlink({ ...base, challenge_id: issued.challenge_id, message: issued.message, signature: await signed(lostSigner, issued) }, bearer), 400, "invalid_signature");
    await resetLimits(admin);
    // A proof bound to one wallet cannot remove another.
    const forLost = await sessionUnlinkProof(routes, bearer, lost, embeddedSigner);
    await refusal(await unlink({ ...base, address: kept, ...forLost.proof }, bearer), 400, "invalid_signature");
    // Nor does it unlink as the removed wallet's own proof (no signer).
    const fresh = await sessionUnlinkProof(routes, bearer, lost, embeddedSigner);
    await refusal(await unlink({ account_id: KAI.id, address: lost, confirm_account_deletion: false, ...fresh.proof }, bearer), 400, "invalid_signature");
    assert.deepEqual(await listed(), [session, lost, kept, embedded].sort());

    await resetLimits(admin);
    // The Blast wallet signs: the lost wallet leaves, once.
    const good = await sessionUnlinkProof(routes, bearer, lost, embeddedSigner);
    assert.deepEqual(await json(await unlink({ ...base, ...good.proof }, bearer), 200, "wallet-unlink-response"), { account_deleted: false, signed_out: false });
    assert.deepEqual(await listed(), [session, kept, embedded].sort());
    await refusal(await unlink({ ...base, ...good.proof }, bearer), 400, "invalid_signature");

    // A link takes no signer.
    await refusal(await routes.challenge.POST(challengeRequest({ address: wallet("6a9"), signer: "session" }, bearer), testClient()), 400, "invalid_request");
  }));

test("an account without a Blast wallet signs an unlink with the wallet it signs in with, and no other", { skip }, () =>
  withDatabase(async ({ admin, routes, me }) => {
    const mainSigner = signer(84);
    const main = mainSigner.toSuiAddress();
    const otherSigner = signer(85);
    const other = otherSigner.toSuiAddress();
    const lost = wallet("6c1");
    await admin.query(
      `INSERT INTO social_account_wallets (address, account_id, kind, verified_at)
       VALUES ($1, $4, 'slush', now()), ($2, $4, 'external', now()), ($3, $4, 'external', now())`,
      [main, other, lost, KAI.id],
    );
    await admin.query("UPDATE social_accounts SET sui_address = $2 WHERE account_id = $1", [KAI.id, main]);
    const bearer = { authorization: `Bearer ${token(KAI.did)}` };
    const cookieFor = async (address: string) =>
      ({ cookie: `${SOCIAL_WALLET_SESSION_COOKIE}=${sessionToken(await routes.session.POST(...switchRequest(address, bearer)))}` });
    const onMain = await cookieFor(main);
    const onOther = await cookieFor(other);
    const meRead = async (headers: Record<string, string>) => (await json<SocialMeResponse>(await me.GET(new Request(`${ORIGIN}/api/social/me`, {
      headers: { ...headers, origin: ORIGIN, [SOCIAL_ME_SIGN_IN_FIELD_HEADER]: "1" },
    }), testClient()), 200, "me-response")).account;
    assert.deepEqual([(await meRead(onMain))?.signing_wallet, (await meRead(onOther))?.signing_wallet, (await meRead(bearer))?.signing_wallet], [main, null, null]);
    assert.equal((await meRead(onOther))?.main_wallet, main);

    await refusal(await routes.challenge.POST(challengeRequest({ address: lost, purpose: "unlink", signer: "session" }, onOther), testClient()), 400, "invalid_request");
    // A proof from a wallet that stopped being main before the unlink ran unlinks nothing (the lock rechecks a race).
    const stale = await sessionUnlinkProof(routes, onMain, lost, mainSigner);
    await admin.query("UPDATE social_accounts SET sui_address = $2 WHERE account_id = $1", [KAI.id, other]);
    await refusal(await routes.unlink.DELETE(unlinkRequest({
      account_id: KAI.id, address: lost, confirm_account_deletion: false, signer: "session", ...stale.proof,
    }, onMain), testClient()), 400, "invalid_request");
    await admin.query("UPDATE social_accounts SET sui_address = $2 WHERE account_id = $1", [KAI.id, main]);
    const { issued, proof } = await sessionUnlinkProof(routes, onMain, lost, mainSigner);
    assert.equal(issued.address, main);
    const body = { account_id: KAI.id, address: lost, confirm_account_deletion: false, signer: "session", ...proof };
    assert.deepEqual(await json(await routes.unlink.DELETE(unlinkRequest(body, onMain), testClient()), 200, "wallet-unlink-response"), { account_deleted: false, signed_out: false });
    assert.deepEqual((await meWallets(me, KAI.did)).map((entry) => entry.address).sort(), [main, other].sort());
  }));

test("an X sign-in without one Blast wallet has no signing wallet to unlink with", { skip }, () =>
  withDatabase(async ({ admin, routes }) => {
    const slush = wallet("6b1");
    await admin.query("INSERT INTO social_account_wallets (address, account_id, kind, verified_at) VALUES ($1, $2, 'slush', now())", [slush, KAI.id]);
    const bearer = { authorization: `Bearer ${token(KAI.did)}` };
    await refusal(await routes.challenge.POST(challengeRequest({ address: slush, purpose: "unlink", signer: "session" }, bearer), testClient()), 400, "invalid_request");
    await refusal(await routes.unlink.DELETE(unlinkRequest({
      account_id: KAI.id, address: slush, confirm_account_deletion: false, signer: "session",
      challenge_id: uuid(0x6b2), message: "m", signature: "s",
    }, bearer), testClient()), 400, "invalid_request");
    assert.equal((await proven(admin)).length, 1);
  }));

test("0181 goes down and up again: the app names drop, unlink challenges clear, and the wallets stay linked", { skip }, () =>
  withDatabase(async ({ admin, routes }) => {
    const slush = signer(47);
    await admin.query(
      `INSERT INTO social_account_wallets (address, account_id, kind, verified_at, wallet_app)
       VALUES ($1, $2, 'slush', now(), 'Slush'), ($3, $2, 'external', now(), NULL)`,
      [slush.toSuiAddress(), KAI.id, wallet("ac")],
    );
    await unlinkProof(routes, { authorization: `Bearer ${token(KAI.did)}` }, slush);
    const migration = (direction: "up" | "down") =>
      readFile(new URL(`0181_social_wallet_app_and_signed_unlink.${direction}.sql`, MIGRATIONS), "utf8");
    await admin.query(`BEGIN; ${await migration("down")} COMMIT;`);
    assert.equal((await admin.query("SELECT 1 FROM mission_control_wallet_challenges WHERE action = 'unlink_wallet'")).rowCount, 0);
    assert.equal((await proven(admin)).length, 2);
    await admin.query(`BEGIN; ${await migration("up")} COMMIT;`);
    await assert.rejects(admin.query("UPDATE social_account_wallets SET wallet_app = '' WHERE account_id = $1", [KAI.id]), /wallet_app_length/);
    await unlinkProof(routes, { authorization: `Bearer ${token(KAI.did)}` }, slush);
  }));
