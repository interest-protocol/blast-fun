import assert from "node:assert/strict";
import test from "node:test";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { publicReplayReader } from "./public-replay.ts";

test("visitors who open one card together share one read, in whatever order its wallets are named", async () => {
  let loads = 0;
  const empty = { read: async () => ({ rows: [], rowCount: 0 }) } as unknown as ReadableDatabase;
  const read = publicReplayReader("profile", () => { loads++; return empty; });
  const card = (wallets: string[], query: string) => read(wallets, new URLSearchParams(query)).catch(() => null);
  await Promise.all([card(["0x1", "0x2"], "replay=all"), card(["0x2", "0x1"], "replay=all")]);
  assert.equal(loads, 1);
  await card(["0x1"], "replay=all");
  assert.equal(loads, 2, "another set of wallets is another card");
  await assert.rejects(read(["0x1"], new URLSearchParams("replay=year")), { code: "invalid_parameter" });
});
