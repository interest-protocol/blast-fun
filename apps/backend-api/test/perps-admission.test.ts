import assert from "node:assert/strict";
import { test } from "node:test";

import { PRIVATE_ROUTES } from "@blast/core/modules/backend-api/private-routes.ts";
import { createPrivateAdmission } from "../src/transport/private-admission.ts";

const route = (id: string) => PRIVATE_ROUTES.find((each) => each.id === id)!;

const { signal } = new AbortController();

function perps(capacity: number) {
  const reserve = createPrivateAdmission(capacity);
  const enter = (name: string) => reserve(route(`social.app.perps.${name}`), signal);
  const enterMany = (name: string, count: number) =>
    Promise.all(Array.from({ length: count }, () => enter(name)));
  return { reserve, enter, enterMany };
}

test("phones that wait for a perps venue fill their own places and never a withdrawal's", async () => {
  const { reserve, enter, enterMany } = perps(64);
  const held = await enterMany("book", 24);
  await assert.rejects(enter("markets"));
  const withdrawal = await reserve(route("social.app.wallet.withdraw"), signal);
  assert.equal(typeof withdrawal, "function");
  held[0]!();
  assert.equal(typeof (await enter("markets")), "function");
});

test("phones that read the trending list fill their own places and never a withdrawal's", async () => {
  const reserve = createPrivateAdmission(64);
  const enter = () => reserve(route("social.app.trending"), signal);
  const held = await Promise.all(Array.from({ length: 8 }, enter));
  await assert.rejects(enter());
  for (const id of [
    "social.app.wallet.withdraw",
    "social.trades.create",
    "social.app.perps.book",
  ]) {
    await assert.doesNotReject(async () => (await reserve(route(id), signal))?.());
  }
  held[0]!();
  assert.equal(typeof (await enter()), "function");
});
