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

  await t.test(
    "only the exact active grant can read, refresh or clear a separate verified address",
    async () => {
      assert.deepEqual(Object.keys(reader), ["address"]);
      assert.equal(await reader.address(link), null);
      assert.ok(await writer.remember(link, did, ai));
      assert.equal(await reader.address(link), ai);
      assert.equal(await foreign.address(link), null);
      assert.equal(await foreign.clear(link), false);
      assert.equal(await foreign.remember(link, did, ai), false);
      for (const spoof of [
        { grantId: randomUUID() },
        { accountId: randomUUID() },
        { telegramId: "9999" },
        { address: other },
      ]) {
        const forged = { ...link, ...spoof };
        assert.equal(await reader.address(forged), null);
        assert.equal(await writer.clear(forged), false);
        assert.equal(await writer.remember(forged, did, ai), false);
      }
      assert.equal(await reader.address(link), ai);
      for (const address of [main, other, "invalid"]) {
        assert.equal(await writer.remember(link, did, address), false);
        assert.equal(await reader.address(link), null);
      }
      assert.equal(await writer.remember(link, "did:privy:bob", ai), false);
      assert.ok(await writer.remember(link, did, ai));
      assert.ok(await writer.clear(link));
      assert.equal(await reader.address(link), null);
    },
  );

  await t.test(
    "a stale or future verification fails closed and only a fresh API write renews it",
    async () => {
      assert.ok(await writer.remember(link, did, ai));
      await assert.rejects(
        pool.query("UPDATE social_telegram_wallet_projection SET verified_at=now()"),
        { code: "42501" },
      );
      await assert.rejects(
        pool.query("INSERT INTO social_telegram_wallet_projection (verified_at) VALUES (now())"),
        { code: "42501" },
      );
      for (const offset of ["-5 minutes", "1 minute"]) {
        await admin.query(
          "UPDATE social_telegram_wallet_projection SET verified_at = now() + $1::interval WHERE grant_id=$2",
          [offset, link.grantId],
        );
        assert.equal(await reader.address(link), null);
        assert.ok(await writer.remember(link, did, ai));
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
      assert.ok(await writer.remember(link, did, ai));
      await admin.query(
        "INSERT INTO presale_embedded_wallets(privy_did,address) VALUES ('did:privy:shadow',$1)",
        [main],
      );
      assert.equal(await reader.address(link), null);
      assert.equal(await writer.remember(link, did, ai), false);
      await admin.query("DELETE FROM presale_embedded_wallets WHERE privy_did='did:privy:shadow'");
      assert.ok(await writer.remember(link, did, ai));
      await admin.query(
        "INSERT INTO presale_embedded_wallets(privy_did,address) VALUES ('did:privy:shadow',$1)",
        [ai],
      );
      assert.equal(await reader.address(link), null);
      await admin.query("DELETE FROM presale_embedded_wallets WHERE privy_did='did:privy:shadow'");
      await admin.query("DELETE FROM presale_embedded_wallets WHERE privy_did=$1", [did]);
      assert.equal(await reader.address(link), null);
      assert.equal(await writer.remember(link, did, ai), false);
      await admin.query("INSERT INTO presale_embedded_wallets(privy_did,address) VALUES ($1,$2)", [
        did,
        main,
      ]);
    },
  );

  await t.test(
    "disconnect cascades and stale API responses cannot change a new grant",
    async () => {
      assert.ok(await writer.remember(link, did, ai));
      assert.ok(await pairing.revoke(link.grantId));
      assert.equal(
        (await admin.query("SELECT 1 FROM social_telegram_wallet_projection")).rowCount,
        0,
      );
      const fresh = await connect();
      assert.equal(await reader.address(fresh), null);
      assert.ok(await writer.remember(fresh, did, ai));
      assert.equal(await writer.clear(link), false);
      assert.equal(await writer.remember(link, did, ai), false);
      assert.equal(await reader.address(link), null);
      assert.equal(await reader.address(fresh), ai);
    },
  );
});
