import assert from "node:assert/strict";
import test from "node:test";
import { noSuchRead } from "./unknown-route.ts";

// Fails if a page live before its API waits for a 404 that never comes, or takes another refusal for a missing route.
test("an API from before a route refuses it with a 403 of its own, and no other 403 means that", async () => {
  const answer = (status: number, code: string) => noSuchRead(Response.json({ error: { code, message: "" } }, { status }));
  assert.deepEqual(await Promise.all([
    answer(403, "read_forbidden"), answer(403, "private_gateway_forbidden"), answer(404, "not_found"), answer(400, "invalid_parameter"),
    answer(403, "partner_read_forbidden"), answer(403, "gateway_forbidden"), noSuchRead(new Response("<html>", { status: 403 })), answer(503, "service_unavailable"),
  ]), [true, true, true, true, false, false, false, false]);
});
