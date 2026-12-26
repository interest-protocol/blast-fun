import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout } from "node:timers/promises";
import { partnerCapacity } from "./capacity.ts";
import { PartnerScheduler } from "./scheduler.ts";
import { syntheticCapacity } from "./capacity.test.ts";

test("fair scheduler bounds primary work and isolates tenant queues, cancellation and lifetime lanes", async () => {
  const scheduler = new PartnerScheduler(
    partnerCapacity(JSON.stringify(syntheticCapacity)),
  );
  const signal = new AbortController().signal;
  let active = 0,
    peak = 0;
  const order: string[] = [];
  const work = (id: string) =>
    scheduler.run(id, id + "-key", signal, async () => {
      active++;
      peak = Math.max(peak, active);
      await setTimeout(10);
      order.push(id);
      active--;
      return id;
    });
  const noisy = Array.from({ length: 4 }, () => work("noisy"));
  const overflow = work("noisy");
  await assert.rejects(overflow);
  const quiet = work("quiet");
  await quiet;
  assert.ok(
    order.indexOf("quiet") <= 3,
    "quiet tenant gets a round-robin quantum before noisy backlog drains",
  );
  await Promise.all(noisy);
  assert.equal(peak, 2);
  const lanes = await Promise.all(
    Array.from({ length: 4 }, () => scheduler.lane("noisy", "noisy-key", signal)),
  );
  const waiting = scheduler.lane("noisy", "noisy-key", signal);
  assert.equal(scheduler.snapshot().lanes, 4);
  const quietRelease = await scheduler.lane("quiet", "quiet-key", signal);
  for (const release of lanes) {
    release();
    release();
  }
  (await waiting)();
  quietRelease();
  const controller = new AbortController();
  const running = [work("noisy"), work("noisy")];
  const cancelled = scheduler.run(
    "quiet",
    "cancelled-key",
    controller.signal,
    async () => {
      assert.fail("cancelled queue must not execute");
    },
  );
  controller.abort();
  await assert.rejects(cancelled);
  await Promise.all(running);
  await setTimeout(0);
  assert.deepEqual(scheduler.snapshot(), {
    active: 0,
    queued: 0,
    lanes: 0,
    internal: 0,
    classifier: 0,
  });
});

test("key quanta share two workers while internal and paid response permits remain separate", async () => {
  const scheduler = new PartnerScheduler(
    partnerCapacity(JSON.stringify(syntheticCapacity)),
  );
  const signal = new AbortController().signal;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const active = [
    scheduler.run("quiet", "paid", signal, () => gate),
    scheduler.run("quiet", "paid", signal, () => gate),
  ];
  const order: string[] = [];
  const paid = Array.from({ length: 2 }, () =>
    scheduler.run("quiet", "paid", signal, async () => {
      order.push("paid");
    }),
  );
  await assert.rejects(
    scheduler.run("quiet", "paid", signal, async () =>
      assert.fail("one key exceeded its bounded queue"),
    ),
  );
  const internal = scheduler.run("quiet", "internal", signal, async () => {
    order.push("internal");
  });
  release();
  await Promise.all([...active, ...paid, internal]);
  assert.ok(
    order.indexOf("internal") <= 1,
    "same-tenant internal key obtains a key quantum before the paid backlog drains",
  );
  const paidLanes = await Promise.all(
    Array.from({ length: 4 }, () => scheduler.lane("quiet", "paid", signal)),
  );
  const internalLanes = await Promise.all(
    Array.from({ length: 4 }, () => scheduler.lane("quiet", "internal", signal, true)),
  );
  const waiting = ["noisy", "quiet", "noisy", "quiet"].map((tenant, index) =>
    scheduler.lane(tenant, `internal-${index}`, signal, true),
  );
  await assert.rejects(scheduler.lane("noisy", "overflow", signal, true), {
    reason: "response_queue_full",
  });
  assert.equal(scheduler.snapshot().internal, 4, "The internal limit spans tenants.");
  for (const done of [...paidLanes, ...internalLanes]) done();
  (await Promise.all(waiting)).forEach((release) => release());
  await setTimeout(0);
  assert.deepEqual(scheduler.snapshot(), {
    active: 0,
    queued: 0,
    lanes: 0,
    internal: 0,
    classifier: 0,
  });
});

test("an authorized request waits up to two seconds for its response slot, then is refused", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const scheduler = new PartnerScheduler(
    partnerCapacity(JSON.stringify(syntheticCapacity)),
  );
  const signal = new AbortController().signal;
  const [firstDone] = await Promise.all(
    Array.from({ length: 4 }, () => scheduler.lane("quiet", "paid", signal)),
  );
  const served = scheduler.lane("quiet", "paid", signal);
  t.mock.timers.tick(1_999);
  firstDone();
  const servedDone = await served;
  const refused = scheduler.lane("quiet", "paid", signal);
  t.mock.timers.tick(2_000);
  // A request still waiting now would take this slot instead of hanging the test.
  servedDone();
  await assert.rejects(refused, { reason: "response_queue_timeout" });
  assert.equal(scheduler.snapshot().lanes, 3, "The wait never adds a slot.");
});

test("a full response queue refuses excess work and removes cancelled and expired waiters", async () => {
  const scheduler = new PartnerScheduler(
    partnerCapacity(JSON.stringify(syntheticCapacity)),
  );
  const signal = new AbortController().signal;
  const lanes = await Promise.all(
    Array.from({ length: 4 }, () => scheduler.lane("quiet", "paid", signal)),
  );
  const cancelled = new AbortController();
  const first = scheduler.lane("quiet", "paid", cancelled.signal);
  const second = scheduler.lane("quiet", "paid", signal);
  await assert.rejects(scheduler.lane("quiet", "paid", signal), {
    reason: "response_queue_full",
  });
  const otherKeys = [
    scheduler.lane("quiet", "paid-2", signal),
    scheduler.lane("quiet", "paid-3", signal),
  ];
  await assert.rejects(scheduler.lane("quiet", "paid-4", signal), {
    reason: "response_queue_full",
  });
  cancelled.abort();
  await assert.rejects(first, { reason: "response_cancelled" });
  await Promise.all(
    [second, ...otherKeys].map((waiting) =>
      assert.rejects(waiting, { reason: "response_queue_timeout" }),
    ),
  );
  lanes.forEach((release) => release());
  assert.equal(scheduler.snapshot().lanes, 0);
  (await scheduler.lane("quiet", "paid", signal))();
});
