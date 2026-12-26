import assert from "node:assert/strict";
import { test } from "node:test";

import { BASE_URL } from "../lib/stub.ts";
import { PRESALE } from "../stub/board.ts";
import { MISSING_LAUNCH_ID } from "../stub/coin-page.ts";

test("delayed coin reads preserve document status and repeated presale query parameters", async () => {
  const missing = await fetch(new URL(`/coin/${MISSING_LAUNCH_ID}`, BASE_URL), { redirect: "manual" });
  await missing.body?.cancel();
  assert.equal(missing.status, 404);

  const id = PRESALE.presaleId;
  const alias = await fetch(new URL(`/coin/${id}?a=1&a=2`, BASE_URL), { redirect: "manual" });
  await alias.body?.cancel();
  assert.equal(alias.status, 307);
  const target = new URL(alias.headers.get("location") ?? "", BASE_URL);
  assert.equal(target.pathname, `/presale/${id}`);
  assert.deepEqual(target.searchParams.getAll("a"), ["1", "2"]);
});
