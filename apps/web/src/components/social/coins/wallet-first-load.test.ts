import assert from "node:assert/strict";
import test from "node:test";
import { normalizeStructTag } from "@mysten/sui/utils";
import { QueryObserver } from "@tanstack/react-query";

import { clearViewerQueries } from "#web/lib/query/invalidate.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { walletIdentityQuery } from "../queries.ts";
import { walletCoinBalanceQuery } from "./use-wallet-coin-balance.ts";
import { readWalletOnce, rereadCancelled } from "./wallet-read.ts";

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

test("the trade panel's identity read survives the last screen showing it unmounting mid-read", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 10);
      init?.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); });
    });
    return Response.json(WALLET);
  });
  const client = createTestQueryClient({ queries: { retryDelay: 0 } });
  const query = walletIdentityQuery("viewer", token);
  // The trade signer's own subscription to the shared identity entry.
  const unsubscribe = new QueryObserver(client, query).subscribe(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 1));
  const answer = readWalletOnce(() => client.fetchQuery(query));
  // The signer unmounts while the read is out: the library cancels the fetch it was the last to watch.
  unsubscribe();
  assert.equal((await answer)?.address, ADDRESS);
  assert.equal(calls, 2);
});

test("a read cancelled past the cap gives up instead of reading forever", async () => {
  let calls = 0;
  const client = createTestQueryClient();
  const read = () => {
    calls += 1;
    const pending = client.fetchQuery({ queryKey: queryKeys.me.walletIdentity("viewer"), queryFn: () => new Promise(() => undefined) });
    queueMicrotask(() => clearViewerQueries(client));
    return pending;
  };
  assert.equal(await readWalletOnce(read), null);
  assert.equal(calls, 4);
  calls = 0;
  await assert.rejects(rereadCancelled(read));
  assert.equal(calls, 4);
});
