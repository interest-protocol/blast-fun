import assert from "node:assert/strict";
import test from "node:test";

import { ALON_ID, ALON_READ } from "../../../../test/fixtures/social/commit/alon.ts";
import { fetchCommitSale } from "./commit-client";

test("an overloaded server is asked for a sale's terms once more; a refusal and a closed panel are not", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const read = async (statuses: readonly number[], signal?: AbortSignal) => {
    let asks = 0;
    const answer = fetchCommitSale({ getAccessToken: async () => null, signal, fetch: async () => {
      const status = statuses[asks++]!;
      return status === 200 ? Response.json(ALON_READ) : Response.json({ error: { code: status === 404 ? "not_found" : "service_unavailable" } }, { status });
    } }, ALON_ID);
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(1_000);
    return { status: (await answer).status, asks };
  };
  assert.deepEqual(await read([503, 200]), { status: "ok", asks: 2 });
  assert.deepEqual(await read([503, 503]), { status: "refused", asks: 2 });
  assert.deepEqual(await read([404]), { status: "refused", asks: 1 });
  assert.deepEqual(await read([503], AbortSignal.abort()), { status: "error", asks: 0 });
});
