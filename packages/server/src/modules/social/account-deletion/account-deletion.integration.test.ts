import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import type { Pool } from "pg";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { createSeasonZeroCardRecord } from "@blast/core/modules/mission-control/card-renderer/contract.ts";
import { accountDeletionSchema } from "@blast/core/modules/social/contracts/account-deletion.ts";
import { createSocialAccountCreationRoutes } from "@blast/server/modules/social/accounts/creation-routes.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { rebuildChainRead } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { hex, uuid } from "../../../../../core/test/kit.ts";
import { makeSeasonZeroCardFixtures } from "../../../../test/fixtures/modules/mission-control/card-renderer/fixtures.ts";
import { createAccountDeletionRoutes } from "./route.ts";

/** Deleting an account over the web migrations: the routes as `blast_web`, the erasure as `blast_watcher`. */

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const POOL_SETTINGS = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 4_000, max: 4, statementTimeoutMs: 10_000 };
const ada = uuid(0xada);
const friend = uuid(0xf0);
const profile = uuid(0x5e);
const WALLET = hex("ada");
/** In every personal text the test writes, so what is left of the person can be searched for in the whole database. */
const MARK = "zebrafinch";
const MEMBER_MARK = "kingfisher";

type Answer = { status: number; body: Record<string, unknown> & { error?: { code: string } } };
type World = Readonly<{
  admin: Pool;
  web: Pool;
  deletion(as: string, method: "GET" | "POST" | "DELETE"): Promise<Answer>;
  signUp(as: string, callsign: string): Promise<Answer>;
  resolve(as: string): ReturnType<PostgresSocialAccounts["resolve"]>;
  /** Ends the week and runs the worker's call. */
  erase(options?: Readonly<{ batch: number; statementTimeoutMs: number; firstDue: string }>): Promise<number>;
}>;

async function withWorld(run: (world: World) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 4 });
  const web = createRuntimePool(urlAs(database.url, "blast_web"), POOL_SETTINGS, "deletion-test");
  const watcher = createRuntimePool(urlAs(database.url, "blast_watcher"), POOL_SETTINGS, "deletion-test-worker");
  try {
    await rebuildChainRead(admin);
    for (const [id, name] of [[ada, `ada_${MARK}`], [friend, "friend"]] as const) {
      await admin.query(
        `INSERT INTO social_accounts (account_id, privy_did, callsign, display_name, onboarding_shown_at, onboarded_at)
         VALUES ($1, $2, $3, $3, now(), now())`, [id, `did:privy:${name.split("_")[0]}`, name]);
    }
    await admin.query("INSERT INTO presale_embedded_wallets (privy_did, address) VALUES ('did:privy:ada', $1)", [WALLET]);
    const accounts = new PostgresSocialAccounts(() => web);
    const kit = createSocialRouteKit({
      tradingVisible: () => true,
      expectedOrigin: ORIGIN,
      verifyAccessToken: async (token) => ({ appId: "test", expiration: 0, issuedAt: 0, issuer: "privy.io", sessionId: "s-1", userId: `did:privy:${token}` }),
      limiter: new PostgresRateLimitEnforcer({ pool: web, subjectPepper: "deletion-fixture-pepper-0123456789" }),
      accounts,
      primary: () => web,
    });
    const deletion = createAccountDeletionRoutes({ kit, database: () => autocommitReader(web, "social", { label: "test" }) });
    const creation = createSocialAccountCreationRoutes({
      kit, accounts, findBlockedTerm: async () => null,
      privyUsers: { getUser: async () => { throw new Error("no provider in tests"); } },
    });
    const call = async (handler: typeof deletion.read, as: string, method: string, body?: unknown): Promise<Answer> => {
      const response = await handler(new Request(`${ORIGIN}/api/social/me/deletion`, {
        method,
        headers: { authorization: `Bearer ${as}`, origin: ORIGIN, ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }), testClient());
      return { status: response.status, body: await response.json() as Answer["body"] };
    };
    await run({
      admin, web,
      deletion: (as, method) => call({ GET: deletion.read, POST: deletion.start, DELETE: deletion.stop }[method], as, method, method === "POST" ? { confirm: true } : undefined),
      signUp: (as, callsign) => call(creation.create.POST, as, "POST", { callsign }),
      resolve: (as) => accounts.resolve(`did:privy:${as}`),
      erase: async (options) => {
        await admin.query("UPDATE social_account_deletions SET erase_after = now() - CASE WHEN account_id = $1 THEN interval '2 minutes' ELSE interval '1 minute' END WHERE erased_at IS NULL", [options?.firstDue ?? null]);
        const client = await watcher.connect();
        try {
          if (options) await client.query(`SET statement_timeout = ${options.statementTimeoutMs}`);
          return (await client.query<{ n: number }>("SELECT social_erase_due_accounts($1) AS n", [options?.batch ?? 5])).rows[0]!.n;
        } finally {
          client.release(true);
        }
      },
    });
  } finally {
    await Promise.all([web.end(), watcher.end()]);
    await admin.end();
    await database.drop();
  }
}

