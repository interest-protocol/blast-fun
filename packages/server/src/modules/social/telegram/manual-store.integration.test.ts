import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { createManualStore, type OrderInput } from "./manual-store.ts";
import { createTelegramStore, type TelegramLink } from "./store.ts";
import { createWalletProjection } from "./wallet/projection.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL
  ? false
  : "MISSION_CONTROL_TEST_DATABASE_URL is not set";

test(
  "Telegram manual trades as blast_web on a disposable migrated database",
  { skip },
  async (t) => {
    const db = await freshTestDatabase();
    const admin = createPool(db.url);
    const pool = createPool(urlAs(db.url, "blast_web"));
    t.after(async () => {
      await Promise.all([pool.end(), admin.end()]);
      await db.drop();
    });
    const a = randomUUID();
    const b = randomUUID();
    const main = { walletId: "main", address: "0x" + "1".repeat(64) };
    const second = { walletId: "second", address: "0x" + "2".repeat(64) };
    const other = { walletId: "other", address: "0x" + "3".repeat(64) };
    const quote: OrderInput = {
      mode: "live",
      walletAddress: main.address,
      coinType: "0x" + "5".repeat(64) + "::tele::TELE",
      slippageBps: 100,
      walletId: main.walletId,
      side: "buy",
      launchId: "0x" + "4".repeat(64),
      symbol: "TELE",
      amount: "0.1",
      minimum: "1.1234567890123456789",
      output: "1.1234567890123456790",
    };
    await admin.query(
      `INSERT INTO social_accounts (account_id, privy_did, callsign)
    VALUES ($1, 'did:privy:alice', 'telegram_alice'), ($2, 'did:privy:bob', 'telegram_bob')`,
      [a, b],
    );
    await admin.query(
      `INSERT INTO presale_embedded_wallets (privy_did, address)
    VALUES ('did:privy:alice', $1), ('did:privy:bob', $2)`,
      [main.address, other.address],
    );
    const pairing = createTelegramStore(pool, "101");
    const store = createManualStore(pool, "101");
    const foreign = createManualStore(pool, "102");

    async function connect(account = a, address = main.address, sender = "3311111111111111") {
      const challenge = await pairing.start(account, address);
      const code = await pairing.issueCode(challenge, sender);
      assert.ok(code && (await pairing.confirm(account, address, challenge, code)));
      const link = await pairing.bySender(sender);
      assert.ok(link);
      return link;
    }

    async function open(link: TelegramLink, input = quote) {
      const order = await store.create(link, input, randomUUID());
      assert.ok(order);
      return order;
    }

    const settlement = {
      output: "1.25",
      checkpoint: "355844240",
      eventIndex: 0,
    };
    function proof(digest: string) {
      return {
        status: "confirmed",
        digest,
        receipt: {
          address: main.address,
          side: quote.side,
          launchId: quote.launchId,
          coinType: quote.coinType,
          amount: "0.10",
          ...settlement,
        },
      } as const;
    }

    const alice = await connect();
    const bob = await connect(b, other.address, "1234");
    const migration = (direction: "up" | "down", name = "0197_social_telegram_settlement") =>
      readFile(
        new URL(
          "../../../../../core/src/modules/database/migrations/" + name + "." +
            direction +
            ".sql",
          import.meta.url,
        ),
        "utf8",
      );

    const binding = "0199_social_telegram_paper_wallet";
    await t.test("empty settlement and paper schemas roll back and reapply", async () => {
      await admin.query(await migration("down", binding));
      await admin.query(await migration("down", "0198_social_telegram_receipts"));
      await admin.query(await migration("down"));
      assert.deepEqual(await store.pending(), []);
      await admin.query(await migration("up"));
      await admin.query(await migration("up", "0198_social_telegram_receipts"));
      await admin.query(await migration("up", binding));
    });

    await t.test(
      "opt-in is explicit for each existing wallet, scoped to the live grant",
      async () => {
        assert.equal(await store.ownerDid(alice), "did:privy:alice");
        assert.equal(await store.ownerDid(bob), "did:privy:bob");
        assert.equal(await foreign.ownerDid(alice), null);
        assert.equal(await store.ownerDid({ ...alice, address: bob.address }), null);
        assert.equal(await store.create(alice, quote, randomUUID()), null);
        assert.equal(await store.enable({ ...alice, telegramId: bob.telegramId }, main), false);
        assert.equal(await foreign.enable(alice, main), false);
        assert.equal(await store.enable(alice, second), true);
        assert.equal(await store.enable(alice, main), true);
        assert.equal(await store.enable(alice, main), true);
        assert.equal(await store.enable(alice, { ...main, address: other.address }), false);
        assert.equal(await store.enable(bob, main), false);
        assert.equal(await store.enable(bob, other), true);
        assert.deepEqual(await store.wallets(alice), [main, second]);
        assert.deepEqual(await store.wallet(alice, second.walletId), second);
        assert.equal(await store.wallet(bob, main.walletId), null);
        assert.equal(await store.disable(bob, main.walletId), false);
        assert.equal(await store.create(bob, quote, randomUUID()), null);
        assert.equal(await store.create(alice, { ...quote, amount: "1e2" }, randomUUID()), null);
        assert.equal(await store.create(alice, { ...quote, minimum: "0" }, randomUUID()), null);
        assert.equal(
          await store.create(alice, { ...quote, minimum: "1.1234567890123456791" }, randomUUID()),
          null,
        );
      },
    );

    await t.test(
      "buttons are one-use, bound to grant and wallet activation, and expire in the database",
      async () => {
        const order = await open(alice);
        assert.deepEqual(order, {
          ...quote,
          status: "open",
          digest: null,
          id: order.id,
          expiresAtMs: order.expiresAtMs,
        });
        const row = await admin.query(
          "SELECT extract(epoch FROM expires_at - created_at)::int AS ttl FROM social_telegram_orders WHERE id = $1",
          [order.id],
        );
        assert.equal(row.rows[0].ttl, 60);
        assert.equal(await store.canSubmit(alice, order), false);
        assert.equal(await store.cancel(bob, order.id), false);
        assert.equal(await store.claim(bob, order.id), null);
        assert.equal(await store.claim({ ...alice, telegramId: bob.telegramId }, order.id), null);
        assert.equal(await foreign.claim(alice, order.id), null);
        assert.equal(await store.claim(alice, "malformed"), null);
        assert.equal(await store.failSigning(order.id), false);
        assert.equal(await store.cancel(alice, order.id), true);
        assert.equal(await store.cancel(alice, order.id), false);
        assert.equal(await store.claim(alice, order.id), null);
        const expired = await open(alice);
        await admin.query("UPDATE social_telegram_orders SET expires_at = now() WHERE id = $1", [
          expired.id,
        ]);
        assert.equal(await store.claim(alice, expired.id), null);
        const stale = await open(alice);
        assert.equal(await store.disable(alice, main.walletId), true);
        assert.equal(await store.enable(alice, main), true);
        assert.equal(await store.claim(alice, stale.id), null);
        await assert.rejects(
          pool.query("UPDATE social_telegram_orders SET amount = '2' WHERE id = $1", [stale.id]),
          { code: "42501" },
        );
        await assert.rejects(
          pool.query("INSERT INTO social_telegram_orders (expires_at) VALUES ('infinity')"),
          { code: "42501" },
        );
        await assert.rejects(
          pool.query(
            "INSERT INTO social_telegram_wallets (activation_id) VALUES (gen_random_uuid())",
          ),
          { code: "42501" },
        );
      },
    );

    await t.test(
      "simultaneous confirmations only sign once and pending outcomes block that wallet",
      async () => {
        const first = await open(alice);
        const next = await open(alice);
        const sell = await open(alice, {
          ...quote,
          side: "sell",
          walletId: second.walletId,
          walletAddress: second.address,
        });
        const attempts = await Promise.all(
          [first, first, next].map((order) => store.claim(alice, order.id)),
        );
        const [claimed] = attempts.filter((order) => order !== null);
        assert.equal(attempts.filter(Boolean).length, 1);
        assert.equal(claimed.status, "signing");
        assert.equal(await store.cancel(alice, claimed.id), false);
        assert.equal(await store.canSubmit(alice, claimed), true);
        assert.equal(await store.canSubmit(bob, claimed), false);
        const signingSell = await store.claim(alice, sell.id);
        assert.ok(signingSell);
        await admin.query("UPDATE social_telegram_orders SET expires_at = now() WHERE id = $1", [
          sell.id,
        ]);
        assert.equal(await store.canSubmit(alice, signingSell), false);
        assert.equal(await store.failSigning(sell.id), true);
        const digest = "A".repeat(44);
        assert.equal(await foreign.persist(alice, claimed, digest), false);
        assert.equal(await store.persist(bob, claimed, digest), false);
        assert.equal(await store.persist(alice, claimed, "invalid"), false);
        assert.equal(await store.persist(alice, signingSell, digest), false);
        assert.equal(await store.settle(claimed, proof(digest)), false);
        for (const input of [
          { amount: "0.2" },
          { minimum: "1" },
          { walletAddress: second.address },
          { coinType: "0x" + "9".repeat(64) + "::tele::TELE" },
          { limitPrice: "1" },
          { slippageBps: 1 },
          { expiresAtMs: claimed.expiresAtMs + 1 },
        ]) {
          const tampered = { ...claimed, ...input };
          assert.equal(await store.canSubmit(alice, tampered), false);
          assert.equal(await store.persist(alice, tampered, digest), false);
        }
        const submissions = await Promise.all(
          [store, createManualStore(pool, "101")].map((s) => s.persist(alice, claimed, digest)),
        );
        assert.equal(submissions.filter(Boolean).length, 1);
        assert.equal(await store.canSubmit(alice, claimed), false);
        assert.equal(await store.canSubmit(alice, claimed, "B".repeat(44)), false);
        assert.equal(await store.canSubmit(alice, claimed, digest), true);
        assert.equal(await store.failSigning(claimed.id), false);
        assert.deepEqual(await store.pending(), [{ ...claimed, status: "submitted", digest }]);
        assert.deepEqual(await store.pending(claimed.id), []);
        assert.deepEqual(await foreign.pending(), []);
        const blocked = claimed.id === first.id ? next : first;
        assert.equal(await store.claim(alice, blocked.id), null);
        const [submitted] = await store.pending();
        const fill = proof(digest);
        assert.equal(await store.settle(submitted, proof("B".repeat(44))), false);
        assert.equal(await store.settle(submitted, { status: "submitted", digest }), false);
        assert.equal(await foreign.settle(submitted, fill), false);
        assert.equal(await store.settle({ ...submitted, minimum: "1" }, fill), false);
        for (const change of [
          { output: "1.1" },
          { checkpoint: "0" },
          { eventIndex: -1 },
          { address: second.address },
          { amount: "1" },
          { launchId: second.address },
          { coinType: "wrong" },
          { side: "sell" as const },
        ]) {
          assert.equal(
            await store.settle(submitted, {
              ...fill,
              receipt: { ...fill.receipt, ...change },
            }),
            false,
          );
        }
        await assert.rejects(
          pool.query("UPDATE social_telegram_orders SET status='confirmed' WHERE id=$1", [
            submitted.id,
          ]),
          { code: "23514" },
        );
        const settled = await Promise.all(
          [store, createManualStore(pool, "101")].map((s) => s.settle(submitted, fill)),
        );
        assert.equal(settled.filter(Boolean).length, 1);
        assert.equal(
          await store.settle(submitted, {
            status: "failed",
            digest,
            reason: "late",
            checkpoint: "355844240",
          }),
          false,
        );
        assert.equal(await store.failSigning(claimed.id), false);
        assert.equal(await store.canSubmit(alice, claimed), false);
        const signingBlocked = await store.claim(alice, blocked.id);
        assert.ok(signingBlocked);
        assert.equal(await store.persist(alice, signingBlocked, digest), false);
        assert.equal(await store.disable(alice, main.walletId), true);
        assert.equal(await store.enable(alice, main), true);
        assert.equal(await store.canSubmit(alice, signingBlocked), false);
        assert.equal(await store.failSigning(blocked.id), true);
        const receipts = await store.recent(alice);
        await assert.rejects(
          admin.query(await migration("down")),
          /Preserve verified Telegram receipts/,
        );
        assert.deepEqual(await store.recent(alice), receipts);
        assert.equal(receipts.length, 5);
        assert.equal(receipts[0].id, sell.id);
        assert.deepEqual(
          receipts.find((o) => o.id === claimed.id),
          { ...claimed, status: "confirmed", digest, settlement },
        );
        assert.deepEqual(await store.recent(bob), []);
        assert.deepEqual(await foreign.recent(alice), []);
      },
    );

    const ai = { walletId: "ai-" + alice.accountId, address: "0x" + "9".repeat(64) };
    const paper: OrderInput = {
      ...quote,
      mode: "paper",
      walletId: ai.walletId,
      walletAddress: ai.address,
      limitPrice: "0.1",
    };
    const projection = createWalletProjection(pool, "101");
    async function verifyWallet() {
      const publish = await projection.begin(alice);
      assert.ok(publish);
      assert.ok(await publish("did:privy:alice", ai.address));
    }

    await t.test("only a currently verified AI wallet can open a paper quote", async () => {
      assert.equal(await store.create(alice, paper, randomUUID()), null);
      assert.ok(await projection.begin(alice));
      assert.equal(await store.create(alice, paper, randomUUID()), null);
      await verifyWallet();
      for (const walletAddress of [second.address, other.address, "0x" + "7".repeat(64)]) {
        assert.equal(await store.create(alice, { ...paper, walletAddress }, randomUUID()), null);
      }
      await admin.query(
        "UPDATE social_telegram_wallet_projection SET verified_at=now()+interval '1 minute' WHERE grant_id=$1",
        [alice.grantId],
      );
      assert.equal(await store.create(alice, paper, randomUUID()), null);
    });

    await t.test("old paper quotes cannot inherit a verification on migration", async () => {
      await verifyWallet();
      const legacy = await open(alice, paper);
      await assert.rejects(
        admin.query(await migration("down", binding)),
        /Let pending Telegram paper/,
      );
      await assert.rejects(
        pool.query("UPDATE social_telegram_orders SET paper_wallet_generation=NULL WHERE id=$1", [
          legacy.id,
        ]),
        { code: "42501" },
      );
      await admin.query(
        "UPDATE social_telegram_orders SET paper_wallet_generation=NULL WHERE id=$1",
        [legacy.id],
      );
      assert.equal(await store.get(alice, legacy.id), null);
      assert.equal(await store.reviewPaper(alice, legacy.id), false);
      assert.ok(await store.cancel(alice, legacy.id));
    });

    await t.test(
      "same-address reverification invalidates old buttons, retries and in-flight results",
      async () => {
        await verifyWallet();
        const key = randomUUID();
        const pending = await store.create(alice, paper, key);
        assert.ok(pending);
        const reviewed = await open(alice, paper);
        const started = await open(alice, paper);
        assert.ok(await store.reviewPaper(alice, reviewed.id));
        assert.ok(await store.reviewPaper(alice, started.id));
        assert.ok(await store.claimPaper(alice, started.id));
        await verifyWallet();
        const restarted = createManualStore(pool, "101");
        assert.equal(await restarted.create(alice, paper, key), null);
        assert.equal(await restarted.get(alice, reviewed.id), null);
        assert.equal(await restarted.reviewPaper(alice, reviewed.id, "reviewed"), false);
        assert.equal(await restarted.reviewPaper(alice, pending.id), false);
        const fill = { checkpoint: "31234", output: "1.25" };
        assert.equal(await restarted.finishPaper(alice, started.id, "simulated", fill), false);
        assert.equal(await restarted.claimPaper(alice, reviewed.id), null);
        const finished = (await restarted.recent(alice)).find((o) => o.id === started.id);
        assert.ok(finished);
        assert.equal(finished.status, "failed");
        assert.equal(finished.simulation, undefined);
        const next = await open(alice, paper);
        assert.ok(await restarted.reviewPaper(alice, next.id));
        assert.ok(await restarted.claimPaper(alice, next.id));
        assert.ok(await restarted.finishPaper(alice, next.id, "simulated", fill));
      },
    );

    await t.test("expiry at any paper transition fails closed without storing a fill", async () => {
      await verifyWallet();
      const pending = await open(alice, paper);
      const reviewed = await open(alice, paper);
      const started = await open(alice, paper);
      assert.ok(await store.reviewPaper(alice, reviewed.id));
      assert.ok(await store.reviewPaper(alice, started.id));
      assert.ok(await store.claimPaper(alice, started.id));
      await admin.query(
        "UPDATE social_telegram_wallet_projection SET verified_at=now()-interval '5 minutes' WHERE grant_id=$1",
        [alice.grantId],
      );
      assert.equal(await store.create(alice, paper, randomUUID()), null);
      assert.equal(await store.reviewPaper(alice, pending.id), false);
      assert.equal(
        await store.finishPaper(alice, started.id, "simulated", { checkpoint: "51", output: "2" }),
        false,
      );
      assert.equal(await store.claimPaper(alice, reviewed.id), null);
      const history = await store.recent(alice);
      for (const id of [started.id, reviewed.id]) {
        const order = history.find((o) => o.id === id);
        assert.ok(order);
        assert.equal(order.status, "failed");
        assert.equal(order.simulation, undefined);
      }
    });

    await t.test(
      "paper reviews bind exact quote and grant, never create signer authority",
      async () => {
        await verifyWallet();
        const worker = createManualStore(pool, "101");
        assert.equal(await store.enable(alice, ai), false);
        assert.equal(await store.create(alice, paper, ""), null);
        for (const bad of [
          { walletAddress: alice.address },
          { walletId: main.walletId },
          { slippageBps: 0 },
          { slippageBps: 1001 },
          { limitPrice: "0" },
          { amount: "1.000000001" },
          { amount: "0.0000000001" },
          { symbol: "WRONG" },
          { coinType: "TELE" },
        ]) {
          assert.equal(await store.create(alice, { ...paper, ...bad }, randomUUID()), null);
        }
        assert.equal(await store.create(alice, { ...paper, mode: "live" }, randomUUID()), null);
        assert.equal(
          await store.create(alice, { ...quote, walletAddress: other.address }, randomUUID()),
          null,
        );
        const requestId = "tg:update:12345";
        const [order, replay] = await Promise.all(
          [store, worker].map((s) => s.create(alice, paper, requestId)),
        );
        assert.ok(order);
        assert.deepEqual(replay, order);
        assert.deepEqual(await store.get(alice, order.id), order);
        assert.equal(await store.get(bob, order.id), null);
        assert.equal(await store.create(alice, { ...paper, slippageBps: 50 }, requestId), null);
        assert.equal(await store.claim(alice, order.id), null);
        assert.equal(await store.claimPaper(alice, order.id), null);
        assert.equal(await store.reviewPaper(bob, order.id), false);
        const reviews = await Promise.all(
          [store, worker].map((s) => s.reviewPaper(alice, order.id)),
        );
        assert.equal(reviews.filter(Boolean).length, 1);
        assert.ok(await worker.reviewPaper(alice, order.id, "reviewed"));
        assert.deepEqual(await store.get(alice, order.id), {
          ...order,
          status: "reviewed",
        });
        assert.equal(await store.claimPaper(bob, order.id), null);
        const attempts = await Promise.all(
          [store, worker].map((s) => s.claimPaper(alice, order.id)),
        );
        assert.equal(attempts.filter(Boolean).length, 1);
        const claimed = attempts.find((o) => o !== null);
        assert.ok(claimed);
        assert.equal(claimed.status, "simulating");
        assert.equal(await store.get(alice, order.id), null);
        assert.equal(await store.create(alice, paper, requestId), null);
        assert.equal(await store.cancel(alice, order.id), false);
        assert.equal(
          await store.persist(
            alice,
            { ...claimed, mode: "live", status: "signing" },
            "D".repeat(44),
          ),
          false,
        );
        assert.equal(await store.failSigning(order.id), false);
        const simulation = { output: "1.2", checkpoint: "12345678901234567" };
        assert.equal(await store.finishPaper(bob, order.id, "simulated", simulation), false);
        assert.equal(await store.finishPaper(alice, order.id, "simulated"), false);
        assert.equal(
          await store.finishPaper(alice, order.id, "simulated", {
            ...simulation,
            output: "1.1234567890123456788",
          }),
          false,
        );
        assert.equal(await store.finishPaper(alice, order.id, "failed", simulation), false);
        const another = await open(alice, paper);
        assert.ok(await store.reviewPaper(alice, another.id));
        assert.equal(await worker.claimPaper(alice, another.id), null);
        await assert.rejects(
          pool.query("UPDATE social_telegram_orders SET mode='live' WHERE id=$1", [order.id]),
          { code: "42501" },
        );
        await assert.rejects(
          pool.query("UPDATE social_telegram_orders SET status='signing' WHERE id=$1", [order.id]),
          { code: "23514" },
        );
        await assert.rejects(
          pool.query("UPDATE social_telegram_orders SET digest=$2 WHERE id=$1", [
            order.id,
            "D".repeat(44),
          ]),
          { code: "23514" },
        );
        const finished = await Promise.all(
          [store, worker].map((s) => s.finishPaper(alice, order.id, "simulated", simulation)),
        );
        assert.equal(finished.filter(Boolean).length, 1);
        assert.deepEqual(
          (await store.recent(alice)).find((o) => o.id === order.id),
          { ...order, status: "simulated", digest: null, simulation },
        );
        assert.equal(await worker.claimPaper(alice, order.id), null);
        assert.deepEqual(await worker.pending(), []);
        assert.ok(await worker.claimPaper(alice, another.id));
        await admin.query("UPDATE social_telegram_orders SET expires_at=now() WHERE id=$1", [
          another.id,
        ]);
        assert.equal(await worker.finishPaper(alice, another.id, "simulated", simulation), false);
        const fresh = await open(alice, paper);
        assert.ok(await worker.reviewPaper(alice, fresh.id));
        assert.ok(await worker.claimPaper(alice, fresh.id));
        assert.ok(await worker.finishPaper(alice, fresh.id, "failed"));
        assert.deepEqual(
          (await store.recent(alice)).find((o) => o.id === another.id)?.status,
          "failed",
        );
      },
    );

    await t.test(
      "expired signing without a digest recovers, submitted uncertainty stays locked",
      async () => {
        const first = await open(alice);
        const signing = await store.claim(alice, first.id);
        assert.ok(signing);
        await admin.query("UPDATE social_telegram_orders SET expires_at=now() WHERE id=$1", [
          first.id,
        ]);
        const replacement = await open(alice);
        const claimed = await store.claim(alice, replacement.id);
        assert.ok(claimed);
        const digest = "E".repeat(44);
        assert.equal(await store.persist(alice, signing, digest), false);
        assert.ok(await store.persist(alice, claimed, digest));
        await admin.query("UPDATE social_telegram_orders SET expires_at=now() WHERE id=$1", [
          claimed.id,
        ]);
        const next = await open(alice);
        assert.equal(await store.claim(alice, next.id), null);
        assert.equal(await store.failSigning(claimed.id), false);
        assert.ok(await store.settle((await store.pending())[0], proof(digest)));
        assert.ok(await store.claim(alice, next.id));
        assert.ok(await store.failSigning(next.id));
      },
    );

    await t.test(
      "alerts are opt-in, paginated and scoped to the current bot and sender",
      async () => {
        assert.equal(await store.alerts(alice), false);
        assert.equal(await store.alerts(alice, true), true);
        assert.equal(await store.alerts(alice, true), true);
        assert.equal(await store.alerts(alice), true);
        assert.equal(await store.alerts(bob, true), true);
        const sorted = [alice, bob].sort((x, y) => x.grantId.localeCompare(y.grantId));
        assert.deepEqual(await store.subscribers(), sorted);
        assert.deepEqual(await store.subscribers(sorted[0].grantId), [sorted[1]]);
        assert.deepEqual(await foreign.subscribers(), []);
        assert.equal(await store.alerts(bob, false), false);
        assert.deepEqual(await store.subscribers(), [alice]);
      },
    );

    await t.test(
      "revoke drops opt-ins but preserves pending outcomes across relink, rollback and restart",
      async () => {
        const old = await open(alice);
        const pending = await open(alice);
        const signing = await store.claim(alice, pending.id);
        assert.ok(signing);
        const digest = "C".repeat(44);
        assert.ok(await store.persist(alice, signing, digest));
        const file = new URL(
          "../../../../../core/src/modules/database/migrations/0190_social_telegram_manual.down.sql",
          import.meta.url,
        );
        await assert.rejects(
          admin.query(await readFile(file, "utf8")),
          /Reconcile outstanding Telegram trades/,
        );
        assert.equal(await pairing.revoke(alice.grantId), true);
        assert.deepEqual(await store.subscribers(), []);
        assert.equal(await store.canSubmit(alice, signing, digest), false);
        assert.equal(await store.alerts(alice, true), false);
        assert.equal(await store.enable(alice, main), false);
        assert.equal(await store.ownerDid(alice), null);
        assert.deepEqual(await store.recent(alice), []);
        const fresh = await connect();
        assert.deepEqual(await store.wallets(fresh), []);
        assert.deepEqual(await store.recent(fresh), []);
        assert.equal(await store.alerts(fresh), false);
        assert.equal(await store.enable(fresh, main), true);
        assert.equal(await store.claim(fresh, old.id), null);
        assert.equal(await store.claim(alice, old.id), null);
        const current = await open(fresh);
        assert.equal(await store.claim(fresh, current.id), null);
        const restarted = createManualStore(pool, "101");
        assert.deepEqual(await restarted.pending(), [{ ...signing, status: "submitted", digest }]);
        assert.equal(await restarted.failSigning(pending.id), false);
        const [submitted] = await restarted.pending();
        assert.equal(
          await restarted.settle(submitted, {
            status: "failed",
            digest,
            reason: "no chain evidence",
          }),
          false,
        );
        await assert.rejects(
          pool.query("UPDATE social_telegram_orders SET status='failed' WHERE id=$1", [
            submitted.id,
          ]),
          { code: "23514" },
        );
        assert.equal(
          await restarted.settle(submitted, {
            status: "failed",
            digest,
            reason: "chain rejection",
            checkpoint: "355844241",
          }),
          true,
        );
        assert.deepEqual(await restarted.pending(), []);
        assert.ok(await store.claim(fresh, current.id));
        assert.equal(await store.failSigning(current.id), true);
      },
    );

    await t.test(
      "losing primary membership stops every read, confirmation and final submission",
      async () => {
        const order = await open(bob, {
          ...quote,
          walletId: other.walletId,
          walletAddress: other.address,
        });
        const pending = await open(bob, {
          ...quote,
          walletId: other.walletId,
          walletAddress: other.address,
        });
        const signing = await store.claim(bob, pending.id);
        assert.ok(signing);
        assert.equal(await store.alerts(bob, true), true);
        await admin.query("DELETE FROM presale_embedded_wallets WHERE address = $1", [bob.address]);
        assert.equal(await store.ownerDid(bob), null);
        assert.equal(await store.canSubmit(bob, signing), false);
        assert.equal(await store.wallet(bob, other.walletId), null);
        assert.deepEqual(await store.wallets(bob), []);
        assert.deepEqual(await store.recent(bob), []);
        assert.deepEqual(await store.subscribers(), []);
        assert.equal(await store.alerts(bob), false);
        assert.equal(await store.failSigning(pending.id), true);
        assert.equal(await store.claim(bob, order.id), null);
        assert.equal(
          await store.create(
            bob,
            {
              ...quote,
              walletId: other.walletId,
              walletAddress: other.address,
            },
            randomUUID(),
          ),
          null,
        );
        assert.equal(await pairing.revoke(bob.grantId), true);
      },
    );
  },
);
