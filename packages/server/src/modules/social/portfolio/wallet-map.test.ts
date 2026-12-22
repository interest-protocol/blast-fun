import assert from "node:assert/strict";
import test from "node:test";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { createSocialRouteKit } from "../route-kit/route.ts";
import { createWalletMapRoute, walletMapReader } from "./wallet-map.ts";

const address = "0x" + "ab".repeat(32);
const peer = "0x" + "cd".repeat(32);
const coin = peer + "::coin::COIN";
const unused = () => { throw new Error("unexpected lookup"); };
const origin = "https://blast.fun";
const node = (methods: object) => ({ getBalance: unused, listTransactions: unused, ...methods }) as Parameters<typeof walletMapReader>[0];

test("map validates a single public lookup, shares misses, separates wallets and never caches failures", async () => {
  let visible = false;
  let loads = 0;
  const handler = createWalletMapRoute(createSocialRouteKit({
    expectedOrigin: origin, verifyAccessToken: unused, accounts: { resolve: unused, resolveWallet: unused },
    limiter: new MemoryRateLimiter(), tradingVisible: () => visible, primary: unused, metricSampleRate: 0,
  }), walletMapReader(node({ getBalance: async () => {
    if (++loads === 1) throw new Error("provider details");
    return { balance: { balance: "0" } };
  } }), 10));
  const read = (suffix = "coin=" + coin, owner = address) =>
    handler(new Request(origin + "/api/social/wallets/" + owner + "/map?" + suffix), testClient());
  assert.equal((await read()).status, 404);
  visible = true;
  for (const bad of ["coin=x", "coin=" + coin + "&coin=" + coin, "direction=sent&start=0&before=88",
    "direction=sent&start=-1", "direction=received&start=10&before=1", "direction=received&start=1&cursor=!", "coin=" + coin + "&extra=1"]) {
    assert.equal((await read(bad)).status, 400);
  }
  assert.equal(loads, 0);
  const failure = await read();
  assert.equal(failure.status, 503);
  assert.match(failure.headers.get("cache-control")!, /no-store/);
  assert.doesNotMatch(await failure.text(), /provider details/);
  const pages = await Promise.all([read(), read(), read()]);
  assert.deepEqual(await pages[0]!.json(), { balance: "0" });
  assert.match(pages[0]!.headers.get("cache-control")!, /s-maxage=10/);
  assert.equal(loads, 2);
  await read(undefined, peer);
  await read("coin=" + SUI_COIN_TYPE);
  assert.equal(loads, 4);
});

test("cursor direction, earlier sender cutoff, payment evidence and exclusions", async () => {
  const calls: Record<string, unknown>[] = [];
  const tx = {
    sender: address, digest: "1".repeat(32), checkpoint: "50", timestampMs: 100,
    transaction: { gasData: { owner: address }, commands: [{ $kind: "TransferObjects" }] },
    balanceChanges: [{ address, amount: "-10", coinType: SUI_COIN_TYPE },
      { address: peer, amount: "9", coinType: SUI_COIN_TYPE }, { address: peer, amount: "1", coinType: coin }],
  };
  const transaction = tx.transaction;
  const read = walletMapReader(node({ listTransactions: async (o: Record<string, unknown>) => {
    calls.push(o);
    return { hasNextPage: true, endCursor: "next", transactions: [
      { Transaction: { ...tx, transaction: { ...transaction, gasData: { owner: peer } } } },
      { Transaction: { ...tx, transaction: { ...transaction, commands: [{ $kind: "Publish" }] } } },
      { Transaction: tx },
    ] };
  } }), 10);
  const rows = [{ from: address, to: peer, coinType: SUI_COIN_TYPE, amount: "9", digest: tx.digest, checkpoint: 50, timestampMs: 100 }];
  assert.deepEqual(await read(address, { direction: "sent", start: 5, cursor: "abc" }), { rows, next: "next" });
  assert.deepEqual(await read(peer, { direction: "received", start: 5, before: 99, cursor: "def" }), { rows, next: null });
  assert.equal(calls[0]!.before, "abc");
  assert.equal(calls[1]!.after, "def");
  assert.equal(calls[1]!.endCheckpoint, 99);
  assert.deepEqual(await read(address, { direction: "received", start: 5 }), { rows: [], next: "next" });
  await assert.rejects(read(address, { direction: "sent", start: 5, cursor: "next" }));
});

test("the node budget limits starts even when each miss returns immediately", async () => {
  let now = 0;
  const read = walletMapReader(node({ getBalance: async () => ({ balance: { balance: "9007199254740993" } }) }), 1, () => now);
  assert.deepEqual(await read(address, { coin }), { balance: "9007199254740993" });
  await assert.rejects(read(peer, { coin }));
  now = 1001;
  await read(peer, { coin });
});

test("initial funding requires complete archive coverage and a direct first transaction", async () => {
  let earliest = 1;
  let checks = 0;
  let requests = 0;
  const tx = {
    sender: peer, status: { success: true }, digest: "1".repeat(32), checkpoint: "50", timestampMs: 100,
    transaction: { gasData: { owner: peer }, commands: [{ $kind: "TransferObjects" }] },
    balanceChanges: [{ address: peer, amount: "-10", coinType: SUI_COIN_TYPE },
      { address, amount: "9", coinType: SUI_COIN_TYPE }],
  };
  const archive = {
    query: async () => {
      checks++;
      return { data: { chainIdentifier: "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S",
        serviceConfig: { availableRange: { first: { sequenceNumber: earliest } } } } };
    },
    core: { listTransactions: async (options: Record<string, unknown>) => {
      requests++;
      assert.deepEqual(options.filter, { affectedAddress: address });
      assert.equal(options.limit, 1);
      assert.equal(options.order, "ascending");
      return { hasNextPage: true, transactions: [{ Transaction: tx }] };
    } },
  } as unknown as Parameters<typeof walletMapReader>[3];
  const read = walletMapReader(node({}), 10, Date.now, archive);
  const first = () => read(address, { direction: "first" });
  await assert.rejects(first());
  assert.equal(requests, 0);
  earliest = 0;
  assert.deepEqual(await first(), { rows: [{ from: peer, to: address, coinType: SUI_COIN_TYPE, amount: "9",
    digest: tx.digest, checkpoint: 50, timestampMs: 100 }], next: null });
  tx.transaction.commands[0]!.$kind = "Publish";
  assert.deepEqual(await first(), { rows: [], next: null });
  tx.transaction.commands[0]!.$kind = "TransferObjects";
  tx.transaction.gasData.owner = address;
  assert.deepEqual(await first(), { rows: [], next: null });
  assert.equal(checks, 2);
});
