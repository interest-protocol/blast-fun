import assert from "node:assert/strict";
import test from "node:test";

import { createTestQueryClient, settleQueries } from "./test-client.ts";

test("query settling times out even when a fixture freezes the wall clock", async (t) => {
  t.mock.method(Date, "now", () => 0);
  t.mock.method(performance, "now", () => 0);
  const client = createTestQueryClient();
  const response = Promise.withResolvers<string>();
  const read = client.fetchQuery({ queryKey: ["pending-fixture"], queryFn: () => response.promise });
  try {
    await assert.rejects(settleQueries(client, 10), /Queries did not settle/);
  } finally {
    response.resolve("done");
    await read;
    client.clear();
  }
});

test("query settling passes when a slow render uses the whole budget after the last read ends", async () => {
  const client = createTestQueryClient();
  const clock = performance.now.bind(performance);
  const stop = client.getQueryCache().subscribe(({ query }) => {
    if (query.state.status !== "success") return;
    for (const end = clock() + 60; clock() < end;);
  });
  const read = client.fetchQuery({ queryKey: ["slow-render-fixture"], queryFn: async () => "done" });
  await settleQueries(client, 50);
  assert.equal(await read, "done");
  stop();
  client.clear();
});
