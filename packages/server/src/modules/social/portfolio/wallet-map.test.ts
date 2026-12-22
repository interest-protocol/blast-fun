import assert from "node:assert/strict";
import test from "node:test";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { createSocialRouteKit } from "../route-kit/route.ts";
import { createWalletMapRoute, paymentRows, walletMapReader } from "./wallet-map.ts";

const address = "0x" + "ab".repeat(32);
const peer = "0x" + "cd".repeat(32);
const coin = peer + "::coin::COIN";
const unused = () => { throw new Error("unexpected lookup"); };
const origin = "https://blast.fun";
const third = "0x" + "ef".repeat(32);
const gasUsed = { computationCost: "2", storageCost: "3", storageRebate: "1", nonRefundableStorageFee: "0" };
type Payment = Parameters<typeof paymentRows>[0];
/** A plain SUI send of 9 that cost its sender 4 in gas. */
const payment = (changes: Record<string, unknown> = {}, owner = address, commands: object[] = [{ $kind: "TransferObjects" }]) => ({
  sender: address, digest: "1".repeat(32), checkpoint: "50", timestampMs: 100, effects: { gasUsed },
  transaction: { gasData: { owner }, commands },
  balanceChanges: [{ address, amount: "-13", coinType: SUI_COIN_TYPE }, { address: peer, amount: "9", coinType: SUI_COIN_TYPE }],
  ...changes,
}) as unknown as Payment;
const paid = (tx: Payment) => paymentRows(tx).map(({ to, coinType, amount }) => [to, coinType, amount]);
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

test("a payment follows the indexer's rules: a sponsored send counts, its fee and any trade do not", () => {
  const sui = [[peer, SUI_COIN_TYPE, "9"]];
  assert.deepEqual(paid(payment()), sui);
  // The sponsor lost 4 in gas and nothing else, so its side is not a payment and does not make the send a trade.
  assert.deepEqual(paid(payment({ balanceChanges: [{ address, amount: "-9", coinType: SUI_COIN_TYPE },
    { address: peer, amount: "9", coinType: SUI_COIN_TYPE }, { address: third, amount: "-4", coinType: SUI_COIN_TYPE }] }, third)), sui);
  // A sponsor can end up ahead when old storage is freed. That is a refund, never money from the sender.
  assert.deepEqual(paid(payment({ effects: { gasUsed: { ...gasUsed, storageRebate: "25" } }, balanceChanges: [{ address, amount: "-9", coinType: coin },
    { address: peer, amount: "9", coinType: coin }, { address: third, amount: "20", coinType: SUI_COIN_TYPE }] }, third)), [[peer, coin, "9"]]);
  // Short and padded names are the same coin and the same wallet.
  assert.deepEqual(paid(payment({ balanceChanges: [{ address, amount: "-13", coinType: "0x2::sui::SUI" }, { address: peer, amount: "9", coinType: "0x2::sui::SUI" }] })), sui);
  const swap = [{ address, amount: "-13", coinType: SUI_COIN_TYPE }, { address: peer, amount: "9", coinType: SUI_COIN_TYPE },
    { address: peer, amount: "-5", coinType: coin }];
  assert.deepEqual(paid(payment({ balanceChanges: swap })), [], "the receiver paid in another coin");
  assert.deepEqual(paid(payment({ balanceChanges: [...swap, { address, amount: "5", coinType: coin }] })), []);
  assert.deepEqual(paid(payment({ balanceChanges: [{ address, amount: "-8", coinType: SUI_COIN_TYPE },
    { address: third, amount: "-5", coinType: SUI_COIN_TYPE }, { address: peer, amount: "9", coinType: SUI_COIN_TYPE }] })), [], "two wallets paid in");
});

test("every framework call that only splits, joins or sends the signer's coins is a plain send", () => {
  const call = (name: string, at = "0x2") => {
    const [module, fn] = name.split("::");
    return paid(payment({}, address, [{ $kind: "MoveCall", MoveCall: { package: at, module, function: fn } }, { $kind: "TransferObjects" }])).length;
  };
  for (const name of ["coin::split", "coin::into_balance", "balance::split", "pay::split_and_transfer", "funds_accumulator::withdrawal_split",
    "coin::send_funds", "sui::transfer", "object::id_from_address"]) assert.equal(call(name), 1, name);
  assert.equal(call("option::none", "0x" + "1".padStart(64, "0")), 1);
  for (const name of ["kiosk::withdraw", "table::remove", "dynamic_field::remove"]) assert.equal(call(name), 0, name);
  assert.equal(call("coin::split", peer), 0, "another package's coin module");
  assert.equal(paid(payment({}, address, [{ $kind: "MakeMoveVec" }, { $kind: "TransferObjects" }])).length, 1);
});

