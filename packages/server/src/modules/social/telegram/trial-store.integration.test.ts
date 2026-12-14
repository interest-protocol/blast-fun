import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { createTelegramStore } from "./store.ts";
import { createTrialStore, trialInvites } from "./trial-store.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL
  ? false
  : "MISSION_CONTROL_TEST_DATABASE_URL is not set";

test(
  "Telegram AI access on a migrated PostgreSQL database with the web role",
  { skip },
  async (t) => {
    const db = await freshTestDatabase();
    const admin = createPool(db.url);
    const pool = createPool(urlAs(db.url, "blast_web"));
    const verifiedUrl = new URL(db.url);
    verifiedUrl.searchParams.set("options", "-c role=blast_telegram_payment");
    const verified = createPool(verifiedUrl.toString());
    t.after(async () => {
      await Promise.all([pool.end(), admin.end(), verified.end()]);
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
    const trial = createTrialStore(pool, "101", new Set(["12345", "67890"]));
    const denied = { plan: "expired", untilMs: null, remaining: 0 };

    async function connect(account = a, address = x, sender = "12345") {
      const challenge = await pairing.start(account, address);
      const code = await pairing.issueCode(challenge, sender);
      assert.ok(code && (await pairing.confirm(account, address, challenge, code)));
      const link = await pairing.bySender(sender);
      assert.ok(link);
      return link;
    }

    const credit = `INSERT INTO social_telegram_ai_credits (payment_id, account_id, amount_usd)
    VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`;
    const release =
      "INSERT INTO social_telegram_ai_releases (payment_id) VALUES ($1) ON CONFLICT DO NOTHING";

    await t.test(
      "only explicit activation on a live link starts one 72-hour Haiku trial",
      async () => {
        for (const direction of ["down", "up"]) {
          const file = new URL(
            `../../../../../core/src/modules/database/migrations/0191_social_telegram_ai_access.${direction}.sql`,
            import.meta.url,
          );
          await admin.query(await readFile(file, "utf8"));
        }
        const link = await connect();
        const eligible = { plan: "eligible", untilMs: null, remaining: 0 };
        assert.deepEqual(await trial.status(link), eligible);
        assert.equal(await trial.deliveryAccess(link), "denied");
        assert.deepEqual(await trial.choose(link, "deepseek"), eligible);
        assert.equal(await trial.canUse(link), false);
        assert.equal(await trial.reserve(link), null);
        assert.deepEqual(await trial.activate({ ...link, telegramId: "999" }), denied);
        assert.deepEqual(await createTrialStore(pool, "102").activate(link), denied);
        assert.equal((await admin.query("SELECT 1 FROM social_telegram_ai_access")).rowCount, 0);
        const [one, two] = await Promise.all([trial.activate(link), trial.activate(link)]);
        assert.deepEqual(one, two);
        const meter = await admin.query(
          `SELECT floor(extract(epoch FROM created_at) * 1000)::float8 AS start
      FROM social_telegram_ai_access WHERE account_id = $1`,
          [a],
        );
        assert.deepEqual(one, {
          plan: "trial",
          model: "haiku",
          untilMs: meter.rows[0].start + 72 * 3_600_000,
          remaining: 100_000,
        });
        assert.equal(await trial.canUse(link), true);
        assert.deepEqual(await trial.choose(link, "deepseek"), one);
        const hold = await trial.reserve(link);
        assert.equal(hold?.model, "haiku");
        assert.deepEqual(await trial.activate(link), { ...one, remaining: 95_904 });
        assert.equal(await pairing.revoke(link.grantId), true);
        assert.equal(await trial.reserve(link), null);
        assert.deepEqual(await trial.activate(link), denied);
        assert.deepEqual(await trial.status(link), denied);
        const receipt = { id: "gen-a", tokens: 1_000, cost: 0.000123456789 };
        await Promise.all([trial.settle(hold.id, receipt), trial.settle(hold.id, receipt)]);
        await assert.rejects(trial.settle(hold.id, { ...receipt, tokens: 800 }), /Conflicting/);
        await assert.rejects(trial.release(hold.id), /Conflicting/);
      },
    );

    await t.test(
      "verified nonbillable releases restore a hold once and cannot collide with provider IDs",
      async () => {
        const link = await connect();
        const before = await trial.status(link);
        const hold = await trial.reserve(link);
        assert.ok(hold);
        const provider = { id: hold.id, tokens: 5, cost: 0.0002 };
        await assert.rejects(createTrialStore(pool, "102").release(hold.id), /Unknown/);
        await assert.rejects(trial.settle(hold.id, { ...provider, tokens: 0, cost: 0 }), /Invalid/);
        await assert.rejects(
          pool.query(
            `INSERT INTO social_telegram_ai_usage
      (reservation_id, generation_id, tokens, cost_usd) VALUES ($1, NULL, 0, 1)`,
            [hold.id],
          ),
          { code: "23514" },
        );
        assert.equal((await trial.status(link)).remaining, before.remaining - 4096);
        await Promise.all([trial.release(hold.id), trial.release(hold.id)]);
        await assert.rejects(trial.settle(hold.id, provider), /Conflicting/);
        assert.deepEqual(await trial.status(link), before);
        const receipt = await admin.query(
          `SELECT generation_id, tokens::int, cost_usd::float8
      FROM social_telegram_ai_usage WHERE reservation_id = $1`,
          [hold.id],
        );
        assert.deepEqual(receipt.rows, [{ generation_id: null, tokens: 0, cost_usd: 0 }]);
        assert.equal(await pairing.revoke(link.grantId), true);
      },
    );

    await t.test(
      "identity changes never reset or expose a trial and simultaneous holds cannot overspend",
      async () => {
        const newSender = await connect(a, x, "67890");
        const newAccount = await connect(b, y, "12345");
        for (const link of [newSender, newAccount]) {
          assert.deepEqual(await trial.status(link), denied);
          assert.deepEqual(await trial.activate(link), denied);
          assert.equal(await trial.reserve(link), null);
          assert.equal(await pairing.revoke(link.grantId), true);
        }
        const original = await connect();
        const before = await trial.status(original);
        assert.equal(before.remaining, 99_000);
        const attempts = await Promise.all(
          Array.from({ length: 28 }, () => trial.reserve(original)),
        );
        const holds = attempts.filter((r) => r !== null);
        assert.equal(new Set(holds.map((r) => r.id)).size, 24);
        assert.deepEqual(await trial.activate(original), { ...before, remaining: 696 });
        assert.equal(await trial.canUse(original), false);
        assert.equal(await trial.deliveryAccess(original), "held");
        assert.equal(await trial.reserve(original), null);
        const duplicate = { id: "gen-a", tokens: 1_000, cost: 0.000123456789 };
        await assert.rejects(trial.settle(holds[0].id, duplicate), /Conflicting/);
        await assert.rejects(
          createTrialStore(pool, "102").settle(holds[0].id, duplicate),
          /Unknown/,
        );
        await assert.rejects(trial.settle(holds[0].id, { ...duplicate, cost: NaN }), /Invalid/);
        assert.equal((await trial.status(original)).remaining, 696);
        await trial.settle(holds[0].id, { id: "gen-b", tokens: 500, cost: 0 });
        assert.equal((await trial.status(original)).remaining, 4_292);
        assert.equal(await trial.canUse(original), true);
        assert.equal(await trial.deliveryAccess(original), "ready");
        assert.equal(await pairing.revoke(original.grantId), true);
        assert.equal(await trial.deliveryAccess(original), "denied");
      },
    );

    await t.test(
      "expired trials cannot renew and the web role cannot post credits, erase receipts or release buffers",
      async () => {
        const link = await connect(b, y, "67890");
        await trial.activate(link);
        await admin.query(
          "UPDATE social_telegram_ai_access SET created_at = now() - interval '72 hours' WHERE account_id = $1",
          [b],
        );
        assert.equal(await trial.reserve(link), null);
        assert.equal((await trial.activate(link)).plan, "expired");
        assert.equal(await trial.canUse(link), false);
        assert.equal(await trial.deliveryAccess(link), "denied");
        await assert.rejects(
          pool.query("UPDATE social_telegram_ai_access SET created_at = now()"),
          { code: "42501" },
        );
        await assert.rejects(pool.query("UPDATE social_telegram_ai_usage SET tokens = 1"), {
          code: "42501",
        });
        await assert.rejects(pool.query("DELETE FROM social_telegram_ai_reservations"), {
          code: "42501",
        });
        await assert.rejects(pool.query(credit, ["p1", b, "20"]), { code: "42501" });
        await assert.rejects(pool.query(release, ["p1"]), { code: "42501" });
        await assert.rejects(verified.query("SELECT 1 FROM social_telegram_links"), {
          code: "42501",
        });
        await assert.rejects(verified.query("DELETE FROM social_telegram_ai_credits"), {
          code: "42501",
        });
        await assert.rejects(
          verified.query("UPDATE social_telegram_ai_credits SET amount_usd = 99"),
          { code: "42501" },
        );
        assert.equal(await pairing.revoke(link.grantId), true);
      },
    );

    await t.test(
      "one $20 payment gives $18 and a releasable $2 buffer, no expiry, and actual fractional charges",
      async () => {
        const link = await connect(b, y, "67890");
        const receipts = await Promise.all([
          verified.query(credit, ["p1", b, "20"]),
          verified.query(credit, ["p1", b, "20"]),
        ]);
        assert.equal(receipts.filter((r) => r.rowCount).length, 1);
        const paid = { plan: "paid", model: "haiku", untilMs: null, remaining: 18, heldUsd: 2 };
        assert.deepEqual(await trial.status(link), paid);
        assert.deepEqual(await trial.activate(link), paid);
        const free = await trial.reserve(link);
        assert.ok(free);
        assert.equal((await trial.status(link)).remaining, 17.999);
        await trial.release(free.id);
        assert.deepEqual(await trial.status(link), paid);
        assert.deepEqual(await trial.choose(link, "deepseek"), { ...paid, model: "deepseek" });
        const first = await trial.reserve(link);
        assert.equal(first?.model, "deepseek");
        assert.equal((await trial.choose(link, "haiku")).remaining, 17.999);
        const second = await trial.reserve(link);
        assert.equal(second?.model, "haiku");
        assert.equal((await trial.status(link)).remaining, 17.998);
        const receipt = { id: "gen-c", tokens: 212, cost: 0.000314159265 };
        await trial.settle(first.id, receipt);
        assert.equal((await trial.status(link)).remaining, 17.998685840735);
        await assert.rejects(trial.settle(second.id, receipt), /Conflicting/);
        assert.equal(await pairing.revoke(link.grantId), true);
        await assert.rejects(
          trial.settle(second.id, { id: "gen-d", tokens: 4_100, cost: 0.0005 }),
          /Invalid/,
        );
        await trial.settle(second.id, { id: "gen-d", tokens: 400, cost: 0.0005 });
        const replacement = await connect(b, y, "67891");
        assert.deepEqual(await trial.status(replacement), { ...paid, remaining: 17.999185840735 });
        assert.equal((await verified.query(release, ["p1"])).rowCount, 1);
        assert.equal((await verified.query(release, ["p1"])).rowCount, 0);
        await assert.rejects(verified.query("DELETE FROM social_telegram_ai_releases"), {
          code: "42501",
        });
        assert.deepEqual(await trial.status(replacement), {
          ...paid,
          remaining: 19.999185840735,
          heldUsd: 0,
        });
        await admin.query("DELETE FROM presale_embedded_wallets WHERE address = $1", [y]);
        assert.deepEqual(await trial.status(replacement), denied);
        assert.equal(await trial.reserve(replacement), null);
        assert.equal(await trial.canUse(replacement), false);
      },
    );

    await t.test(
      "paid concurrency honors custom buffers and delayed trial receipts never spend money",
      async () => {
        const link = await connect();
        const pending = await trial.reserve(link);
        assert.ok(pending);
        await verified.query(
          `INSERT INTO social_telegram_ai_credits(payment_id, account_id, amount_usd, buffer_bps)
      VALUES ('p2', $1, 0.005, 2000)`,
          [a],
        );
        await trial.settle(pending.id, { id: "gen-e", tokens: 123, cost: 0.0004 });
        assert.deepEqual(await trial.status(link), {
          plan: "paid",
          model: "haiku",
          remaining: 0.004,
          heldUsd: 0.001,
          untilMs: null,
        });
        const attempts = await Promise.all(Array.from({ length: 8 }, () => trial.reserve(link)));
        const holds = attempts.filter((r) => r !== null);
        assert.equal(holds.length, 4);
        assert.equal(await trial.canUse(link), false);
        assert.equal(await trial.deliveryAccess(link), "held");
        assert.equal((await trial.status(link)).remaining, 0);
        await assert.rejects(
          trial.settle(holds[0].id, { id: "gen-f", tokens: 1_001, cost: 0.0015 }),
          /Invalid/,
        );
        assert.equal((await trial.status(link)).heldUsd, 0.001);
        assert.equal(await trial.reserve(link), null);
        await trial.release(holds[0].id);
        assert.equal(await trial.deliveryAccess(link), "ready");
        const last = await trial.reserve(link);
        assert.ok(last);
        assert.equal(await trial.deliveryAccess(link), "held");
        for (const hold of [...holds.slice(1), last]) {
          await trial.settle(hold.id, { id: "gen-" + hold.id, tokens: 100, cost: 0.001 });
        }
        // The outstanding trial holds and payment buffer cannot restore paid access.
        assert.equal(await trial.deliveryAccess(link), "denied");
        const rollback = new URL(
          "../../../../../core/src/modules/database/migrations/0191_social_telegram_ai_access.down.sql",
          import.meta.url,
        );
        await assert.rejects(
          admin.query(await readFile(rollback, "utf8")),
          /Preserve existing Telegram/,
        );
      },
    );
  },
);

test(
  "each invited friend has an independent $10 ceiling, including concurrent holds and funding fees",
  { skip },
  async (t) => {
    const db = await freshTestDatabase();
    const admin = createPool(db.url);
    const pool = createPool(urlAs(db.url, "blast_web"));
    t.after(async () => {
      await Promise.all([pool.end(), admin.end()]);
      await db.drop();
    });
    const pairing = createTelegramStore(pool, "101");
    async function connect(sender: string, digit: string) {
      const account = randomUUID();
      const address = "0x" + digit.repeat(64);
      const did = "did:privy:test" + digit;
      await admin.query(
        "INSERT INTO social_accounts(account_id,privy_did,callsign) VALUES ($1,$2,$3)",
        [account, did, "friend_" + digit],
      );
      await admin.query("INSERT INTO presale_embedded_wallets(privy_did,address) VALUES ($1,$2)", [
        did,
        address,
      ]);
      const challenge = await pairing.start(account, address);
      const code = await pairing.issueCode(challenge, sender);
      assert.ok(code && (await pairing.confirm(account, address, challenge, code)));
      const link = await pairing.bySender(sender);
      assert.ok(link);
      return link;
    }
    const alice = await connect("123", "1");
    const bob = await connect("456", "2");
    const closed = createTrialStore(pool, "101");
    assert.equal((await closed.activate(alice)).plan, "invite");
    assert.equal((await admin.query("SELECT 1 FROM social_telegram_ai_access")).rowCount, 0);
    const ids = trialInvites("123, 456");
    const trial = createTrialStore(pool, "101", ids);
    await trial.activate(alice);
    await trial.activate(bob);
    assert.equal(await closed.reserve(alice), null);
    const first = await trial.reserve(alice);
    assert.ok(first);
    // Artificially expensive receipt isolates the dollar limit from the token limit.
    // $9.478 * 1.055 fits, $9.479 * 1.055 does not.
    await admin.query(
      "INSERT INTO social_telegram_ai_usage (reservation_id,generation_id,tokens,cost_usd) VALUES ($1,'gen-near-limit',500,9.477)",
      [first.id],
    );
    const workers = Array.from({ length: 8 }, () => createTrialStore(pool, "101", ids));
    const attempts = await Promise.all(workers.map((worker) => worker.reserve(alice)));
    const holds = attempts.filter((hold) => hold !== null);
    assert.equal(holds.length, 1);
    assert.equal((await trial.status(alice)).plan, "budget");
    assert.equal(await trial.canUse(alice), false);
    assert.equal(await trial.deliveryAccess(alice), "held");
    assert.equal(await closed.deliveryAccess(alice), "denied");
    assert.equal((await trial.status(bob)).remaining, 100_000);
    assert.ok(await trial.reserve(bob));
    await trial.release(holds[0].id);
    assert.equal(await trial.deliveryAccess(alice), "ready");
    const last = await trial.reserve(alice);
    assert.ok(last);
    await trial.settle(last.id, { id: "gen-final", tokens: 300, cost: 0.001 });
    assert.equal(await trial.reserve(alice), null);
    assert.equal((await trial.activate(alice)).plan, "budget");
    assert.equal(await trial.deliveryAccess(alice), "denied");
    assert.equal(await trial.canUse(bob), true);
  },
);
