import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { walletCoinBalanceQuery } from "../coins/use-wallet-coin-balance";
import { portfolioQuery } from "../queries";
import { balanceSource } from "./first-buy-balance";

const token = async () => null;
const address = "0x" + "1".repeat(64);
const input = { address, checkSigner: false, quote: SUI_COIN_TYPE, single: true, token };
const portfolio = {
  balances: { sui: { atoms: "4263884140", usd: null }, usdc: { atoms: "0", usd: "0.00" } },
  positions: [], commitments: null, coins: [], vesting: null, totals: null, trend: null, prices_as_of_ms: null,
  unavailable: [], wallet_sync: { checkpoint: "10", as_of_ms: 100, status: "ready" as const },
};

test("a balance uses only the signer's indexed holdings, never another wallet or an unknown coin", t => {
  const client = createTestQueryClient();
  t.after(() => client.clear());
  const single = balanceSource(client, input);
  const multiple = balanceSource(client, { ...input, single: false });
  assert.equal(single.snapshot(), null);
  assert.equal(client.getQueryCache().getAll().length, 0);
  client.setQueryData(portfolioQuery(token).queryKey, portfolio);
  assert.equal(single.snapshot(), 4_263_884_140n);
  assert.equal(balanceSource(client, { ...input, quote: USDC_COIN_TYPE }).snapshot(), 0n);
  assert.equal(multiple.snapshot(), null);
  const scoped = portfolioQuery(token, undefined, true, address).queryKey;
  client.setQueryData(scoped, { ...portfolio, balances: { ...portfolio.balances, sui: { atoms: "1", usd: null } } });
  assert.equal(multiple.snapshot(), 1n);
  assert.equal(balanceSource(client, { ...input, quote: "unlisted" }).snapshot(), null);
  client.setQueryData(scoped, { ...portfolio, wallet_sync: { ...portfolio.wallet_sync, status: "stale" } });
  assert.equal(single.snapshot(), null);
});

test("invalidation and failed refresh hide retained amounts for both wallet and single-account reads", async t => {
  for (const wallet of [undefined, address]) {
    const client = createTestQueryClient({ queries: { gcTime: Infinity } });
    t.after(() => client.clear());
    const source = balanceSource(client, input);
    let shown = source.snapshot();
    const unsubscribe = source.subscribe(() => { shown = source.snapshot(); });
    t.after(unsubscribe);
    const queryKey = portfolioQuery(token, undefined, true, wallet).queryKey;
    client.setQueryData(queryKey, portfolio);
    assert.equal(shown, 4_263_884_140n);
    await client.invalidateQueries({ queryKey, exact: true });
    assert.equal(shown, null);
    client.setQueryData(queryKey, portfolio);
    assert.equal(shown, 4_263_884_140n);
    await assert.rejects(client.fetchQuery({ queryKey, staleTime: 0, queryFn: async () => { throw new Error("offline"); } }));
    assert.ok(client.getQueryData(queryKey));
    assert.equal(shown, null);
  }
});

test("first buy follows the selected signer’s gas check and top-up without starting a read", async t => {
  const client = createTestQueryClient();
  t.after(() => client.clear());
  client.setQueryData(portfolioQuery(token).queryKey, portfolio);
  const source = balanceSource(client, { ...input, checkSigner: true });
  let shown = source.snapshot();
  t.after(source.subscribe(() => { shown = source.snapshot(); }));
  assert.equal(shown, null);
  const key = walletCoinBalanceQuery(address, SUI_COIN_TYPE, token).queryKey;
  client.setQueryData(key, { atoms: 0n, asOfMs: 120, revision: 0 });
  assert.equal(shown, 0n);
  assert.equal(balanceSource(client, { ...input, quote: USDC_COIN_TYPE }).snapshot(), 0n);
  await client.invalidateQueries({ queryKey: key, exact: true });
  assert.equal(shown, null);
  client.setQueryData(key, { atoms: 3_000_000_000n, asOfMs: 130, revision: 0 });
  assert.equal(shown, 3_000_000_000n);
  const postQuantum = balanceSource(client, input);
  const updated = { ...portfolio, balances: { ...portfolio.balances, sui: { atoms: "5000000000", usd: null } } };
  client.setQueryData(portfolioQuery(token, undefined, true, address).queryKey, updated);
  assert.equal(postQuantum.snapshot(), 5_000_000_000n);
  await client.invalidateQueries({ queryKey: key, exact: true });
  assert.equal(postQuantum.snapshot(), 5_000_000_000n);
  assert.equal(shown, null);
  assert.equal(client.isFetching(), 0);
});