test("cursor direction, earlier sender cutoff, payment evidence and exclusions", async () => {
  const calls: Record<string, unknown>[] = [];
  const tx = payment({ balanceChanges: [{ address, amount: "-13", coinType: SUI_COIN_TYPE },
    { address: peer, amount: "9", coinType: SUI_COIN_TYPE }, { address: peer, amount: "1", coinType: coin }] });
  const read = walletMapReader(node({ listTransactions: async (o: Record<string, unknown>) => {
    calls.push(o);
    return { hasNextPage: true, endCursor: "next", transactions: [
      { Transaction: payment({}, address, [{ $kind: "Publish" }]) },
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
  const funding = (amount: string) => payment({ sender: peer, balanceChanges: [{ address: peer, amount: "-" + (BigInt(amount) + 4n), coinType: SUI_COIN_TYPE },
    { address, amount, coinType: SUI_COIN_TYPE }] }, peer);
  let pages: object[][] = [[]];
  const archive = {
    query: async () => {
      checks++;
      return { data: { chainIdentifier: "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S",
        serviceConfig: { availableRange: { first: { sequenceNumber: earliest } } } } };
    },
    core: { listTransactions: async (options: Record<string, unknown>) => {
      requests++;
      const at = Number(options.after ?? 0);
      assert.deepEqual(options, { filter: { affectedAddress: address }, order: "ascending", limit: [10, 40][at], after: at ? String(at) : undefined,
        include: { transaction: true, balanceChanges: true, effects: true }, signal: options.signal });
      return { hasNextPage: true, endCursor: String(at + 1), transactions: pages[at] };
    } },
  } as unknown as Parameters<typeof walletMapReader>[3];
  const read = walletMapReader(node({}), 100, Date.now, archive);
  const first = () => read(address, { direction: "first" });
  await assert.rejects(first());
  assert.equal(requests, 0);
  earliest = 0;
  await assert.rejects(first(), "a page that promises more and holds nothing");
  const found = async (...page: object[]) => { pages = [page]; return oldest(); };
  const oldest = async () => (await first() as { rows: { from: string; amount: string }[] }).rows.map(({ from, amount }) => [from, amount]);
  const real = { Transaction: funding("100000000") };
  assert.deepEqual(await found(real), [[peer, "100000000"]]);
  assert.deepEqual(await found({ Transaction: funding("99999999") }, real), [], "dust names nobody, and the wallet already holds SUI after it");
  assert.deepEqual(await found({ Transaction: payment({ sender: third, balanceChanges: [{ address: third, amount: "-1", coinType: coin },
    { address, amount: "1", coinType: coin }] }, third) }, real), [[peer, "100000000"]], "a coin sent first proves nothing about who funded it");
  assert.deepEqual(await found({ Transaction: { ...funding("100000000"), transaction: { gasData: { owner: peer }, commands: [{ $kind: "Publish" }] } } }, real), [], "SUI out of a contract");
  const failed = (sender: string, ...balanceChanges: object[]) => ({ FailedTransaction: { sender, balanceChanges } });
  assert.deepEqual(await found(failed(address), real), [], "the wallet acted first");
  assert.deepEqual(await found(failed(third), real), [[peer, "100000000"]]);
  assert.deepEqual(await found(failed(third, { address, amount: "7", coinType: "0x2::sui::SUI" }), real), [], "a refund for a failed transaction it paid for");
  const batch = (others: number) => ({ Transaction: payment({ sender: peer, balanceChanges: [
    { address: peer, amount: String(-100_000_000 * (others + 1) - 4), coinType: SUI_COIN_TYPE }, { address, amount: "100000000", coinType: SUI_COIN_TYPE },
    ...Array.from({ length: others }, (_, n) => ({ address: "0x" + String(n).padStart(64, "0"), amount: "100000000", coinType: SUI_COIN_TYPE }))] }, peer) });
  assert.deepEqual(await found(batch(3)), [[peer, "100000000"]], "four wallets at once");
  assert.deepEqual(await found(batch(4)), [], "five is a payout and funds nobody");
  // Ten sends that decide nothing: the rest of the indexer's 50 is read, and no more.
  const quiet = Array.from({ length: 10 }, () => failed(third));
  pages = [quiet, [real]];
  assert.deepEqual(await oldest(), [[peer, "100000000"]]);
  pages = [quiet, quiet, [real]];
  requests = 0;
  assert.deepEqual(await oldest(), []);
  assert.equal(requests, 2);
  assert.equal(checks, 2);
});
