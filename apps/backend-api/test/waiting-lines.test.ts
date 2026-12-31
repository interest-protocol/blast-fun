import { privateRoute } from "@blast/core/modules/backend-api/private-routes.ts";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import { presalePlacesOf } from "@blast/server/modules/sponsor/presale-places.ts";
import { createPrivateAdmission } from "../src/transport/private-admission.ts";

const ORDINARY = 64;
const never = new AbortController().signal;
const route = (path: string, method = "POST") => {
  const found = privateRoute(method, path, "browser");
  assert.ok(found, path);
  return found;
};
const presale = route("/api/social/me/commits");
const execute = route("/api/presale/sponsor/00000000-0000-4000-8000-000000000001/execute");
const trade = route("/api/social/trades");
const curveBuy = route("/api/social/trades/curve-buy");
const claim = route("/api/social/me/claims/00000000-0000-4000-8000-000000000001", "PUT");
const walletRead = route("/api/social/me/wallet", "GET");

/** Takes a place that has to be free at once. */
async function take(admit: ReturnType<typeof createPrivateAdmission>, on: typeof presale) {
  const started = performance.now();
  const release = await admit(on, never);
  assert.ok(performance.now() - started < 50, `${on.id} had to wait`);
  return release!;
}

async function refused(admitted: Promise<unknown>) {
  const error = await admitted.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  assert.ok(error instanceof Response);
  assert.deepEqual([error.status, (await error.json()).error.code], [503, "busy"]);
}

test("a presale rush fills its own places and line, and every other kind of work goes on", async () => {
  const admit = createPrivateAdmission(ORDINARY);
  const inside = await Promise.all(Array.from({ length: 8 }, () => take(admit, presale)));
  const order: number[] = [];
  const waiting = Array.from({ length: 4 }, async (_, place) => {
    const release = await admit(presale, never);
    order.push(place);
    release!();
  });
  const started = performance.now();
  await refused(admit(presale, never));
  assert.ok(performance.now() - started < 50, "a full line refuses at once");
  for (const other of [trade, trade, trade, trade, curveBuy, claim, execute, walletRead]) {
    await take(admit, other);
  }
  inside[0]!();
  await Promise.all(waiting);
  assert.deepEqual(order, [0, 1, 2, 3], "first come, first served");
  for (const release of inside.slice(1)) {
    release();
  }
  await Promise.all(Array.from({ length: 8 }, () => take(admit, presale)));
});

test("sending has half of the server's places and a short line: full sending touches no other work", async () => {
  const admit = createPrivateAdmission(ORDINARY);
  const inside = await Promise.all(Array.from({ length: 32 }, () => take(admit, execute)));
  const waiting = Array.from({ length: 4 }, () => admit(execute, never));
  await refused(admit(execute, never));
  inside.slice(0, 4).forEach((release) => release());
  await Promise.all(waiting);
  for (const other of [presale, trade, curveBuy, walletRead]) {
    await take(admit, other);
  }
});

test("a wait ends as busy when no place comes free, and one who leaves gives up the place in line", async () => {
  const admit = createPrivateAdmission(ORDINARY);
  const inside = await Promise.all(Array.from({ length: 8 }, () => take(admit, claim)));
  const gone = new AbortController();
  const leaving = admit(claim, gone.signal);
  const patient = Array.from({ length: 3 }, () => admit(claim, never));
  await refused(admit(claim, never));
  gone.abort(new Error("left"));
  await assert.rejects(leaving, /left/);
  const last = admit(claim, never);
  // Handled from the start: these end before anyone looks at them.
  const ends = Promise.all([refused(patient[1]!), refused(patient[2]!), refused(last)]);
  inside[0]!();
  const first = await patient[0]!;
  const started = performance.now();
  await ends;
  assert.ok(performance.now() - started < 3_500);
  first!();
  await pause(0);
  await take(admit, claim);
});

test("a server with almost no places still works, without a line", async () => {
  const admit = createPrivateAdmission(2);
  for (const each of [presale, execute, claim]) {
    const release = await take(admit, each);
    await refused(admit(each, never));
    release();
    (await take(admit, each))();
  }
});

for (const ordinary of [32, 64]) {
  test(`with ${ordinary} places, a presale at its fullest leaves room to trade, claim, send and read`, async () => {
    const admit = createPrivateAdmission(ordinary);
    const { sends } = presalePlacesOf(ordinary, 12);
    for (let n = 0; n < sends.held; n++) {
      await take(admit, execute);
    }
    for (let n = 0; n < ordinary / 8; n++) {
      await take(admit, presale);
    }
    const kept = (ordinary / 2) * (3 / 8);
    for (let n = 0; n < kept; n++) {
      await take(admit, execute);
    }
    for (const other of [trade, curveBuy, claim, walletRead]) {
      await take(admit, other);
    }
  });
}
