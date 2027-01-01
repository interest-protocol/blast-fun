import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import type { PrivateContext } from "@blast/server/private/handler.ts";
import { testClient } from "../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { urlAs } from "../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../core/test/fixtures/modules/database/template.ts";
import { adminFeedback, submitFeedback } from "./routes.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.test";
const ADMIN = "https://backend.blast.test/api/admin/feedback";

/** The first three were sent to the live form; each one would change or read data if it were ever run as SQL. */
const HOSTILE = [
  "it's broken ' OR 1=1--",
  "UNION SELECT",
  "' UNION SELECT id, kind, message, now(), true FROM social_product_feedback --",
  "'); DROP TABLE social_product_feedback; --",
  "$1 $2 ${7*7} {{7*7}} %s \\'; SELECT pg_sleep(5); --",
  "<script>alert(1)</script><img src=x onerror=alert(1)>",
];

const post = (body: unknown, headers: Record<string, string> = {}) => new Request(`${ORIGIN}/api/feedback`, {
  method: "POST",
  headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

test("feedback is stored and listed as the text it is, and never runs", { skip }, async (t) => {
  const database = await freshTestDatabase();
  const pool = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 2, statementTimeoutMs: 2_000,
  }, "feedback-test");
  t.after(async () => {
    await pool.end();
    await database.drop();
  });
  // The routes find the pool and the limiter they use in production, here over this test's own database.
  assert.equal(processSingleton("mission-control.database.pool", () => pool), pool);
  process.env.RATE_LIMIT_SUBJECT_PEPPER = "feedback-test-pepper-of-at-least-32-characters";
  // One moment, so that a count never falls across two windows.
  const now = new Date();
  processSingleton("routeLimits.shared", () => new MemoryRateLimiter({ clock: () => now }));

  let visitor = 0;
  const send = (request: Request, address = `203.0.113.${++visitor}`) =>
    submitFeedback(request, { client: testClient(address) } as PrivateContext);
  const list = async (query = "") => {
    const response = await adminFeedback(new Request(ADMIN + query));
    return { status: response.status, items: response.ok ? (await response.json() as { items: { id: string; kind: string; message: string; reviewed: boolean }[] }).items : [] };
  };

  await t.test("a hostile message is kept word for word", async () => {
    for (const message of HOSTILE) assert.equal((await send(post({ id: randomUUID(), kind: "feedback", message }))).status, 204, message);
    const { items } = await list();
    assert.deepEqual(items.map(({ message }) => message).sort(), [...HOSTILE].sort());
    assert.ok(items.every(({ kind, reviewed }) => kind === "feedback" && !reviewed));
  });

  await t.test("nothing but a real ID, a known kind and a short message is stored", async () => {
    const good = { id: randomUUID(), kind: "feedback", message: "Hello" };
    for (const [name, body] of Object.entries({
      "SQL as the ID": { ...good, id: `${good.id}'; DROP TABLE social_product_feedback; --` },
      "a shape that is no UUID": { ...good, id: "00000000-0000-0000-0000" },
      "SQL as the kind": { ...good, kind: "feedback' OR 1=1--" },
      "a message that is an object": { ...good, message: { $ne: null } },
      "a list of messages": { ...good, message: ["Hello"] },
      "a column of its own": { ...good, reviewed_at: "2026-01-01" },
      "a null byte": { ...good, message: "Hel\u0000lo" },
      "only spaces": { ...good, message: "   " },
      "1,001 characters": { ...good, message: "a".repeat(1_001) },
      "more than the body limit": { ...good, message: "a".repeat(10_000) },
    })) assert.equal((await send(post(body))).status, 400, name);
    assert.equal((await send(post(good, { origin: "https://elsewhere.test" }))).status, 403);
    assert.equal((await send(post(good, { "content-type": "text/plain" }))).status, 415);
    assert.equal((await list()).items.length, HOSTILE.length);
  });

  await t.test("sending an ID again never replaces what it holds", async () => {
    const [first] = (await list()).items;
    assert.ok(first);
    assert.equal((await send(post({ id: first.id, kind: "feature_request", message: "Replaced" }))).status, 204);
    assert.deepEqual((await list()).items.find(({ id }) => id === first.id), first);
  });

  await t.test("the admin filters and the review take no SQL", async () => {
    const query = (name: string, value: string) => `?${new URLSearchParams({ [name]: value })}`;
    assert.equal((await list(query("kind", "feedback' OR 1=1--"))).status, 400);
    assert.equal((await list(query("before", "' UNION SELECT 1--"))).status, 400);
    const review = await adminFeedback(new Request(ADMIN + query("id", "' OR 1=1--"), { method: "POST" }));
    assert.equal(review.status, 400);
    assert.ok((await list()).items.every(({ reviewed }) => !reviewed));
  });

  await t.test("one address sends five a minute", async () => {
    const statuses = [];
    for (let sent = 0; sent < 6; sent += 1) statuses.push((await send(post({ id: randomUUID(), kind: "feedback", message: "Again" }), "198.51.100.9")).status);
    assert.deepEqual(statuses, [204, 204, 204, 204, 204, 429]);
  });
});
