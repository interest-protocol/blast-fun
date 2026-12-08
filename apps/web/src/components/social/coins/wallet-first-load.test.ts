import assert from "node:assert/strict";
import test from "node:test";
import { normalizeStructTag } from "@mysten/sui/utils";

import { clearViewerQueries } from "#web/lib/query/invalidate.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { walletIdentityQuery } from "../queries.ts";
import { walletCoinBalanceQuery } from "./use-wallet-coin-balance.ts";
import { readWalletOnce } from "./wallet-read.ts";

// The coin page's Buy panel on a first load (2026-12-08, MANIFEST on dev and JOEY on prod):
// "Your wallet could not load", and one "Try again" fixed it.

const ADDRESS = `0x${"a".repeat(64)}`;
const USDC = normalizeStructTag("0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC");
const WALLET = { address: ADDRESS, signer: "privy", fee: "sponsored", coins: null, as_of_ms: 1 };
const token = async () => "token";

/** Answers each wallet call from `answers` in turn, the last one repeated; counts the calls. */
function stubFetch(t: test.TestContext, answers: readonly (() => Response)[]) {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => answers[Math.min(calls++, answers.length - 1)]!());
  return () => calls;
}

const unavailable = () => Response.json({ error: { code: "service_unavailable" } }, { status: 503 });

test("a wallet read cancelled by each step of a first sign-in (no session, wallet hint, Privy user) still answers", async () => {
  const client = createTestQueryClient();
  let calls = 0;
  const read = () => client.fetchQuery({
    queryKey: queryKeys.me.walletIdentity("viewer"),
    queryFn: async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { address: ADDRESS };
    },
  });
  const answer = readWalletOnce(read);
  // "" → "wallet": the first principal change drops every viewer read.
  clearViewerQueries(client);
  await new Promise((resolve) => setTimeout(resolve, 1));
  // "wallet" → "did:privy:…": the second drops the read made again after the first.
  clearViewerQueries(client);
  assert.deepEqual(await answer, { address: ADDRESS });
  assert.equal(calls, 3);
});

test("the Buy panel's wallet identity read retries one transient failure quietly before it shows an error", async (t) => {
  const calls = stubFetch(t, [unavailable, () => Response.json(WALLET)]);
  const client = createTestQueryClient({ queries: { retryDelay: 0 } });
  const wallet = await client.fetchQuery(walletIdentityQuery("viewer", token));
  assert.equal(wallet.address, ADDRESS);
  assert.equal(calls(), 2);
});

test("the Buy panel's exact balance read retries one transient failure quietly before it shows an error", async (t) => {
  const calls = stubFetch(t, [unavailable, () => Response.json({ address: ADDRESS, coin_type: USDC, atoms: "580000", as_of_ms: 1 })]);
  const client = createTestQueryClient({ queries: { retryDelay: 0 } });
  const read = await client.fetchQuery(walletCoinBalanceQuery(ADDRESS, USDC, token));
  assert.equal(read.atoms, 580_000n);
  assert.equal(calls(), 2);
});

test("a wallet read that keeps failing shows its error after one quiet retry, and a refusal is never retried", async (t) => {
  const failing = stubFetch(t, [unavailable]);
  const client = createTestQueryClient({ queries: { retryDelay: 0 } });
  await assert.rejects(client.fetchQuery(walletIdentityQuery("viewer", token)));
  assert.equal(failing(), 2);
  t.mock.restoreAll();
  const refused = stubFetch(t, [() => Response.json({ error: { code: "blast_wallet_missing" } }, { status: 404 })]);
  await assert.rejects(client.fetchQuery(walletCoinBalanceQuery(ADDRESS, USDC, token)));
  assert.equal(refused(), 1);
});
