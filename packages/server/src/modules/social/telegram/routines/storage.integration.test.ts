import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../../core/test/fixtures/modules/database/template.ts";
import { createTelegramStore } from "../store.ts";
import { createRoutineStore } from "./storage.ts";
import type { RoutineInput } from "./types.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL
  ? false
  : "MISSION_CONTROL_TEST_DATABASE_URL is not set";

test("Telegram watchlists and review reminders as blast_web", { skip }, async (t) => {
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
  await admin.query(
    `INSERT INTO social_accounts (account_id, privy_did, callsign)
    VALUES ($1, 'did:privy:alice', 'telegram_alice'), ($2, 'did:privy:bob', 'telegram_bob')`,
    [a, b],
  );
  await admin.query(
    `INSERT INTO presale_embedded_wallets (privy_did, address)
    VALUES ('did:privy:alice', $1), ('did:privy:bob', $2)`,
    [x, y],
  );
  const pairing = createTelegramStore(pool, "101");
  const store = createRoutineStore(pool, "101");
  const second = createRoutineStore(pool, "101");
  const foreign = createRoutineStore(pool, "102");
  const coin = (i: number) => ({
    launchId: "0x" + i.toString(16).padStart(64, "0"),
    symbol: "TOKEN" + i,
  });
  const price = {
    ...coin(1),
    kind: "price",
    price: "0.00000000000000000005",
    direction: "above",
  } as const;
  const dca = { ...coin(2), kind: "dca", amount: "1.25", intervalMinutes: 60 } as const;

  async function connect(account = a, address = x, sender = "12345") {
    const challenge = await pairing.start(account, address);
    const code = await pairing.issueCode(challenge, sender);
    assert.ok(code && (await pairing.confirm(account, address, challenge, code)));
    const link = await pairing.bySender(sender);
    assert.ok(link);
    return link;
  }

  const alice = await connect();
  const bob = await connect(b, y, "67890");
  async function draft(input: RoutineInput) {
    const result = await store.draft(alice, input);
    assert.ok(result);
    return result;
  }

  await t.test(
    "watchlist persists across restart and concurrent additions respect the per-grant cap",
    async () => {
      assert.equal(await store.watch(alice, coin(1)), true);
      assert.equal(await second.watch(alice, coin(1)), true);
      assert.deepEqual(await second.watchlist(alice), [coin(1)]);
      assert.deepEqual(await foreign.watchlist(alice), []);
      assert.deepEqual(await store.watchlist(bob), []);
      assert.equal(await store.unwatch(bob, coin(1).launchId), false);
      const writes = await Promise.all(
        Array.from({ length: 22 }, (_, i) => store.watch(alice, coin(i + 2))),
      );
      assert.equal(writes.filter(Boolean).length, 19);
      assert.equal((await store.watchlist(alice)).length, 20);
      assert.equal(await store.unwatch(alice, coin(1).launchId), true);
      assert.equal(await store.watch(alice, coin(100)), true);
    },
  );

  await t.test(
    "approval requires a correct, unexpired draft, exact grant and current owner",
    async () => {
      assert.equal(await store.draft(alice, { ...dca, intervalMinutes: 4 }), null);
      assert.equal(await store.draft(alice, { ...dca, amount: "0.0000000001" }), null);
      assert.equal(await store.draft(alice, { ...price, price: "0" }), null);
      const inactive = await draft(price);
      assert.deepEqual(await store.list(alice), []);
      assert.equal(await store.current(alice, inactive.id), false);
      assert.deepEqual(await store.claim(), []);
      assert.equal(await store.approve(bob, inactive.id), null);
      assert.equal(await store.approve({ ...alice, address: bob.address }, inactive.id), null);
      assert.equal(await foreign.approve(alice, inactive.id), null);
      await admin.query(
        "UPDATE social_telegram_routines SET draft_expires_at = now() WHERE id = $1",
        [inactive.id],
      );
      assert.equal(await store.approve(alice, inactive.id), null);
      const attempts = await Promise.all(
        Array.from({ length: 7 }, (_, i) => store.draft(alice, { ...price, ...coin(i + 1) })),
      );
      assert.equal(attempts.filter(Boolean).length, 5);
      for (const item of attempts) if (item) assert.equal(await store.cancel(alice, item.id), true);
      assert.equal(await store.cancel(alice, inactive.id), false);
    },
  );

  await t.test(
    "one approval starts each plan, two pollers never repeat a tick or replay missed intervals",
    async () => {
      const offer = await draft(dca);
      const approvals = await Promise.all([
        store.approve(alice, offer.id),
        second.approve(alice, offer.id),
      ]);
      assert.equal(approvals.filter(Boolean).length, 1);
      const active = approvals.find((r) => r !== null);
      assert.ok(active);
      assert.deepEqual(active, { ...dca, id: offer.id, nextAtMs: active.nextAtMs });
      assert.equal(await store.current(alice, active.id), true);
      assert.deepEqual(await store.claim(), []);
      const duplicate = await draft({ ...dca, amount: "1.250" });
      assert.equal(await store.approve(alice, duplicate.id), null);
      assert.equal(await store.cancel(alice, duplicate.id), true);
      const alert = await second.approve(alice, (await draft(price)).id);
      assert.ok(alert);
      assert.deepEqual(await store.list(alice), [alert, active]);
      assert.deepEqual(await store.list(bob), []);
      await assert.rejects(
        pool.query("UPDATE social_telegram_routines SET amount = '9' WHERE id = $1", [active.id]),
        { code: "42501" },
      );
      await admin.query(
        "UPDATE social_telegram_routines SET next_at = now() - interval '1 week' WHERE grant_id = $1",
        [alice.grantId],
      );
      assert.deepEqual(await foreign.claim(), []);
      const results = await Promise.all([store.claim(1), second.claim(1), store.claim(1)]);
      const claims = results.flat();
      assert.equal(claims.length, 2);
      assert.deepEqual(
        new Set(claims.map(({ routine }) => routine.id)),
        new Set([alert.id, active.id]),
      );
      for (const row of claims) assert.deepEqual(row.link, alice);
      assert.deepEqual(await store.claim(), []);
      const advanced = await admin.query(`SELECT kind, next_at > now() + CASE kind WHEN 'dca'
      THEN interval '59 minutes' ELSE interval '50 seconds' END AS future FROM social_telegram_routines`);
      assert.ok(advanced.rows.every((row) => row.future));
      assert.equal(await store.cancel(bob, active.id), false);
      const stops = await Promise.all([
        store.cancel(alice, alert.id),
        second.cancel(alice, alert.id),
      ]);
      assert.equal(stops.filter(Boolean).length, 1);
      assert.equal(await store.current(alice, alert.id), false);
    },
  );

  await t.test("active cap, disconnect cleanup, stale buttons and membership loss", async () => {
    for (let i = 0; i < 10; i++) {
      const offer = await draft({ ...dca, ...coin(100 + i) });
      assert.equal(!!(await store.approve(alice, offer.id)), i < 9);
    }
    const items = await store.list(alice);
    assert.equal(items.length, 10);
    assert.equal(await pairing.revoke(alice.grantId), true);
    for (const table of ["social_telegram_routines", "social_telegram_watchlist"]) {
      assert.equal(
        (await admin.query(`SELECT 1 FROM ${table} WHERE grant_id = $1`, [alice.grantId])).rowCount,
        0,
      );
    }
    const fresh = await connect();
    assert.deepEqual(await store.watchlist(fresh), []);
    assert.equal(await store.current(fresh, items[0].id), false);
    assert.equal(await store.draft(alice, dca), null);
    const offer = await store.draft(fresh, price);
    assert.ok(offer && (await store.approve(fresh, offer.id)));
    await admin.query("DELETE FROM presale_embedded_wallets WHERE address = $1", [x]);
    assert.deepEqual(await store.claim(), []);
    assert.equal(await store.current(fresh, offer.id), false);
    assert.equal(await store.watch(fresh, coin(5)), false);
    assert.deepEqual(await store.list(fresh), []);
  });
});