const openSession = (admin: Pool, letter: string, wallet: string, signer = hex("52")) => admin.query(`
  INSERT INTO social_wallet_sessions (session_id, token_hash, wallet_address, challenge_id, created_at, expires_at, last_used_at, signer_address, signer_check_at)
  VALUES (gen_random_uuid(), repeat($1, 64), $2, gen_random_uuid(), now(), now() + interval '1 day', now(), $3, now() + interval '1 day')`, [letter, wallet, signer]);
const openSessions = async (admin: Pool) => (await admin.query<{ wallet_address: string }>("SELECT wallet_address FROM social_wallet_sessions WHERE revoked_at IS NULL")).rows.map((row) => row.wallet_address);

/** The tables that still hold `needle` in any column. */
async function holding(admin: Pool, needle: string): Promise<string[]> {
  const { rows } = await admin.query<{ name: string }>(
    "SELECT quote_ident(relname) AS name FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY relname");
  const found: string[] = [];
  for (const { name } of rows) {
    if ((await admin.query(`SELECT 1 FROM ${name} t WHERE t::text ILIKE $1 LIMIT 1`, [`%${needle}%`])).rowCount) found.push(name);
  }
  return found;
}

const code = (answer: Answer) => answer.body.error?.code;

test("a deletion hides the account at once, and stopping it puts everything back", { skip }, () => withWorld(async ({ admin, deletion, signUp, resolve, erase }) => {
  await admin.query("UPDATE social_accounts SET sui_address = $2, portfolio_public = false WHERE account_id = $1", [ada, hex("ad")]);
  await admin.query(`INSERT INTO social_telegram_links (bot_id, account_id, address, challenge_hash, telegram_id, grant_id, linked_at)
    VALUES ('1', $1, $2, $3, '77', $4, now())`, [ada, WALLET, "a".repeat(64), randomUUID()]);
  const state = () => admin.query("SELECT callsign, privacy, sharing_since, portfolio_public, sui_address, deleted_at FROM social_accounts WHERE account_id = $1", [ada]);
  const before = (await state()).rows;

  assert.deepEqual((await deletion("ada", "GET")).body, { status: "none" });
  const started = await deletion("ada", "POST");
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const scheduled = accountDeletionSchema.parse(started.body);
  assert.ok(scheduled.status === "scheduled" && Math.abs(scheduled.erase_at_ms - Date.now() - 7 * 86_400_000) < 60_000);
  assert.equal((await resolve("ada")), null);
  assert.equal((await admin.query("SELECT 1 FROM social_account_identities WHERE account_id = $1", [ada])).rowCount, 0);
  // The bot's right to sign is queued for removal at Privy.
  assert.equal((await admin.query("SELECT 1 FROM social_telegram_links")).rowCount, 0);
  assert.equal((await admin.query("SELECT 1 FROM social_telegram_revocations")).rowCount, 1);

  assert.deepEqual((await deletion("ada", "POST")).body, started.body, "a second tap changes nothing");
  assert.equal(code(await signUp("ada", "someone_new")), "account_deleting", "signing in never makes a second account");

  assert.deepEqual((await deletion("ada", "DELETE")).body, { status: "none" });
  assert.deepEqual((await state()).rows, before);
  assert.equal(await erase(), 0);
  assert.equal((await resolve("ada"))?.callsign, `ada_${MARK}`);
}));

