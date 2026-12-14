import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { createTelegramStore, type TelegramStore } from "./store.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";

test("Telegram pairing as blast_web on a disposable migrated database", { skip }, async (t) => {
  const db = await freshTestDatabase();
  const admin = createPool(db.url);
  const pool = createPool(urlAs(db.url, "blast_web"));
  t.after(async () => {
    await Promise.all([pool.end(), admin.end()]);
    await db.drop();
  });
  const a = randomUUID();
  const b = randomUUID();
  const x = "0x" + "1".repeat(64);
  const y = "0x" + "2".repeat(64);
  await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign)
    VALUES ($1, 'did:privy:alice', 'telegram_alice'), ($2, 'did:privy:bob', 'telegram_bob')`, [a, b]);
  await admin.query(`INSERT INTO presale_embedded_wallets (privy_did, address)
    VALUES ('did:privy:alice', $1), ('did:privy:bob', $2)`, [x, y]);
  const sender = "3311111111111111";

  async function prepare(store: TelegramStore, accountId = a, address = x) {
    const challenge = await store.start(accountId, address);
    const code = await store.issueCode(challenge, sender);
    assert.ok(code);
    assert.match(code, /^[0-9a-f]{16}$/);
    return { challenge, code };
  }

  async function connect(store: TelegramStore, accountId = a, address = x) {
    const { challenge, code } = await prepare(store, accountId, address);
    assert.equal(await store.confirm(accountId, address, challenge, code), true);
    const link = await store.bySender(sender);
    assert.ok(link);
    return link;
  }

  await t.test("a code is issued once, stored hashed, and consumed once by the authenticated owner", async () => {
    const store = createTelegramStore(pool, "101");
    const other = createTelegramStore(pool, "102");
    await assert.rejects(store.start(a, y), { code: "invalid_request" });
    const first = await prepare(store);
    const challenge = await store.start(a, x);
    assert.equal(await store.confirm(a, x, first.challenge, first.code), false);
    assert.equal(await store.issueCode(first.challenge, sender), null);
    assert.equal(await store.confirm(a, x, challenge, first.code), false);
    assert.equal(await other.issueCode(challenge, sender), null);
    const codes = await Promise.all([store.issueCode(challenge, sender), store.issueCode(challenge, sender)]);
    const [code] = codes.filter((c) => c !== null);
    assert.ok(code);
    assert.equal(codes.filter(Boolean).length, 1);
    assert.equal(await store.issueCode(challenge, "99"), null);
    const row = () => admin.query("SELECT challenge_hash, code_hash FROM social_telegram_links WHERE bot_id = '101'");
    assert.deepEqual((await row()).rows, [{
      challenge_hash: createHash("sha256").update(challenge).digest("hex"),
      code_hash: createHash("sha256").update(challenge + ":" + code).digest("hex"),
    }]);
    assert.equal(await store.confirm(a, x, challenge, code.slice(1)), false);
    const incorrect = (code[0] === "f" ? "0" : "f") + code.slice(1);
    assert.equal(await store.confirm(a, x, challenge, incorrect), false);
    assert.equal(await store.confirm(b, y, challenge, code), false);
    assert.equal(await store.confirm(a, y, challenge, code), false);
    assert.equal(await other.confirm(a, x, challenge, code), false);
    assert.equal(await store.byAccount(a), null);
    assert.equal(await store.bySender(sender), null);
    assert.equal(await store.bySenderForRevocation(sender), null);

    const attempts = await Promise.all([store.confirm(a, x, challenge, code), store.confirm(a, x, challenge, code)]);
    assert.equal(attempts.filter(Boolean).length, 1);
    assert.equal((await row()).rows[0].code_hash, null);
    assert.equal(await store.issueCode(challenge, sender), null);
    const link = await store.bySender(sender);
    assert.ok(link && Number.isSafeInteger(link.linkedAtMs));
    assert.equal(link.accountId, a);
    assert.equal(link.address, x);
    assert.equal(link.telegramId, sender);
    assert.deepEqual(await store.byAccount(a), link);
    assert.equal(await other.bySender(sender), null);
    assert.equal(await store.byAccount(b), null);
    assert.equal(await other.revoke(link.grantId), false);
    await assert.rejects(store.start(a, x), { code: "invalid_request" });

    assert.equal(await store.revoke(link.grantId), true);
    assert.equal(await store.bySender(sender), null);
    assert.equal(await store.confirm(a, x, challenge, code), false);
    const relink = await connect(store);
    assert.notEqual(relink.grantId, link.grantId);
    assert.equal(await store.revoke(link.grantId), false);
    assert.deepEqual(await store.bySender(sender), relink);
  });

  await t.test("two accounts racing for one sender produce only one code", async () => {
    const store = createTelegramStore(pool, "103");
    const ca = await store.start(a, x);
    const cb = await store.start(b, y);
    const codes = await Promise.all([store.issueCode(ca, sender), store.issueCode(cb, sender)]);
    assert.equal(codes.filter(Boolean).length, 1);
    const code = codes[0] ?? codes[1];
    assert.ok(code);
    assert.equal(await store.confirm(a, x, ca, code), !!codes[0]);
    assert.equal(await store.confirm(b, y, cb, code), !!codes[1]);
    assert.equal((await store.bySender(sender))?.accountId, codes[0] ? a : b);
    assert.equal(await store.issueCode(codes[0] ? cb : ca, sender), null);
  });

  await t.test("database time expires both pairing steps and releases a stale reservation", async () => {
    const store = createTelegramStore(pool, "104");
    const expire = () => admin.query("UPDATE social_telegram_links SET expires_at = now() WHERE bot_id = '104'");
    const ca = await store.start(a, x);
    await expire();
    assert.equal(await store.issueCode(ca, sender), null);
    const next = await prepare(store);
    await expire();
    assert.equal(await store.confirm(a, x, next.challenge, next.code), false);
    await connect(store, b, y);
    assert.equal((await admin.query("SELECT 1 FROM social_telegram_links WHERE bot_id = '104' AND account_id = $1", [a])).rowCount, 0);
  });

  await t.test("duplicate updates stay consumed through revoke and a new store instance", async () => {
    const store = createTelegramStore(pool, "105");
    const link = await connect(store);
    const attempts = await Promise.all([store.claim(123), store.claim(123)]);
    assert.equal(attempts.filter(Boolean).length, 1);
    await store.revoke(link.grantId);
    assert.equal(await createTelegramStore(pool, "105").claim(123), false);
    assert.equal(await createTelegramStore(pool, "106").claim(123), true);
    await admin.query("UPDATE social_telegram_updates SET received_at = now() - interval '49 hours' WHERE bot_id = '105'");
    assert.equal(await store.claim(124), true);
    await store.cleanup();
    assert.equal(await store.claim(124), false);
    assert.equal((await admin.query("SELECT 1 FROM social_telegram_updates WHERE bot_id = '105' AND update_id = 123")).rowCount, 0);
    assert.equal(await store.claim(-1), false);
    assert.equal(await store.claim(Number.MAX_SAFE_INTEGER + 1), false);
  });

  await t.test("cancellation wins races with activation and cannot revoke a replacement link", async () => {
    const store = createTelegramStore(pool, "109");
    const pending = await prepare(store);
    assert.equal(await store.cancelPending(b, pending.challenge), false);
    assert.equal(await createTelegramStore(pool, "110").cancelPending(a, pending.challenge), false);
    assert.equal(await store.cancelPending(a, pending.challenge), true);
    assert.equal(await store.confirm(a, x, pending.challenge, pending.code), false);
    const race = await prepare(store);
    const [, cancelled] = await Promise.all([store.confirm(a, x, race.challenge, race.code), store.cancelPending(a, race.challenge)]);
    assert.equal(cancelled, true);
    assert.equal(await store.bySender(sender), null);
    const next = await prepare(store);
    assert.equal(await store.confirm(a, x, next.challenge, next.code), true);
    const link = await store.bySender(sender);
    assert.ok(link);
    assert.equal(await store.confirm(a, x, next.challenge, next.code), false);
    assert.equal(await store.cancelPending(a, race.challenge), false);
    assert.deepEqual(await store.bySender(sender), link);
    assert.equal(await store.cancelPending(a, next.challenge), true);
    assert.equal(await store.bySender(sender), null);
  });

  await t.test("poller cleanup frees abandoned challenges without expiring fresh grants", async () => {
    const store = createTelegramStore(pool, "111");
    await store.start(a, x);
    const link = await connect(store, b, y);
    await admin.query("UPDATE social_telegram_links SET expires_at = now() WHERE bot_id = '111' AND account_id = $1", [a]);
    await store.cleanup();
    assert.equal((await admin.query("SELECT 1 FROM social_telegram_links WHERE bot_id = '111' AND account_id = $1", [a])).rowCount, 0);
    assert.deepEqual(await store.bySender(sender), link);
  });

  await t.test("only an acknowledged revoke retires cleanup across restarts, concurrent claims and relinks", async () => {
    const calls: string[] = [];
    const agent = {
      async revoke(grant: string) {
        calls.push(grant);
        if (calls.length === 1) throw new Error("response lost");
        return calls.length > 2;
      },
    };
    const store = createTelegramStore(pool, "113", agent);
    const old = await connect(store);
    const pending = async () => (await admin.query(
      "SELECT grant_id FROM social_telegram_revocations WHERE bot_id = '113'",
    )).rows;
    const release = () => admin.query("UPDATE social_telegram_revocations SET retry_at = now() WHERE bot_id = '113'");
    assert.equal(await store.revoke(old.grantId), true);
    assert.equal(await store.bySender(sender), null);
    assert.deepEqual(await pending(), [{ grant_id: old.grantId }]);
    const fresh = await connect(store);
    const restarted = createTelegramStore(pool, "113", agent);
    await restarted.retryRevocations(1);
    await release();
    await createTelegramStore(pool, "114", agent).retryRevocations(1);
    assert.deepEqual(calls, [old.grantId]);
    await Promise.all([store.retryRevocations(1), restarted.retryRevocations(1)]);
    assert.deepEqual(calls, [old.grantId, old.grantId]);
    assert.deepEqual(await pending(), [{ grant_id: old.grantId }]);
    await release();
    await restarted.retryRevocations(1);
    assert.deepEqual(calls, [old.grantId, old.grantId, old.grantId]);
    assert.deepEqual(await pending(), []);
    assert.deepEqual(await restarted.bySender(sender), fresh);
  });

  await t.test("a credential-free API queues confirmed cancellations and account deletion, never pending challenges", async () => {
    const api = createTelegramStore(pool, "115");
    const first = await api.start(a, x);
    assert.equal(await api.cancelPending(a, first), true);
    const active = await prepare(api);
    assert.equal(await api.confirm(a, x, active.challenge, active.code), true);
    const old = await api.byAccount(a);
    assert.ok(old);
    assert.equal(await api.cancelPending(a, active.challenge), true);
    const deleted = await connect(api, b, y);
    await admin.query("DELETE FROM social_accounts WHERE account_id = $1", [b]);
    await admin.query("UPDATE social_telegram_revocations SET retry_at = now() WHERE bot_id = '115'");
    const cleared: string[] = [];
    const poller = createTelegramStore(pool, "115", {
      async revoke(grant) {
        cleared.push(grant);
        return true;
      },
    });
    await poller.retryRevocations(1);
    assert.equal(cleared.length, 1);
    await poller.retryRevocations(4);
    assert.deepEqual(cleared.sort(), [old.grantId, deleted.grantId].sort());
    assert.equal((await admin.query("SELECT 1 FROM social_telegram_revocations WHERE bot_id = '115'")).rowCount, 0);
  });

  await t.test("lost wallet ownership stops activation and bot reads without preventing owner revocation", async () => {
    const store = createTelegramStore(pool, "107");
    const pending = await prepare(store);
    const started = createTelegramStore(pool, "112");
    const challenge = await started.start(a, x);
    const active = createTelegramStore(pool, "108");
    const link = await connect(active);
    await admin.query("DELETE FROM presale_embedded_wallets WHERE address = $1", [x]);
    assert.equal(await started.issueCode(challenge, sender), null);
    assert.equal(await store.confirm(a, x, pending.challenge, pending.code), false);
    assert.equal(await active.bySender(sender), null);
    assert.deepEqual(await active.byAccount(a), link);
    assert.equal(await active.bySenderForRevocation("999"), null);
    const grant = await active.bySenderForRevocation(sender);
    assert.deepEqual(grant, { grantId: link.grantId, linkedAtMs: link.linkedAtMs });
    assert.equal(await active.revoke(grant.grantId), true);
    assert.equal(await active.bySenderForRevocation(sender), null);
  });

  await t.test("migration down and up remove pairing and cleanup state and restore web access", async () => {
    const run = async (migration: string, direction: string) => {
      const file = new URL(`../../../../../core/src/modules/database/migrations/${migration}.${direction}.sql`, import.meta.url);
      await admin.query(await readFile(file, "utf8"));
    };
    await run("0195_social_telegram_revocations", "down");
    await run("0194_social_telegram_wallet_projection", "down");
    await run("0193_social_telegram_signals", "down");
    await run("0192_social_telegram_routines", "down");
    await run("0190_social_telegram_manual", "down");
    await run("0185_social_telegram_links", "down");
    assert.equal((await admin.query("SELECT to_regclass('social_telegram_revocations') AS queue")).rows[0].queue, null);
    assert.deepEqual((await admin.query("SELECT to_regclass('social_telegram_links') AS links, to_regclass('social_telegram_updates') AS updates")).rows,
      [{ links: null, updates: null }]);
    await run("0185_social_telegram_links", "up");
    await run("0190_social_telegram_manual", "up");
    await run("0192_social_telegram_routines", "up");
    await run("0193_social_telegram_signals", "up");
    await run("0194_social_telegram_wallet_projection", "up");
    await run("0195_social_telegram_revocations", "up");
    assert.equal(await createTelegramStore(pool, "105").claim(123), true);
  });
});
