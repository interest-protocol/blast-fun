import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../../core/test/fixtures/modules/database/template.ts";
import { createTelegramStore, type TelegramLink } from "../store.ts";
import { createWalletProjection } from "./projection.ts";
import { createWalletRefresh } from "./refresh.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL
  ? false
  : "MISSION_CONTROL_TEST_DATABASE_URL is not set";

test("Telegram wallet refresh as blast_web", { skip }, async (t) => {
  const db = await freshTestDatabase();
  const admin = createPool(db.url);
  const pool = createPool(urlAs(db.url, "blast_web"));
  t.after(async () => {
    await Promise.all([pool.end(), admin.end()]);
    await db.drop();
  });
  const account = randomUUID();
  const did = "did:privy:alice";
  const main = "0x" + "1".repeat(64);
  const ai = "0x" + "2".repeat(64);
  const other = "0x" + "3".repeat(64);
  await admin.query(
    "INSERT INTO social_accounts(account_id,privy_did,callsign) VALUES ($1,$2,'refresh_alice')",
    [account, did],
  );
  await admin.query("INSERT INTO presale_embedded_wallets(privy_did,address) VALUES ($1,$2)", [
    did,
    main,
  ]);
  const pairing = createTelegramStore(pool, "101");
  const web = createWalletProjection(pool, "101");
  const queue = createWalletRefresh(pool, "101");
  const second = createWalletRefresh(pool, "101");
  const foreign = createWalletRefresh(pool, "102");
  const wallet = { address: ai, walletId: "paper" };
  const eligible = { canUse: async () => true, recover: async () => wallet };

  async function connect() {
    const challenge = await pairing.start(account, main);
    const code = await pairing.issueCode(challenge, "12345");
    assert.ok(code && (await pairing.confirm(account, main, challenge, code)));
    const result = await pairing.bySender("12345");
    assert.ok(result);
    return result;
  }
  const link = await connect();
  async function publish(grant: TelegramLink, address: string) {
    const write = await web.begin(grant);
    assert.ok(write && (await write(did, address)));
  }
  async function backdate() {
    await admin.query(
      "UPDATE social_telegram_wallet_projection SET verified_at = now() - interval '6 minutes' WHERE grant_id=$1",
      [link.grantId],
    );
    assert.equal(await web.address(link), null);
  }
  async function stale() {
    await publish(link, ai);
    await backdate();
  }

  await t.test("only an existing stale verification on this exact grant can queue", async () => {
    assert.equal(await queue.request(link), false);
    assert.ok(await web.begin(link));
    await backdate();
    assert.equal(await queue.request(link), false);
    await publish(link, ai);
    assert.equal(await queue.request(link), false);
    await stale();
    assert.equal(await foreign.request(link), false);
    for (const spoof of [
      { accountId: randomUUID() },
      { grantId: randomUUID() },
      { address: other },
      { telegramId: "999" },
    ]) {
      assert.equal(await queue.request({ ...link, ...spoof }), false);
    }
    const accepted = await Promise.all([queue.request(link), second.request(link)]);
    assert.equal(accepted.filter(Boolean).length, 1);
    const calls: string[][] = [];
    const tools = {
      canUse: async (grant: TelegramLink) => grant.grantId === link.grantId,
      recover: async (id: string, subject: string, address: string) => {
        calls.push([id, subject, address]);
        return wallet;
      },
    };
    await foreign.drain(tools, 1);
    assert.deepEqual(calls, []);
    await Promise.all([queue.drain(tools, 1), second.drain(tools, 1)]);
    await queue.drain(tools, 1);
    assert.deepEqual(calls, [[account, did, main]]);
    assert.equal(await web.address(link), ai);
    assert.equal(await queue.request(link), false);
  });

  const age = (seconds: number) =>
    admin.query(
      "UPDATE social_telegram_wallet_projection SET refresh_requested_at = now() - make_interval(secs => $2) WHERE grant_id=$1",
      [link.grantId, seconds],
    );

  await t.test("expired requests cannot run or bypass the longer cooldown", async () => {
    await stale();
    assert.ok(await queue.request(link));
    await age(11);
    let attempts = 0;
    await queue.drain(
      {
        ...eligible,
        recover: async () => {
          attempts++;
          return wallet;
        },
      },
      1,
    );
    assert.equal(attempts, 0);
    assert.equal(await queue.request(link), false);
    await age(31);
    assert.ok(await queue.request(link));
    await second.drain(
      {
        ...eligible,
        async recover() {
          await age(11);
          return wallet;
        },
      },
      1,
    );
    assert.equal(await web.address(link), null);
    await age(31);
    assert.ok(await queue.request(link));
    await second.drain(eligible, 1);
    assert.equal(await web.address(link), ai);
  });

  await t.test(
    "a slow worker cannot consume a replacement claim on the same generation",
    async () => {
      await stale();
      assert.ok(await queue.request(link));
      let replaced = false;
      await queue.drain(
        {
          ...eligible,
          async recover() {
            await age(31);
            assert.ok(await second.request(link));
            await second.drain(
              {
                ...eligible,
                async recover() {
                  replaced = true;
                  return null;
                },
              },
              1,
            );
            return wallet;
          },
        },
        1,
      );
      assert.ok(replaced);
      assert.equal(await web.address(link), null);
    },
  );

  await t.test("ineligible, unavailable or changed wallets remain stale", async () => {
    await stale();
    assert.ok(await queue.request(link));
    let attempts = 0;
    await queue.drain(
      {
        canUse: async () => false,
        recover: async () => {
          attempts++;
          return wallet;
        },
      },
      1,
    );
    assert.equal(attempts, 0);
    assert.equal(await web.address(link), null);
    await stale();
    assert.ok(await queue.request(link));
    let allowed = true;
    await queue.drain(
      {
        canUse: async () => allowed,
        async recover() {
          allowed = false;
          return wallet;
        },
      },
      1,
    );
    assert.equal(allowed, false);
    assert.equal(await web.address(link), null);
    for (const recover of [
      async () => null,
      async () => {
        throw new Error("offline");
      },
      async () => ({ ...wallet, address: main }),
      async () => ({ ...wallet, address: other }),
    ]) {
      await stale();
      assert.ok(await queue.request(link));
      await queue.drain({ ...eligible, recover }, 1);
      assert.equal(await web.address(link), null);
      assert.equal(await queue.request(link), false);
    }
  });

  await t.test(
    "a new web check fences a late worker, even if the web check never publishes",
    async () => {
      for (const completed of [false, true]) {
        await stale();
        assert.ok(await queue.request(link));
        let replaced = false;
        await queue.drain(
          {
            ...eligible,
            async recover() {
              if (completed) await publish(link, other);
              else assert.ok(await web.begin(link));
              replaced = true;
              return wallet;
            },
          },
          1,
        );
        assert.ok(replaced);
        assert.equal(await web.address(link), completed ? other : null);
      }
    },
  );

  await t.test(
    "a changed owner during recovery prevents renewal even after membership returns",
    async () => {
      await stale();
      assert.ok(await queue.request(link));
      await queue.drain(
        {
          ...eligible,
          async recover() {
            await admin.query(
              "UPDATE presale_embedded_wallets SET privy_did='did:privy:bob' WHERE address=$1",
              [main],
            );
            return wallet;
          },
        },
        1,
      );
      assert.equal(await queue.request(link), false);
      const restored = await admin.query(
        "UPDATE presale_embedded_wallets SET privy_did=$1 WHERE privy_did='did:privy:bob'",
        [did],
      );
      assert.equal(restored.rowCount, 1);
      assert.equal(await web.address(link), null);
    },
  );

  await t.test("a failed publication rolls back to the stale verification for retry", async () => {
    await stale();
    async function snapshot() {
      const result = await admin.query(
        `SELECT generation, address, owner_hash, verified_at::text
         FROM social_telegram_wallet_projection WHERE grant_id = $1`,
        [link.grantId],
      );
      return result.rows;
    }
    const before = await snapshot();
    assert.equal(before[0].address, ai);
    assert.ok(await queue.request(link));
    await admin.query(`
      CREATE FUNCTION suppress_wallet_publication() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RETURN NULL; END; $$;
      CREATE TRIGGER suppress_publication BEFORE UPDATE OF owner_hash, address
      ON social_telegram_wallet_projection FOR EACH ROW EXECUTE FUNCTION suppress_wallet_publication()
    `);
    try {
      let recovered = false;
      await queue.drain(
        {
          ...eligible,
          async recover() {
            recovered = true;
            return wallet;
          },
        },
        1,
      );
      assert.ok(recovered);
      assert.deepEqual(await snapshot(), before);
      assert.equal(await web.address(link), null);
      assert.equal(await queue.request(link), false);
    } finally {
      await admin.query(`
        DROP TRIGGER suppress_publication ON social_telegram_wallet_projection;
        DROP FUNCTION suppress_wallet_publication()
      `);
    }
    await age(31);
    assert.ok(await queue.request(link));
    await second.drain(eligible, 1);
    assert.equal(await web.address(link), ai);
  });

  await t.test("disconnect and relink fence a worker already in the provider call", async () => {
    await stale();
    assert.ok(await queue.request(link));
    await queue.drain(
      {
        ...eligible,
        async recover() {
          assert.ok(await pairing.revoke(link.grantId));
          await publish(await connect(), other);
          return wallet;
        },
      },
      1,
    );
    const fresh = await pairing.bySender(link.telegramId);
    assert.ok(fresh && fresh.grantId !== link.grantId);
    assert.equal(await web.address(fresh), other);
    assert.equal(await queue.request(link), false);
    assert.equal(await web.address(link), null);
  });
});
