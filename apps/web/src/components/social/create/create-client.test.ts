import assert from "node:assert/strict";
import test from "node:test";

import { oneAtATime, uploadLogo } from "./create-client.ts";

test("a logo sent again while Blast is busy is stored before the one picked after it", async (t) => {
  t.mock.method(Math, "random", () => 0);
  const inTurn = oneAtATime();
  const stored: string[] = [];
  let busy = true;
  const pick = (name: string) => inTurn(() => uploadLogo({
    getAccessToken: async () => "token",
    fetch: async () => {
      if (busy) { busy = false; return Response.json({ error: { code: "busy" } }, { status: 503 }); }
      stored.push(name);
      return Response.json({ error: { code: "rate_limited" } }, { status: 429 });
    },
  }, "00000000-0000-4000-8000-000000000001", new Blob([name])));
  await Promise.all([pick("first"), pick("second")]);
  assert.deepEqual(stored, ["first", "second"]);
});

test("an upload that breaks does not hold up the next", async () => {
  const inTurn = oneAtATime();
  await assert.rejects(inTurn(async () => { throw new Error("gone"); }));
  assert.equal(await inTurn(async () => "next"), "next");
});
