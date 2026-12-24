import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../../core/test/fixtures/modules/database/template.ts";
import { createTelegramStore, type TelegramLink } from "../store.ts";
import { createSignalStore } from "./storage.ts";
import type { MarketEvent, Rule, SavedRule } from "./types.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL
  ? false
  : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const launchId = "0x" + "a".repeat(64);
const watch: Rule = {
  scope: { venues: ["blast"], launchId, symbol: "CAT" },
  condition: { kind: "created" },
  action: { kind: "notify" },
};
const paper: Rule = {
  ...watch,
  action: { kind: "paperBuy", amount: "1", slippageBps: 100, count: 2, intervalMinutes: 5 },
};
const timer: Rule = { ...paper, condition: { kind: "timer" } };
function event(rule: SavedRule): MarketEvent {
  return {
    id: randomUUID(),
    at: rule.createdAt + 100,
    checkpoint: 10,
    venue: "blast",
    launchId,
    symbol: "CAT",
    kind: "created",
  };
}

test("Telegram signals and durable delivery as blast_web", { skip }, async (t) => {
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
    `INSERT INTO social_accounts(account_id,privy_did,callsign)
    VALUES ($1,'did:privy:alice','telegram_alice'),($2,'did:privy:bob','telegram_bob')`,
    [a, b],
  );
  await admin.query(
    `INSERT INTO presale_embedded_wallets(privy_did,address)
    VALUES ('did:privy:alice',$1),('did:privy:bob',$2)`,
    [x, y],
  );
  const pairing = createTelegramStore(pool, "101");
  const store = createSignalStore(pool, "101");
  const second = createSignalStore(pool, "101");
  const other = createSignalStore(pool, "102");
  async function connect(account = a, address = x, sender = "12345") {
    const challenge = await pairing.start(account, address);
    const code = await pairing.issueCode(challenge, sender);
    assert.ok(code && (await pairing.confirm(account, address, challenge, code)));
    const link = await pairing.bySender(sender);
    assert.ok(link);
    return link;
  }
  async function approve(link: TelegramLink, input: Rule) {
    const draft = await store.draft(link, input);
    assert.ok(draft);
    const rule = await store.approve(link, draft.id);
    assert.ok(rule);
    return { link, rule };
  }
  const alice = await connect();
  const bob = await connect(b, y, "67890");

  await t.test("draft approval is explicit, scoped, one-use and capped", async () => {
    assert.equal(await store.draft(alice, { ...watch, scope: { venues: [] } }), null);
    const drafts = (
      await Promise.all(Array.from({ length: 7 }, () => store.draft(alice, watch)))
    ).filter((v) => v !== null);
    assert.equal(drafts.length, 5);
    assert.deepEqual(await store.list(alice), []);
    assert.deepEqual(await store.activeScopes?.(), []);
    const id = drafts[0].id;
    assert.equal(await store.get(bob, id), null);
    assert.equal(await other.approve(alice, id), null);
    assert.equal(await store.set(alice, id, "active"), false);
    assert.equal(await store.approve({ ...alice, address: y }, id), null);
    await admin.query(
      "UPDATE social_telegram_signal_rules SET effective_at = now() - interval '5 minutes' WHERE id = $1",
      [id],
    );
    assert.equal(await store.get(alice, id), null);
    assert.equal(await store.approve(alice, id), null);
    const outcomes = await Promise.all(drafts.slice(1).map((d) => store.approve(alice, d.id)));
    assert.equal(outcomes.filter(Boolean).length, 1);
    const active = outcomes.find((r) => r !== null);
    assert.ok(active);
    assert.equal(await store.approve(alice, active.id), null);
    assert.equal(await store.cancelDraft(alice, active.id), false);
    assert.deepEqual(await store.activeScopes?.(), [watch.scope]);
    assert.deepEqual(await store.subscriptions("blast", launchId), [{ link: alice, rule: active }]);
    assert.deepEqual(await store.subscriptions("suipump", launchId), []);
    assert.deepEqual(await store.subscriptions("blast", x), []);
    assert.equal(await store.set(alice, active.id, "cancelled"), true);
    for (const d of drafts) await store.cancelDraft(alice, d.id);
  });

  await t.test("cancelling the review cannot stop a plan that won the approval race", async () => {
    const pending = await store.draft(alice, watch);
    assert.ok(pending);
    assert.equal(await store.cancelDraft(bob, pending.id), false);
    assert.equal(await store.set(alice, pending.id, "cancelled"), false);
    const [active, cancelled] = await Promise.all([
      store.approve(alice, pending.id),
      second.cancelDraft(alice, pending.id),
    ]);
    assert.equal(!!active, !cancelled);
    assert.equal(await store.cancelDraft(alice, pending.id), false);
    assert.deepEqual(await store.get(alice, pending.id), active);
    if (active) await store.set(alice, pending.id, "cancelled");
  });

  await t.test(
    "stop buys revokes leased paper buys without affecting sells, watches, drafts or other users",
    async () => {
      const buy = await approve(alice, timer);
      const [leased] = await store.claim(1);
      const secondBuy = await approve(alice, paper);
      const sell = await approve(alice, {
        ...timer,
        action: { kind: "paperSell", count: 1, amount: "2", intervalMinutes: 0, slippageBps: 100 },
      });
      const alert = await approve(alice, watch);
      const draft = await store.draft(alice, timer);
      assert.ok(draft);
      const another = await approve(bob, timer);
      assert.equal(await other.pauseBuys(alice), 0);
      assert.equal(await store.pauseBuys(alice), 2);
      assert.equal(await second.pauseBuys(alice), 0);
      assert.equal(await store.current(leased), false);
      assert.equal(await store.finish(leased, "paused"), false);
      assert.equal((await store.get(alice, buy.rule.id))?.state, "paused");
      assert.equal((await store.get(alice, secondBuy.rule.id))?.state, "paused");
      assert.equal((await store.get(alice, sell.rule.id))?.state, "active");
      assert.equal((await store.get(alice, alert.rule.id))?.state, "active");
      assert.equal((await store.get(alice, draft.id))?.state, "draft");
      assert.equal((await store.get(bob, another.rule.id))?.state, "active");
      assert.equal(await store.cancelDraft(alice, draft.id), true);
      for (const { link, rule } of [buy, secondBuy, sell, alert, another])
        await store.set(link, rule.id, "cancelled");
    },
  );

  await t.test("dedupe, oldest job per chat, lease recovery and one terminal receipt", async () => {
    const first = await approve(alice, watch);
    const another = await approve(bob, watch);
    const item = event(first.rule);
    assert.equal(await store.enqueue(first, { ...item, launchId: x }, "invalid", "x"), false);
    assert.equal(
      await store.enqueue(first, { ...item, at: first.rule.createdAt - 1 }, "old", "x"),
      false,
    );
    const duplicates = await Promise.all(
      [store, second].map((s) => s.enqueue(first, item, "created", "First")),
    );
    assert.equal(duplicates.filter(Boolean).length, 1);
    assert.ok(await store.enqueue(first, event(first.rule), "other", "Second"));
    assert.ok(await store.enqueue(another, event(another.rule), "created", "Bob"));
    assert.deepEqual(await other.claim(10), []);
    const jobs = (await Promise.all([store.claim(10), second.claim(10)])).flat();
    assert.equal(jobs.length, 2);
    const initial = jobs.find((q) => q.link.accountId === a);
    const parallel = jobs.find((q) => q.link.accountId === b);
    assert.ok(initial && parallel);
    assert.deepEqual(initial.event, item);
    assert.equal(await store.current(initial), true);
    assert.equal(await store.current({ ...initial, link: bob }), false);
    assert.equal(await other.finish(initial, "foreign"), false);
    assert.deepEqual(await store.claim(10), []);
    await admin.query("UPDATE social_telegram_signal_jobs SET lease_until = now() WHERE id = $1", [
      initial.id,
    ]);
    const [lease] = await second.claim(10);
    assert.equal(lease.id, initial.id);
    assert.notEqual(lease.leaseId, initial.leaseId);
    assert.equal(await store.finish(initial, "stale"), false);
    const sent = await Promise.all([store, second].map((s) => s.finish(lease, "Alice receipt")));
    assert.equal(sent.filter(Boolean).length, 1);
    assert.equal(await store.current(lease), false);
    assert.equal(await store.enqueue(first, item, "created", "duplicate"), false);
    const [next] = await store.claim(10);
    assert.equal(next.reason, "Second");
    assert.equal(await store.set(alice, first.rule.id, "paused"), true);
    assert.equal(await store.set(alice, first.rule.id, "active"), true);
    assert.equal(await store.finish(next, "late"), false);
    assert.equal(await store.enqueue(first, item, "superseded", "late"), false);
    assert.deepEqual(await store.claim(10), []);
    assert.equal(await store.finish(parallel, "Bob receipt"), true);
    assert.deepEqual(await store.history(alice), ["Alice receipt"]);
    assert.deepEqual(await store.history(bob), ["Bob receipt"]);
    assert.deepEqual(await other.history(bob), []);
    assert.equal(await store.set(alice, first.rule.id, "cancelled"), true);
    assert.equal(await store.set(bob, another.rule.id, "cancelled"), true);
  });

  await t.test(
    "paused rules count toward the cap and saturated chats cannot queue more work",
    async () => {
      const subscription = await approve(bob, watch);
      for (let i = 1; i < 10; i++) {
        const { rule } = await approve(bob, {
          ...watch,
          condition: { kind: "buy", minSui: String(i) },
        });
        assert.equal(await store.set(bob, rule.id, "paused"), true);
      }
      const over = await store.draft(bob, paper);
      assert.ok(over);
      assert.equal(await store.approve(bob, over.id), null);
      assert.equal((await store.list(bob)).length, 10);
      await admin.query(
        `INSERT INTO social_telegram_signal_jobs (grant_id, rule_id, match_key, reason, tick, due_at)
       SELECT $1::uuid, $2::uuid, i::text, 'pending', 1, now() FROM generate_series(1,50) i`,
        [bob.grantId, subscription.rule.id],
      );
      assert.equal(
        await store.enqueue(subscription, event(subscription.rule), "overflow", "busy"),
        false,
      );
      assert.equal((await store.claim(100)).length, 1);
      assert.equal(await pairing.revoke(bob.grantId), true);
    },
  );

  await t.test(
    "paper capacity survives a full alert queue and respects the grant lease",
    async () => {
      const user = await connect(b, y, "67890");
      const alerts = await approve(user, watch);
      await admin.query(
        `INSERT INTO social_telegram_signal_jobs (grant_id, rule_id, match_key, reason, tick, due_at)
       SELECT $1::uuid, $2::uuid, i::text, 'pending', 1, now() FROM generate_series(1,50) i`,
        [user.grantId, alerts.rule.id],
      );
      const [alert] = await store.claim(100);
      assert.equal(alert.rule.id, alerts.rule.id);
      const immediate = await approve(user, timer);
      const matched = await approve(user, paper);
      assert.ok(await store.enqueue(matched, event(matched.rule), "first", "paper"));
      assert.deepEqual(await second.claim(10), []);
      assert.equal(await store.finish(alert, "alert"), true);
      const [first] = await second.claim(10);
      assert.equal(first.rule.id, immediate.rule.id);
      assert.deepEqual(await store.claim(10), []);
      assert.equal(await second.finish(first, "timer"), true);
      const [next] = await store.claim(10);
      assert.equal(next.rule.id, matched.rule.id);
      assert.equal(await store.finish(next, "invalid", true), false);
      assert.equal(await store.finish(next, "matched"), true);
      const [remaining] = await second.claim(10);
      assert.equal(remaining.rule.id, alerts.rule.id);
      assert.ok(await pairing.revoke(user.grantId));
    },
  );

  await t.test(
    "price misses retain receipts and re-arm only on newer, distinct events",
    async () => {
      const user = await connect(b, y, "67890");
      const settings = { amount: "1", slippageBps: 100, count: 1, intervalMinutes: 0 };
      const plans: Rule[] = [
        {
          ...watch,
          condition: { kind: "below", price: "1" },
          action: { ...settings, kind: "paperBuy", limitPrice: "1" },
        },
        {
          ...watch,
          condition: { kind: "above", price: "2" },
          action: { ...settings, kind: "paperSell" },
        },
      ];
      for (const input of plans) {
        const plan = await approve(user, input);
        const initial = event(plan.rule);
        assert.ok(await store.enqueue(plan, initial, "same", "quote"));
        const [miss] = await store.claim(1);
        assert.equal(miss.tick, 1);
        assert.ok(await store.finish(miss, "Miss", true));
        assert.equal(await second.finish(miss, "stale", true), false);
        assert.deepEqual(await store.activeScopes?.(), [watch.scope]);
        assert.deepEqual(await store.claim(10), []);
        assert.equal((await store.history(user))[0], "Miss");
        for (const replay of [
          { ...event(plan.rule), checkpoint: 9 },
          event(plan.rule),
          { ...initial, checkpoint: 11 },
        ])
          assert.equal(await store.enqueue(plan, replay, "other", "replay"), false);
        const hits = await Promise.all(
          [store, second].map((s) =>
            s.enqueue(plan, { ...event(plan.rule), checkpoint: 11 }, "same", "hit"),
          ),
        );
        assert.equal(hits.filter(Boolean).length, 1);
        const [hit] = await second.claim(10);
        assert.equal(hit.tick, 1);
        assert.equal(hit.event?.checkpoint, 11);
        assert.notEqual(hit.id, miss.id);
        assert.ok(await second.finish(hit, "Fill"));
        assert.equal((await store.get(user, plan.rule.id))?.state, "complete");
        assert.equal(
          await store.enqueue(plan, { ...event(plan.rule), checkpoint: 12 }, "again", "late"),
          false,
        );
        assert.deepEqual((await store.history(user)).slice(0, 2), ["Fill", "Miss"]);
        assert.deepEqual(await store.claim(10), []);
      }
      assert.ok(await pairing.revoke(user.grantId));
    },
  );

  await t.test(
    "access holds defer the original job, fence old workers and preserve the tick",
    async () => {
      const user = await connect(b, y, "67890");
      const plan = await approve(user, timer);
      const [claimed] = await store.claim(1);
      assert.equal(await other.defer(claimed), false);
      assert.equal(await store.defer({ ...claimed, tick: 2 }), false);
      assert.ok(await store.defer(claimed));
      assert.equal(await second.defer(claimed), false);
      assert.equal(await store.finish(claimed, "stale"), false);
      assert.equal((await store.get(user, plan.rule.id))?.state, "active");
      assert.deepEqual(await store.history(user), []);
      assert.deepEqual(await second.claim(10), []);
      await admin.query("UPDATE social_telegram_signal_jobs SET due_at = now() WHERE id = $1", [
        claimed.id,
      ]);
      const [retry] = await second.claim(1);
      assert.equal(retry.id, claimed.id);
      assert.equal(retry.tick, 1);
      assert.notEqual(retry.leaseId, claimed.leaseId);
      assert.ok(await second.finish(retry, "First"));
      assert.deepEqual(await second.history(user), ["First"]);
      assert.ok(await pairing.revoke(user.grantId));
    },
  );

  await t.test(
    "a stale first match never starts DCA and the next fresh event still qualifies",
    async () => {
      const user = await connect(b, y, "67890");
      const {
        rule: { id },
      } = await approve(user, paper);
      await admin.query(
        "UPDATE social_telegram_signal_rules SET effective_at = now() - interval '1 minute' WHERE id = $1",
        [id],
      );
      const rule = await store.get(user, id);
      assert.ok(rule);
      const plan = { link: user, rule };
      assert.equal(await store.enqueue(plan, event(rule), "stale", "stale"), false);
      const fresh = { ...event(rule), at: Date.now(), checkpoint: 11 };
      assert.ok(await store.enqueue(plan, fresh, "match", "match"));
      // Simulate the event aging while it waits for its first delivery.
      await admin.query(
        "UPDATE social_telegram_signal_jobs SET event = jsonb_set(event,'{at}',to_jsonb($2::bigint)) WHERE rule_id = $1",
        [id, rule.createdAt + 100],
      );
      const [late] = await second.claim(1);
      assert.equal(await second.finish(late, "would start schedule"), false);
      assert.deepEqual(await store.history(user), [
        "Skipped · signal expired before schedule start",
      ]);
      assert.deepEqual(await store.activeScopes?.(), [watch.scope]);
      assert.equal(await store.enqueue(plan, fresh, "replay", "replay"), false);
      assert.ok(
        await store.enqueue(plan, { ...event(rule), at: Date.now(), checkpoint: 12 }, "new", "new"),
      );
      const [start] = await store.claim(1);
      assert.equal(start.tick, 1);
      assert.ok(await store.finish(start, "fresh start"));
      const pending = await admin.query(
        "SELECT tick FROM social_telegram_signal_jobs WHERE rule_id = $1 AND finished_at IS NULL",
        [id],
      );
      assert.deepEqual(pending.rows, [{ tick: 2 }]);
      assert.ok(await pairing.revoke(user.grantId));
    },
  );

  await t.test("first match starts one paper schedule, never a burst of missed ticks", async () => {
    const plan = await approve(alice, paper);
    const matches = await Promise.all(
      ["a", "b"].map((key) => store.enqueue(plan, event(plan.rule), key, "Paper")),
    );
    assert.equal(matches.filter(Boolean).length, 1);
    assert.deepEqual(await store.activeScopes?.(), []);
    const [first] = await store.claim(5);
    assert.equal(first.tick, 1);
    assert.equal(await store.finish(first, "Paper tick 1"), true);
    assert.equal(await store.enqueue(plan, event(plan.rule), "again", "Paper"), false);
    assert.deepEqual(await second.claim(5), []);
    await admin.query(
      "UPDATE social_telegram_signal_jobs SET due_at = now() - interval '1 day' WHERE rule_id = $1 AND tick = 2",
      [plan.rule.id],
    );
    const [last] = await second.claim(5);
    assert.deepEqual(last.event, first.event);
    assert.equal(last.tick, 2);
    assert.equal(await store.finish(last, "Paper tick 2"), true);
    assert.equal((await store.get(alice, plan.rule.id))?.state, "complete");
    assert.deepEqual(await store.list(alice), []);
    assert.deepEqual(await store.claim(5), []);
    assert.deepEqual(await store.history(alice), ["Paper tick 2", "Paper tick 1", "Alice receipt"]);
  });

  await t.test(
    "timer starts immediately and pause, cancel or disconnect fences prior workers",
    async () => {
      const plan = await approve(alice, timer);
      const [job] = await store.claim(1);
      assert.equal(job.event, null);
      assert.equal(await store.set(alice, plan.rule.id, "paused"), true);
      assert.equal(await store.current(job), false);
      assert.equal(await store.set(alice, plan.rule.id, "active"), true);
      assert.equal(await store.finish(job, "stale"), false);
      assert.deepEqual(await store.claim(1), []);
      assert.equal(await store.set(alice, plan.rule.id, "cancelled"), true);
      const active = await approve(alice, timer);
      const [outstanding] = await store.claim(1);
      assert.ok(outstanding);
      assert.equal(await pairing.revoke(alice.grantId), true);
      assert.equal(await store.finish(outstanding, "late"), false);
      const fresh = await connect();
      assert.equal(await store.get(fresh, active.rule.id), null);
      assert.deepEqual(await store.history(fresh), []);
      assert.equal(
        (
          await admin.query("SELECT 1 FROM social_telegram_signal_jobs WHERE grant_id = $1", [
            alice.grantId,
          ])
        ).rowCount,
        0,
      );
      const live = await approve(fresh, timer);
      const [claimed] = await store.claim(1);
      await admin.query("DELETE FROM presale_embedded_wallets WHERE address = $1", [x]);
      assert.equal(await store.current(claimed), false);
      assert.equal(await store.finish(claimed, "unauthorized"), false);
      assert.equal(await store.get(fresh, live.rule.id), null);
    },
  );
});
