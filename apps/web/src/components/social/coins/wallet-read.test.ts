import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";

import { clearViewerQueries } from "#web/lib/query/invalidate.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { readWalletOnce } from "./wallet-read.ts";

/** A wallet read whose token arrives late, as on a full page load while sign-in settles. */
function lateTokenRead(client: QueryClient) {
  let calls = 0;
  const read = () => client.fetchQuery({
    queryKey: queryKeys.me.wallet(),
    queryFn: async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { address: "0xa" };
    },
  });
  return { read, calls: () => calls };
}

test("a wallet read cancelled by the sign-in viewer clear reads again instead of failing", async () => {
  const client = new QueryClient();
  const wallet = lateTokenRead(client);
  const answer = readWalletOnce(wallet.read);
  clearViewerQueries(client);
  assert.deepEqual(await answer, { address: "0xa" });
  assert.equal(wallet.calls(), 2);
});

test("a cancelled wallet read stays cancelled once its session is gone", async () => {
  const client = new QueryClient();
  const wallet = lateTokenRead(client);
  const session = new AbortController();
  const answer = readWalletOnce(wallet.read, session.signal);
  session.abort();
  clearViewerQueries(client);
  assert.equal(await answer, null);
  assert.equal(wallet.calls(), 1);
});

test("a failed wallet read is a failure, not a retry", async () => {
  let calls = 0;
  const answer = await readWalletOnce(async () => { calls += 1; throw new Error("down"); });
  assert.equal(answer, null);
  assert.equal(calls, 1);
});

test("a wallet read cancelled by each step of a first sign-in still answers", async () => {
  const client = new QueryClient();
  const wallet = lateTokenRead(client);
  const answer = readWalletOnce(wallet.read);
  clearViewerQueries(client);
  await new Promise((resolve) => setTimeout(resolve, 1));
  clearViewerQueries(client);
  assert.deepEqual(await answer, { address: "0xa" });
  assert.equal(wallet.calls(), 3);
});

test("a read cancelled past the cap gives up instead of reading forever", async () => {
  const client = new QueryClient();
  const wallet = lateTokenRead(client);
  const answer = await readWalletOnce(() => {
    const pending = wallet.read();
    queueMicrotask(() => clearViewerQueries(client));
    return pending;
  });
  assert.equal(answer, null);
  assert.equal(wallet.calls(), 4);
});
