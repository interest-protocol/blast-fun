import assert from "node:assert/strict";
import test from "node:test";

import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { PUBLIC_STALE_MS } from "#web/lib/query/client.ts";
import { fetchPublicPnl } from "./pnl-client.ts";
import { fetchWalletInterval, fetchWalletPage, walletPageQuery, type WalletPageAnswer } from "./wallet-page-client.ts";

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

test("PnL that names another scope is never shown as this wallet's or this account's", async t => {
  let answer: unknown;
  t.mock.method(globalThis, "fetch", async () => Response.json(answer));
  const wallet = async (pnl: object) => (answer = { ...page, pnl }, (await fetchWalletPage(address)).status);
  const account = async (pnl: object) => (answer = pnl, (await fetchPublicPnl("kai")).status);
  const week = async (pnl: object) => {
    answer = { address, period: "1w", start_ms: 0, pnl: { ...pnl, period: "1w" }, daily_usd: [] };
    return fetchWalletInterval(address, "1w", new AbortController().signal).then(() => "ok", () => "error");
  };
  for (const read of [wallet, account, week]) {
    assert.equal(await read(page.pnl), "ok");
    assert.equal(await read({ ...page.pnl, assets: page.pnl.assets.map(asset => ({ ...asset, added_later: 1 })), added_later: 1 }), "ok");
    assert.equal(await read({ ...page.pnl, wallet: "0x" + "2".repeat(64) }), "error");
    assert.equal(await read({ ...page.pnl, card: "portfolio" }), "error");
  }
});
