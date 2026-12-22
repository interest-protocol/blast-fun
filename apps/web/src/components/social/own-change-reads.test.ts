import assert from "node:assert/strict";
import test from "node:test";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { walletCoinBalanceQuery } from "./coins/use-wallet-coin-balance.ts";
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

test("a balance read after the trade wins over the kept one, whatever the servers' clocks say", async (t) => {
  const client = createTestQueryClient({ queries: { gcTime: 60_000 } });
  let answer = { atoms: "10", as_of_ms: 2_000 };
  t.mock.method(globalThis, "fetch", async () => Response.json({ address: WALLET, coin_type: COIN, ...answer }));
  const read = async () => (await client.fetchQuery({ ...walletCoinBalanceQuery(WALLET, COIN, async () => "token"), staleTime: 0, gcTime: 60_000 })).atoms;
  assert.equal(await read(), 10n);
  // Two servers, two clocks: an older answer never replaces a newer one while nothing of the trader's changed.
  answer = { atoms: "9", as_of_ms: 1_000 };
  assert.equal(await read(), 10n);
  await invalidateAfter(client, { kind: "trade" });
  assert.equal(await read(), 9n);
  client.clear();
});
