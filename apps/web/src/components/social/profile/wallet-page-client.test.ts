import assert from "node:assert/strict";
import test from "node:test";

import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { PUBLIC_STALE_MS } from "#web/lib/query/client.ts";
import { walletPageQuery, type WalletPageAnswer } from "./wallet-page-client.ts";

const address = "0x" + "1".repeat(64);
const page: WalletPageAnswer = { address, callsign: "kai", coins: [], pnl: { ...PROFILE_PNL, assets: [...PROFILE_PNL.assets] } };

test("a streamed wallet seeds a cold query once, never a later identity check", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({ ...page, callsign: null }));
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const slow = Promise.withResolvers<WalletPageAnswer>();
  const query = walletPageQuery(address, { answer: slow.promise, nowMs: Date.now() });
  const pending = client.fetchQuery(query);
  assert.equal(request.mock.callCount(), 0);
  slow.resolve(page);
  assert.equal((await pending).callsign, "kai");
  assert.equal(request.mock.callCount(), 0);
  assert.equal((await client.fetchQuery({ ...query, staleTime: 0 })).callsign, null);
  assert.equal(request.mock.callCount(), 1);
  client.clear();
});

test("expired, missing and wrong-address streams fall back to a public page read", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({ ...page, callsign: null }));
  for (const [value, age] of [[page, PUBLIC_STALE_MS], [null, 0], [{ ...page, address: "0x" + "2".repeat(64) }, 0]] as const) {
    const client = createTestQueryClient();
    const query = walletPageQuery(address, { answer: Promise.resolve(value), nowMs: Date.now() - age });
    assert.equal((await client.fetchQuery(query)).callsign, null);
    client.clear();
  }
  assert.equal(request.mock.callCount(), 3);
});
