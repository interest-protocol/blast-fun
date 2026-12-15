import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { toBase58 } from "@mysten/sui/utils";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import type { AutoConfig } from "./auto-config.ts";
import type { OwnerBuyIntent } from "./owner-buy.ts";
import { createOwnerBuyStore } from "./owner-store.ts";
import { createTelegramStore, type TelegramLink } from "./store.ts";
import { createWalletProjection } from "./wallet/projection.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL
  ? false
  : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const hash = (value: string) => createHash("sha256").update(value).digest();

test("only a recurring Telegram grant can claim distinct orders as blast_web", { skip }, async (t) => {
  const db = await freshTestDatabase();
  const admin = createPool(db.url);
  const pool = createPool(urlAs(db.url, "blast_web"));
  const peer = createPool(urlAs(db.url, "blast_web"));
  t.after(async () => {
    await Promise.all([peer.end(), pool.end(), admin.end()]);
    await db.drop();
  });

  const account = randomUUID();
  const did = "did:privy:owner";
  const main = "0x" + "1".repeat(64);
  const wallet = "0x" + "2".repeat(64);
  const target = { launchId: "0x" + "3".repeat(64), coinType: "0x" + "4".repeat(64) + "::token::TEST" };
  const bot = "101";
  const config = { clientId: bot, botUsername: "ExampleBot", ownerAccountId: account, ownerDid: did, ownerBuy: target };
  await admin.query("INSERT INTO social_accounts(account_id,privy_did,callsign) VALUES ($1,$2,'test_owner')", [account, did]);
  await admin.query("INSERT INTO presale_embedded_wallets(privy_did,address) VALUES ($1,$2)", [did, main]);
  const pairing = createTelegramStore(pool, bot);
  async function connect() {
    const challenge = await pairing.start(account, main);
    const code = await pairing.issueCode(challenge, "12345");
    assert.ok(code && await pairing.confirm(account, main, challenge, code));
    const link = await pairing.bySender("12345");
    assert.ok(link);
    const publish = await createWalletProjection(pool, bot).begin(link);
    assert.ok(publish && await publish(did, wallet));
    return link;
  }

  const terms = { maxAmount: "2.5", maxFeeBps: 175, slippageBps: 40, gasBudgetMist: "42000000" };
  const recurring = { ...terms, repeat: true } as const;
  const expiry = Math.floor(Date.now() / 1000) * 1000 + 600_000;
  function enrollment(link: TelegramLink, repeat: boolean): AutoConfig {
    return {
      ...target, terms: repeat ? recurring : terms, address: wallet, expiresAtMs: expiry,
      signerId: "user-signer", policyId: repeat ? "recurring" : "single",
      signerKeyHash: hash("owner-key").toString("hex"), grantHash: hash(link.grantId).toString("hex"),
    };
  }
  function intent(id: string, repeat: boolean): OwnerBuyIntent {
    return {
      ...target, id, terms: repeat ? recurring : terms, approved: true, walletAddress: wallet,
      walletId: "wallet", mainAddress: main, slippageBps: terms.slippageBps,
      amount: "1.25", output: "100", minimum: "99.6", expiresAtMs: Date.now() + 45_000,
    };
  }

  const link = await connect();
  const single = createOwnerBuyStore(pool, bot, config, enrollment(link, false));
  const auto = createOwnerBuyStore(pool, bot, config, enrollment(link, true));
  const worker = createOwnerBuyStore(peer, bot, config, enrollment(link, true));
  const web = createOwnerBuyStore(peer, bot, config);
  const first = await single.requestForAuto(link, 1, wallet);
  assert.ok(first);
  const original = intent(first.id, false);
  const originalDigest = toBase58(hash(first.id));
  assert.equal(await single.prepare(link, original, originalDigest), true);
  assert.equal(await auto.claim(link, first.id, originalDigest, expiry), false);
  assert.equal(await single.claim(link, first.id, originalDigest, expiry), true);
  assert.equal(await single.canRequestAuto(link), false);
  assert.equal(await single.requestForAuto(link, 2, wallet), null);
  assert.equal(await web.request(link, 2), false);
  assert.equal(await auto.canRequestAuto(link), true);

  const abandoned = await auto.requestForAuto(link, 2, wallet);
  assert.ok(abandoned);
  const unusedDigest = toBase58(hash(abandoned.id));
  assert.equal(await auto.prepare(link, intent(abandoned.id, true), unusedDigest), true);
  assert.equal(await web.prepared(link, abandoned.id), null);

  const attempts = await Promise.all([auto, worker].map((store) => store.requestForAuto(link, 3, wallet)));
  const next = attempts.find((request) => request !== null);
  assert.ok(next);
  assert.equal(attempts.filter(Boolean).length, 1);
  assert.equal(await worker.claim(link, abandoned.id, unusedDigest, expiry), false);
  const order = intent(next.id, true);
  const digest = toBase58(hash(next.id));
  assert.equal(await auto.prepare(link, order, originalDigest), false);
  assert.equal(await auto.prepare(link, order, unusedDigest), false);
  assert.equal(await auto.prepare(link, { ...order, terms }, digest), false);
  assert.equal(await auto.prepare(link, order, digest), true);
  assert.deepEqual(await worker.prepared(link, next.id), { intent: order, digest });
  const claims = await Promise.all([auto, worker].map((store) => store.claim(link, next.id, digest, expiry)));
  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal(await worker.claim(link, next.id, digest, expiry), false);
  assert.equal(await worker.prepared(link, next.id), null);

  const last = await worker.requestForAuto(link, 4, wallet);
  assert.ok(last);
  const lastOrder = intent(last.id, true);
  const lastDigest = toBase58(hash(last.id));
  assert.equal(await worker.prepare(link, lastOrder, lastDigest), true);
  assert.equal(await worker.claim(link, last.id, lastDigest, expiry), true);
  assert.equal(await web.submittedDigest(link), lastDigest);
  assert.equal(await web.receipt(link, unusedDigest), null);
  assert.deepEqual((await web.receipt(link, originalDigest))?.intent, original);
  assert.deepEqual((await web.receipt(link, digest))?.intent, order);
  assert.deepEqual((await web.receipt(link, lastDigest))?.intent, lastOrder);
  const ledger = await pool.query(
    "SELECT digest, repeat_order FROM social_telegram_owner_buy WHERE account_id=$1 AND phase='submitted' ORDER BY created_at",
    [account],
  );
  assert.deepEqual(ledger.rows, [
    { digest: originalDigest, repeat_order: false },
    { digest, repeat_order: true },
    { digest: lastDigest, repeat_order: true },
  ]);
  await assert.rejects(pool.query("INSERT INTO social_telegram_owner_buy (repeat_order) VALUES (true)"), { code: "42501" });

  const pending = await auto.requestForAuto(link, 5, wallet);
  assert.ok(pending);
  const pendingDigest = toBase58(hash(pending.id));
  assert.equal(await auto.prepare(link, intent(pending.id, true), pendingDigest), true);
  assert.ok(await pairing.revoke(link.grantId));
  const fresh = await connect();
  const renewed = createOwnerBuyStore(pool, bot, config, enrollment(fresh, true));
  assert.equal(await auto.claim(link, pending.id, pendingDigest, expiry), false);
  assert.equal(await renewed.claim(fresh, pending.id, pendingDigest, expiry), false);
  assert.equal(await auto.canRequestAuto(fresh), false);
  assert.equal(await renewed.requestForAuto(fresh, 5, wallet), null);
  assert.equal(await web.receipt(link, digest), null);
  assert.equal(await web.submittedDigest(fresh), null);
  assert.equal(await web.receipt(fresh, lastDigest), null);
});