test("money on its way stops a deletion, and an old unsent withdrawal does not", { skip }, () => withWorld(async ({ admin, deletion }) => {
  await admin.query(`INSERT INTO social_transactions (tx_id, account_id, kind, state, idempotency_key, created_at_ms)
    VALUES ($1, $2, 'withdraw', 'submitted', 'k1', extract(epoch FROM now())::bigint * 1000)`, [randomUUID(), ada]);
  assert.equal(code(await deletion("ada", "POST")), "deletion_money_moving");
  assert.deepEqual((await deletion("ada", "GET")).body, { status: "none" });
  await admin.query("DELETE FROM social_transactions");
  await admin.query(`INSERT INTO social_transactions (tx_id, account_id, kind, state, idempotency_key, created_at_ms)
    VALUES ($1, $2, 'withdraw', 'submitted', 'k1', extract(epoch FROM now() - interval '2 hours')::bigint * 1000)`, [randomUUID(), ada]);
  assert.equal((await deletion("ada", "POST")).body.status, "scheduled");
}));

test("the web role can neither erase an account nor shorten its week", { skip }, () => withWorld(async ({ admin, web, deletion }) => {
  await deletion("ada", "POST");
  for (const sql of [
    "SELECT social_erase_due_accounts(5)",
    `SELECT social_erase_account('${ada}')`,
    "UPDATE social_account_deletions SET erase_after = now()",
    `INSERT INTO social_account_deletions (account_id, privacy, portfolio_public, erase_after) VALUES ('${friend}', 'public', true, now())`,
  ]) await assert.rejects(web.query(sql), { code: "42501" }, sql);
  await assert.rejects(admin.query("SELECT social_erase_account($1)", [ada]), { code: "55000" }, "its week is not over");
}));

