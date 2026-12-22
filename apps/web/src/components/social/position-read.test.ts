import assert from "node:assert/strict";
import test from "node:test";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { portfolioPositionQuery } from "./queries.ts";

const WALLET = `0x${"a".repeat(64)}`;
const COIN = `0x${"0".repeat(63)}2::joey::JOEY`;

test("a position read the trader's own trade overtook is read again before it answers", async (t) => {
  const client = createTestQueryClient();
  const asked: ((balance: string) => void)[] = [];
  t.mock.method(globalThis, "fetch", () => new Promise<Response>((resolve) => {
    asked.push((balance) => resolve(Response.json({
      coin_type: COIN, wallet_sync: { status: "ready", checkpoint: "1", as_of_ms: 1 }, balance, wallets: [{ address: WALLET, balance }],
      basis_usd: "1.00", basis_complete: true, pnl_usd: null, pnl_multiple: null,
    })));
  }));
  const read = client.fetchQuery(portfolioPositionQuery(async () => "token", WALLET, COIN));
  await t.waitFor(() => assert.equal(asked.length, 1));
  // The sell of 6 settles while the read that saw 10 is still on its way.
  await invalidateAfter(client, { kind: "trade" });
  asked[0]!("10");
  await t.waitFor(() => assert.equal(asked.length, 2));
  asked[1]!("4");
  assert.equal((await read).balance, "4");
  client.clear();
});
