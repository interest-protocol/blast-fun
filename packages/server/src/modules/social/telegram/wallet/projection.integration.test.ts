import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../../core/test/fixtures/modules/database/template.ts";
import { createTelegramStore } from "../store.ts";
import { createWalletProjection, createWalletProjectionReader } from "./projection.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL
  ? false
  : "MISSION_CONTROL_TEST_DATABASE_URL is not set";

test("Telegram paper wallet verification as blast_web", { skip }, async (t) => {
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
    "INSERT INTO social_accounts(account_id,privy_did,callsign) VALUES ($1,$2,'telegram_alice')",
    [account, did],
  );
  await admin.query(
    "INSERT INTO presale_embedded_wallets(privy_did,address) VALUES ($1,$2),('did:privy:bob',$3)",
    [did, main, other],
  );
  const pairing = createTelegramStore(pool, "101");
  const writer = createWalletProjection(pool, "101");
  const reader = createWalletProjectionReader(pool, "101");
  const foreign = createWalletProjection(pool, "102");
  async function connect() {
    const challenge = await pairing.start(account, main);
    const code = await pairing.issueCode(challenge, "12345");
    assert.ok(code && (await pairing.confirm(account, main, challenge, code)));
    const link = await pairing.bySender("12345");
    assert.ok(link);
    return link;
  }
  const link = await connect();
  async function refresh(grant: typeof link, subject: string, address: string) {
    const publish = await writer.begin(grant);
    return publish ? publish(subject, address) : false;
  }

  await t.test(
    "only the exact active grant can read, refresh or clear a separate verified address",
    async () => {
      assert.deepEqual(Object.keys(reader), ["address"]);
      assert.equal(await reader.address(link), null);
      assert.ok(await refresh(link, did, ai));
      assert.equal(await reader.address(link), ai);
      assert.equal(await foreign.address(link), null);
      assert.equal(await foreign.begin(link), null);
      for (const spoof of [
        { grantId: randomUUID() },
        { accountId: randomUUID() },
        { telegramId: "9999" },
        { address: other },
      ]) {
        const forged = { ...link, ...spoof };
        assert.equal(await reader.address(forged), null);
        assert.equal(await writer.begin(forged), null);
      }
      assert.equal(await reader.address(link), ai);
      for (const address of [main, other, "invalid"]) {
        assert.equal(await refresh(link, did, address), false);
        assert.equal(await reader.address(link), null);
      }
      assert.equal(await refresh(link, "did:privy:bob", ai), false);
      assert.ok(await refresh(link, did, ai));
      assert.ok(await writer.begin(link));
      assert.equal(await reader.address(link), null);
    },
  );

  await t.test("only the latest started verification can publish, even if it fails", async () => {
    assert.ok(await refresh(link, did, ai));
    const slow = await writer.begin(link);
    assert.ok(slow);
    assert.equal(await reader.address(link), null);
    const failed = await createWalletProjection(pool, "101").begin(link);
    assert.ok(failed);
    assert.equal(await failed("did:privy:bob", ai), false);
    assert.equal(await slow(did, ai), false);
    assert.equal(await reader.address(link), null);

    const latest = await writer.begin(link);
    assert.ok(latest);
    assert.ok(await latest(did, ai));
    assert.equal(await slow(did, ai), false);
    assert.equal(await latest(did, ai), false);
    assert.equal(await reader.address(link), ai);
  });

  await t.test(
    "a stale or future verification fails closed and only a fresh API write renews it",
    async () => {
      assert.ok(await refresh(link, did, ai));
      await assert.rejects(
        pool.query("UPDATE social_telegram_wallet_projection SET verified_at=now()"),
        { code: "42501" },
      );
      await assert.rejects(
        pool.query("INSERT INTO social_telegram_wallet_projection (verified_at) VALUES (now())"),
        { code: "42501" },
      );
      await assert.rejects(
        pool.query("UPDATE social_telegram_wallet_projection SET generation=gen_random_uuid()"),
        { code: "42501" },
      );
      for (const offset of ["-5 minutes", "1 minute"]) {
        const skew = () =>
          admin.query(
            "UPDATE social_telegram_wallet_projection SET verified_at = now() + $1::interval WHERE grant_id=$2",
            [offset, link.grantId],
          );
        await skew();
        assert.equal(await reader.address(link), null);
        const delayed = await writer.begin(link);
        assert.ok(delayed);
        await skew();
        assert.equal(await delayed(did, ai), false);
        assert.equal(await reader.address(link), null);
        assert.ok(await refresh(link, did, ai));
        assert.equal(await reader.address(link), ai);
      }
    },
  );

  await t.test(
    "recheck the wallet mapping, unique DID and primary membership at every read",
    async () => {
      await admin.query(
        "UPDATE social_telegram_wallet_projection SET owner_hash = sha256(convert_to('did:privy:bob','UTF8'))",
      );
      assert.equal(await reader.address(link), null);
      assert.ok(await refresh(link, did, ai));
      await admin.query(
        "INSERT INTO presale_embedded_wallets(privy_did,address) VALUES ('did:privy:shadow',$1)",
        [main],
      );
      assert.equal(await reader.address(link), null);
      assert.equal(await refresh(link, did, ai), false);
      await admin.query("DELETE FROM presale_embedded_wallets WHERE privy_did='did:privy:shadow'");
      assert.ok(await refresh(link, did, ai));
      await admin.query(
        "INSERT INTO presale_embedded_wallets(privy_did,address) VALUES ('did:privy:shadow',$1)",
        [ai],
      );
      assert.equal(await reader.address(link), null);
      await admin.query("DELETE FROM presale_embedded_wallets WHERE privy_did='did:privy:shadow'");
      await admin.query("DELETE FROM presale_embedded_wallets WHERE privy_did=$1", [did]);
      assert.equal(await reader.address(link), null);
      assert.equal(await refresh(link, did, ai), false);
      await admin.query("INSERT INTO presale_embedded_wallets(privy_did,address) VALUES ($1,$2)", [
        did,
        main,
      ]);
    },
  );

  await t.test(
    "disconnect cascades and stale API responses cannot change a new grant",
    async () => {
      assert.ok(await refresh(link, did, ai));
      const delayed = await writer.begin(link);
      assert.ok(delayed);
      assert.ok(await pairing.revoke(link.grantId));
      assert.equal(
        (await admin.query("SELECT 1 FROM social_telegram_wallet_projection")).rowCount,
        0,
      );
      const fresh = await connect();
      assert.equal(await reader.address(fresh), null);
      assert.ok(await refresh(fresh, did, ai));
      assert.equal(await writer.begin(link), null);
      assert.equal(await delayed(did, ai), false);
      assert.equal(await reader.address(link), null);
      assert.equal(await reader.address(fresh), ai);
    },
  );
});