test("an erasure leaves nothing personal, keeps money records, and the same sign-in gets its wallet back", { skip }, () => withWorld(async ({ admin, deletion, signUp, resolve, erase }) => {
  const reported = randomUUID();
  const unreported = randomUUID();
  await admin.query(`UPDATE social_accounts SET x_subject = '919191919191919', x_handle = $2, x_display_name = $2, x_avatar_url = 'https://x.example/${MARK}.png',
    picture = 'upload', picture_url = 'https://media.example/${MARK}.webp', bio = $2, links = jsonb_build_object('site', $2::text) WHERE account_id = $1`, [ada, MARK]);
  // An earlier name, kept as an alias.
  await admin.query("UPDATE social_accounts SET callsign = $2 WHERE account_id = $1", [ada, `second_${MARK}`]);
  await admin.query(`INSERT INTO social_coin_messages (message_id, sender_account_id, recipient_account_id, coin_key, note) VALUES
    ($1, $3, $4, $5, 'reported words'), ($2, $3, $4, $5, $6), (gen_random_uuid(), $4, $3, $5, $6)`, [reported, unreported, ada, friend, hex("1"), MARK]);
  await admin.query("INSERT INTO social_account_reports (reporter_account_id, reported_account_id, message_id) VALUES ($1, $2, $3)", [friend, ada, reported]);
  await admin.query(`INSERT INTO social_whys (why_id, entry_id, author_account_id, text, state) VALUES
    ($1, 'e1', $3, 'reported why', 'active'), ($2, 'e2', $3, $4, 'active')`, [reported, unreported, ada, MARK]);
  await admin.query("INSERT INTO social_why_reports (why_id, reporter_account_id) VALUES ($1, $2)", [reported, friend]);
  await admin.query(`INSERT INTO social_follows (follower_account_id, target_kind, target_id, source) VALUES
    ($1::uuid, 'account', $2::uuid::text, 'user'), ($2::uuid, 'account', $1::uuid::text, 'user')`, [ada, friend]);
  await admin.query("INSERT INTO social_account_blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2), ($2, $1)", [ada, friend]);
  await admin.query("INSERT INTO social_watchlist (account_id, presale_id) VALUES ($1, $2)", [ada, hex("1")]);
  await admin.query("INSERT INTO social_account_wallets (address, account_id, kind, verified_at) VALUES ($2, $1, 'slush', now())", [ada, hex("51")]);
  // One session the person ended and one that is open, each naming the key that opened it.
  await admin.query(`INSERT INTO social_wallet_sessions (session_id, token_hash, wallet_address, challenge_id, created_at, expires_at, last_used_at, signer_address, signer_check_at)
    SELECT gen_random_uuid(), repeat(n, 64), $1, gen_random_uuid(), now(), now() + interval '1 day', now(), $2, now() + interval '1 day' FROM unnest(ARRAY['a', 'b']) n`, [hex("51"), hex("52")]);
  // The embedded wallet's address, which no list of the account's own wallets names.
  await openSession(admin, "c", WALLET);
  await openSession(admin, "d", hex("f1"), hex("f2"));
  await admin.query("UPDATE social_wallet_sessions SET revoked_at = now() WHERE token_hash = repeat('a', 64)");
  await admin.query("INSERT INTO social_creator_commitments (account_id, commitment) VALUES ($1, decode(repeat('ab', 32), 'hex'))", [ada]);
  await admin.query(`INSERT INTO social_transactions (tx_id, account_id, kind, state, digest, idempotency_key, created_at_ms, settled_at_ms)
    VALUES ($1, $2, 'withdraw', 'confirmed', $3, 'k1', 1, 2)`, [randomUUID(), ada, "1".repeat(44)]);

  await deletion("ada", "POST");
  assert.equal(await erase(), 1);
  assert.equal(await erase(), 0, "once");
  assert.deepEqual((await deletion("ada", "GET")).body, { status: "erased" });
  // The names are reserved, and the picture waits for removal from storage. Nothing else names the person.
  assert.deepEqual(await holding(admin, MARK), ["mission_control_reserved_callsigns", "social_erased_media"]);
  assert.deepEqual(await holding(admin, "919191919191919"), []);
  assert.deepEqual(await holding(admin, hex("52")), [], "no session says which key opened it");
  assert.deepEqual(await openSessions(admin), [hex("f1")], "somebody else's goes on");
  const count = async (sql: string) => (await admin.query(sql)).rowCount;
  assert.equal(await count("SELECT 1 FROM social_follows"), 0);
  assert.equal(await count("SELECT 1 FROM social_watchlist"), 0);
  assert.equal(await count("SELECT 1 FROM social_account_wallets"), 0);
  assert.deepEqual((await admin.query("SELECT blocker_account_id FROM social_account_blocks")).rows, [{ blocker_account_id: friend }]);
  assert.deepEqual((await admin.query("SELECT message_id, dismissed_at IS NOT NULL AS hidden FROM social_coin_messages")).rows, [{ message_id: reported, hidden: true }]);
  assert.deepEqual((await admin.query("SELECT why_id, state FROM social_whys")).rows, [{ why_id: reported, state: "deleted" }]);
  assert.equal(await count("SELECT 1 FROM social_creator_commitments"), 1);
  assert.equal(await count("SELECT 1 FROM social_transactions"), 1);
  assert.equal(await count("SELECT 1 FROM social_accounts WHERE privy_did = 'did:privy:ada'"), 1);

  assert.equal(code(await signUp("friend", "friend")), "account_exists");
  assert.equal(code(await signUp("stranger", `ada_${MARK}`)), "callsign_reserved");
  const back = await signUp("ada", "ada_again");
  assert.equal(back.status, 201, JSON.stringify(back.body));
  const account = back.body.account as { account_id: string; wallets: { address: string }[] };
  assert.equal(account.account_id, ada);
  assert.deepEqual(account.wallets.map((wallet) => wallet.address), [WALLET]);
  assert.equal((await resolve("ada"))?.callsign, "ada_again");
  assert.deepEqual((await deletion("ada", "GET")).body, { status: "none" });
  assert.equal(code(await signUp("ada", "ada_third")), "account_exists");
  assert.deepEqual((await admin.query("SELECT url FROM social_erased_media")).rows, [{ url: `https://media.example/${MARK}.webp` }], "coming back keeps the list");

  // A year later the old names are free.
  await admin.query("UPDATE mission_control_reserved_callsigns SET created_at = now() - interval '366 days' WHERE category = 'deleted'");
  await erase();
  assert.equal(await count("SELECT 1 FROM mission_control_reserved_callsigns WHERE category = 'deleted'"), 0);
}));

test("a Season Zero member's profile and card lose the name and picture, and the member can come back", { skip }, () => withWorld(async ({ admin, web, deletion, signUp, resolve, erase }) => {
  const membership = randomUUID();
  const cardId = randomUUID();
  const callsign = `crew_${MEMBER_MARK}`;
  await admin.query(`INSERT INTO mission_control_profiles (profile_id, privy_did, x_subject, x_handle, display_name, sui_address, provider_wallet_reference, callsign, disclosure_version, disclosure_accepted_at)
    VALUES ($1, 'did:privy:crew', '777', $2, $2, $3, 'wallet-ref', $4, 'v1', now())`, [profile, MEMBER_MARK, hex("c4"), callsign]);
  await admin.query("INSERT INTO mission_control_account_identities (profile_id, provider, provider_subject, verified_at) VALUES ($1, 'privy', 'did:privy:crew', now())", [profile]);
  await admin.query(`INSERT INTO mission_control_account_wallets (wallet_id, profile_id, wallet_kind, sui_address, provider_wallet_reference, is_primary, verified_at)
    VALUES (gen_random_uuid(), $1, 'embedded', $2, 'wallet-ref', true, now())`, [profile, hex("c4")]);
  await admin.query(`INSERT INTO mission_control_season_memberships (membership_id, allocation_id, card_id, season_id, profile_id, crew_number, fleet, owner_title, zero_fleet, gold, created_at)
    VALUES ($1, gen_random_uuid(), $2, 'season-zero', $3, 1001, 'Recon', 'Recon Fleet', FALSE, FALSE, now())`, [membership, cardId, profile]);
  // Astra, 2026-12-31: sessions of wallets that only the Season Zero profile, or its sign-in, knows outlived the account.
  await admin.query(`INSERT INTO mission_control_account_wallets (wallet_id, profile_id, wallet_kind, sui_address, provider_wallet_reference, is_primary, verified_at)
    VALUES (gen_random_uuid(), $1, 'slush', $2, 'slush-ref', false, now())`, [profile, hex("c5")]);
  await admin.query("INSERT INTO presale_embedded_wallets (privy_did, address) VALUES ('did:privy:crew', $1)", [hex("c6")]);
  for (const [letter, wallet] of [["a", hex("c4")], ["b", hex("c5")], ["c", hex("c6")]] as const) await openSession(admin, letter, wallet);
  const [fixture] = await makeSeasonZeroCardFixtures();
  const record = createSeasonZeroCardRecord({ avatar: fixture!.record.avatar, callsign, cardId, crew: 1001, title: "Telemetry" });
  await admin.query(`INSERT INTO mission_control_cards (card_id, profile_id, membership_id, record_schema, record_version, card_record, created_at, published_at)
    VALUES ($1, $2, $3, $4, $5, $6, now(), now())`, [cardId, profile, membership, record.schema, record.version, record]);
  await admin.query("INSERT INTO social_accounts (account_id, profile_id, onboarding_shown_at, onboarded_at) VALUES ($1, $2, now(), now())", [uuid(0xc4), profile]);

  // The guards still hold for everyone else, also for a role that names the profile itself.
  const change = "UPDATE mission_control_profiles SET callsign = 'someone_else'";
  await assert.rejects(admin.query(change), { code: "23514" });
  const client = await web.connect();
  try {
    await client.query("SELECT set_config('blast.erasing_profile', $1, false)", [profile]);
    await assert.rejects(client.query(change), { code: "23514" });
  } finally {
    client.release(true);
  }

  assert.equal((await deletion("crew", "POST")).body.status, "scheduled");
  assert.equal(await erase(), 1, JSON.stringify((await admin.query("SELECT last_error FROM social_account_deletions")).rows));
  assert.deepEqual(await holding(admin, MEMBER_MARK), ["mission_control_reserved_callsigns"]);
  assert.deepEqual([await openSessions(admin), await holding(admin, hex("52"))], [[], []]);
  const { rows: [card] } = await admin.query("SELECT card_record, published_at FROM mission_control_cards");
  assert.deepEqual([Object.keys(card.card_record).sort(), card.published_at], [["cardId", "crew", "edition", "schema", "title", "version"], null]);

  const back = await signUp("crew", "crew_again");
  assert.equal(back.status, 201, JSON.stringify(back.body));
  assert.equal((await resolve("crew"))?.callsign, "crew_again");
  assert.deepEqual((back.body.account as { wallets: { address: string }[] }).wallets.map((wallet) => wallet.address), [hex("c4"), hex("c6")]);
}));

// Astra, 2026-12-31: an address two people had ended the session of the one who stays.
test("regression: an erasure leaves the session of an address somebody else has too", { skip }, () => withWorld(async ({ admin, deletion, erase }) => {
  const [withAccount, withoutAccount, deleted] = [randomUUID(), randomUUID(), randomUUID()];
  for (const [n, profile] of [withAccount, withoutAccount].entries()) {
    await admin.query(`INSERT INTO mission_control_profiles (profile_id, privy_did, x_subject, x_handle, display_name, sui_address, provider_wallet_reference, callsign, disclosure_version, disclosure_accepted_at)
      VALUES ($1, $2, $3, 'x', 'x', $4, $5, $6, 'v1', now())`, [profile, `did:privy:other${n}`, `88${n}`, hex(`a${n}`), `ref-${n}`, `other_${n}`]);
    await admin.query(`INSERT INTO mission_control_account_wallets (wallet_id, profile_id, wallet_kind, sui_address, provider_wallet_reference, is_primary, verified_at)
      VALUES (gen_random_uuid(), $1, 'slush', $2, $3, true, now())`, [profile, hex(`a${n}`), `ref-${n}`]);
  }
  await admin.query("INSERT INTO social_accounts (account_id, profile_id) VALUES (gen_random_uuid(), $1)", [withAccount]);
  // Ada linked both addresses, one that only an account deleted before hers has too, and the presale wallet of somebody with neither account nor profile.
  await admin.query("INSERT INTO social_account_wallets (address, account_id, kind, verified_at) SELECT address, $1, 'slush', now() FROM unnest($2::text[]) address", [ada, [hex("a0"), hex("a1"), hex("a2"), hex("a4")]]);
  await admin.query("INSERT INTO social_accounts (account_id, privy_did, callsign, privacy, sharing_since, portfolio_public, deleted_at) VALUES ($1, 'did:privy:gone', 'gone', 'private', NULL, false, now())", [deleted]);
  await admin.query("INSERT INTO presale_embedded_wallets (privy_did, address) VALUES ('did:privy:gone', $1), ('did:privy:friend', $2), ('did:privy:stranger', $3)", [hex("a2"), hex("a3"), hex("a4")]);
  // Ada's own embedded wallet at an address that is the friend's too.
  await admin.query("UPDATE presale_embedded_wallets SET address = $1 WHERE privy_did = 'did:privy:ada'", [hex("a3")]);
  for (const n of [0, 1, 2, 3, 4]) await openSession(admin, "abcde"[n]!, hex(`a${n}`));
  assert.equal((await deletion("ada", "POST")).body.status, "scheduled");
  assert.equal(await erase(), 1, JSON.stringify((await admin.query("SELECT last_error FROM social_account_deletions")).rows));
  assert.deepEqual((await openSessions(admin)).sort(), [hex("a0"), hex("a1"), hex("a3"), hex("a4")]);
  assert.equal((await admin.query("SELECT 1 FROM social_account_wallets WHERE account_id = $1", [ada])).rowCount, 0);
}));

test("an erasure that runs out of time waits an hour, so the next pass takes the next account", { skip }, () => withWorld(async ({ admin, deletion, erase }) => {
  await deletion("ada", "POST");
  await deletion("friend", "POST");
  await admin.query("CREATE FUNCTION stall() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(5); RETURN NEW; END $$");
  await admin.query("CREATE TRIGGER stall BEFORE UPDATE OF callsign ON social_accounts FOR EACH ROW WHEN (OLD.callsign LIKE 'ada%') EXECUTE FUNCTION stall()");
  assert.equal(await erase({ batch: 1, statementTimeoutMs: 500, firstDue: ada }), 0);
  assert.deepEqual((await admin.query("SELECT last_error, erased_at FROM social_account_deletions WHERE account_id = $1", [ada])).rows, [{ last_error: "57014", erased_at: null }]);
  assert.equal(await erase({ batch: 1, statementTimeoutMs: 500, firstDue: ada }), 1);
}));

test("going back to before 0241 reopens an account whose week is running, and is refused once one was erased", { skip }, () => withWorld(async ({ admin, deletion, resolve, erase }) => {
  const down = await readFile(new URL("../../../../../core/src/modules/database/migrations/0241_social_account_deletion.down.sql", import.meta.url), "utf8");
  const before = await resolve("ada");
  await deletion("ada", "POST");
  await deletion("friend", "POST");
  assert.equal(await erase(), 2);
  await assert.rejects(admin.query(down), { code: "55000" });
  await admin.query("DELETE FROM social_account_deletions");
  await admin.query("UPDATE social_accounts SET deleted_at = NULL, callsign = $2, display_name = $2, onboarding_shown_at = now(), onboarded_at = now() WHERE account_id = $1", [ada, `third_${MARK}`]);
  await deletion("ada", "POST");
  assert.equal(await resolve("ada"), null);
  await admin.query(down);
  assert.equal((await resolve("ada"))?.account_id, before!.account_id);
}));

test("one account that cannot be erased does not hold up the next", { skip }, () => withWorld(async ({ admin, deletion, erase }) => {
  await deletion("ada", "POST");
  await deletion("friend", "POST");
  await admin.query(`CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'no' USING ERRCODE = 'P0001'; END $$`);
  await admin.query(`CREATE TRIGGER refuse BEFORE UPDATE OF callsign ON social_accounts FOR EACH ROW WHEN (OLD.callsign LIKE 'ada%') EXECUTE FUNCTION refuse()`);
  assert.equal(await erase(), 1);
  assert.deepEqual((await admin.query("SELECT last_error, erased_at FROM social_account_deletions WHERE account_id = $1", [ada])).rows, [{ last_error: "P0001", erased_at: null }]);
  await admin.query("DROP TRIGGER refuse ON social_accounts");
  assert.equal(await erase(), 0, "it waits an hour");
  await admin.query("UPDATE social_account_deletions SET retry_at = now()");
  assert.equal(await erase(), 1);
}));
