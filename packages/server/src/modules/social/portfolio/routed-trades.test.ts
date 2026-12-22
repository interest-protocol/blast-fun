import { assertReadOnlyStatement } from "@blast/core/modules/database/transaction.ts";
import { indexedMonth, indexedRecent } from "./indexed-month.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { createSocialRouteKit } from "../route-kit/route.ts";
import { bundleReader } from "./routed-bundle.ts";
import { historyPage, historyReader } from "./routed-history.ts";
import { readReceipt, reconcileSwap, ROUTER_EVENT } from "./reconcile-swap.ts";
import { archiveReader, createRoutedTradesRoute, routedPage } from "./routed-trades.ts";

const address = "0x" + "ab".repeat(32);
const zero = "0x" + "00".repeat(32);
const token = address + "::coin::COIN";
const digest = "1".repeat(32);
const change = (repr: string, amount: string, owner = address) => ({ coinType: { repr }, amount, owner: { address: owner } });
function tx() {
  const json = { from: SUI_COIN_TYPE.slice(2), target: token.slice(2), amount_in: "21", amount_out: "9007199254740993", fee_amount: "0", fee_rate: 0 };
  return {
    digest, sender: { address }, gasInput: { gasSponsor: { address } },
    effects: {
      status: "SUCCESS", timestamp: "2026-10-10T00:01:02.345Z", checkpoint: { sequenceNumber: 42 },
      gasEffects: { gasSummary: { computationCost: 2, storageCost: 7, storageRebate: 5 } },
      events: { pageInfo: { hasNextPage: false }, nodes: [{ contents: { type: { repr: String(ROUTER_EVENT) }, json } }] },
      balanceChanges: { pageInfo: { hasNextPage: false }, nodes: [change(token, json.amount_out, zero), change(SUI_COIN_TYPE, "-25")] },
    },
  };
}

test("external delivery keeps the exact receipt and never credits the payer", () => {
  const raw = tx();
  assert.deepEqual(reconcileSwap(raw, address), {
    payer: address, recipient: zero, input: { coin_type: SUI_COIN_TYPE, atoms: "21" },
    output: { coin_type: token, atoms: "9007199254740993" }, digest,
    timestamp: raw.effects.timestamp, checkpoint: 42, net_gas_mist: "4",
  });
  raw.effects.balanceChanges.nodes[0]!.owner.address = address;
  assert.equal(reconcileSwap(raw, address)?.recipient, address);
  raw.effects.gasEffects.gasSummary.storageRebate = 10;
  raw.effects.balanceChanges.nodes[1]!.amount = "-20";
  assert.equal(reconcileSwap(raw, address)?.net_gas_mist, "-1");
});

test("sales split gas from the wallet proceeds and support separate destinations", () => {
  const raw = tx();
  const event = raw.effects.events.nodes[0]!.contents.json;
  Object.assign(event, { from: token, target: SUI_COIN_TYPE, amount_out: "12" });
  raw.effects.balanceChanges.nodes = [change(token, "-21"), change(SUI_COIN_TYPE, "8")];
  assert.equal(reconcileSwap(raw, address)?.output.atoms, "12");
  raw.effects.balanceChanges.nodes = [change(token, "-21"), change(SUI_COIN_TYPE, "-4"), change(SUI_COIN_TYPE, "12", zero)];
  assert.equal(reconcileSwap(raw, address)?.recipient, zero);
});

test("incomplete, failed, ambiguous or unreconciled receipts stay out", () => {
  const edits: Array<(r: ReturnType<typeof tx>) => unknown> = [
    r => r.sender.address = zero, r => r.gasInput.gasSponsor.address = zero, r => r.effects.status = "FAILURE",
    r => r.effects.balanceChanges.pageInfo.hasNextPage = true, r => r.effects.events.pageInfo.hasNextPage = true,
    r => r.effects.events.nodes.push(r.effects.events.nodes[0]!),
    r => r.effects.events.nodes.push({ contents: { type: { repr: ROUTER_EVENT + "V3<" + token + ">" }, json: r.effects.events.nodes[0]!.contents.json } }),
    r => r.effects.events.nodes[0]!.contents.type.repr = zero + "::router::ConfirmSwapEvent",
    r => r.effects.events.nodes[0]!.contents.json.fee_amount = "1",
    r => r.effects.events.nodes[0]!.contents.json.amount_in = "bogus",
    r => r.effects.events.nodes[0]!.contents.json.amount_out = "9007199254740992",
    r => r.effects.balanceChanges.nodes[1]!.amount = "-21", r => r.effects.balanceChanges.nodes[0]!.owner.address = "0x0",
    r => r.effects.balanceChanges.nodes.push(change(token, "1")),
    r => r.effects.gasEffects.gasSummary.storageCost = Number.MAX_SAFE_INTEGER + 1,
    r => r.digest = "bad", r => r.effects.timestamp = "now",
  ];
  for (const edit of edits) {
    const raw = tx();
    edit(raw);
    assert.equal(reconcileSwap(raw, address), null, String(edit));
  }
});

function result(...rows: ReturnType<typeof tx>[]) {
  return { data: { events: {
    nodes: rows.map(transaction => ({ transaction })),
    pageInfo: { startCursor: "AA+B/", hasPreviousPage: true },
  } } };
}

test("newest first, duplicate receipts once, even an empty match page advances", () => {
  const older = tx();
  older.digest = "1".repeat(31) + "2";
  const page = routedPage(result(older, tx(), tx()), address, null);
  assert.deepEqual(page.trades.map(t => t.digest), [digest, older.digest]);
  assert.equal(page.skipped, 1);
  older.effects.status = "FAILURE";
  const empty = routedPage(result(older), address, null);
  assert.equal(empty.trades.length, 0);
  assert.equal(empty.next, address + ".AA+B/");
  assert.throws(() => routedPage(result(tx()), address, "AA+B/"));
  assert.throws(() => routedPage({ ...result(tx()), errors: [{}] }, address, null));
});

test("visibility before cache, shared concurrent loads, scoped pagination and errors", async () => {
  let visible = true;
  const calls: (string | null)[] = [];
  const unused = () => { throw new Error("identity or database read"); };
  const origin = "https://blast.fun";
  const handler = createRoutedTradesRoute(createSocialRouteKit({
    expectedOrigin: origin, verifyAccessToken: unused, accounts: { resolve: unused, resolveWallet: unused },
    limiter: new MemoryRateLimiter(), tradingVisible: () => visible, primary: unused, metricSampleRate: 0,
  }), async (wallet, before) => {
    assert.equal(wallet, address);
    calls.push(before);
    return before ? { errors: [{}] } : result(tx());
  });
  const read = (suffix = "") => handler(new Request(origin + "/api/social/wallets/" + address + "/routed-trades" + suffix), testClient("203.0.113.9"));
  for (const arg of ["?other=1", "?bundle=1", "?bundle=2&history=5", "?bundle=1&history=5&before=x", "?before=" + zero + ".abc", "?before=" + address + ".!", "?before=x&before=y"]) {
    assert.equal((await read(arg)).status, 400);
  }
  assert.deepEqual(calls, []);
  const responses = await Promise.all([read(), read()]);
  assert.deepEqual(responses.map(r => r.status), [200, 200]);
  assert.deepEqual(calls, [null]);
  assert.equal((await read("?before=" + encodeURIComponent(address + ".AA+B/"))).status, 503);
  assert.deepEqual(calls, [null, "AA+B/"]);
  visible = false;
  assert.equal((await read()).status, 404);
});

test("archive failure and request budget cannot become an empty activity list", async () => {
  let count = 0;
  let time = 0;
  const reader = archiveReader(1, () => time, {
    async query() { count++; throw new Error("timeout"); },
  });
  await assert.rejects(reader(address, null));
  await assert.rejects(reader(address, null));
  assert.equal(count, 1);
  time += 1000;
  await assert.rejects(reader(address, null));
  assert.equal(count, 2);
});

test("the archive distinguishes output without a credit and a separate SUI change", () => {
  const raw = tx();
  raw.effects.balanceChanges.nodes.shift();
  const partial = readReceipt(raw, address);
  assert.equal(partial?.recipient, null);
  assert.equal(partial && "evidence" in partial && partial.evidence, "output_unconfirmed");
  assert.equal(reconcileSwap(raw, address), null);
  raw.effects.balanceChanges.nodes[0]!.amount = "-30";
  assert.equal(readReceipt(raw, address), null);
  const extra = tx();
  extra.effects.balanceChanges.nodes.push(change(SUI_COIN_TYPE, "3", zero));
  assert.equal(reconcileSwap(extra, address), null);
  for (const delta of ["-25", "-28"]) {
    extra.effects.balanceChanges.nodes[1]!.amount = delta;
    const record = readReceipt(extra, address);
    assert.equal(record && "extra_credit" in record && record.extra_credit.atoms, "3");
    assert.equal(record?.recipient, zero);
    assert.ok(record && "extra_recipient" in record);
    assert.equal(record.extra_recipient, zero);
    assert.equal(record.paid_atoms, delta === "-25" ? "21" : "24");
  }
  extra.effects.balanceChanges.nodes[1]!.amount = "-25";
  extra.effects.balanceChanges.nodes[2]!.coinType.repr = address + "::other::OTHER";
  const third = readReceipt(extra, address);
  assert.equal(third && "extra_credit" in third && third.extra_credit.coin_type, address + "::other::OTHER");
  extra.effects.balanceChanges.nodes[1]!.amount = "-29";
  assert.equal(readReceipt(extra, address), null);
});

test("checkpoint windows stop at a dense page and keep an exact cursor even across skipped events", () => {
  const dense = result(tx()).data.events;
  const prior = { nodes: [], pageInfo: { startCursor: null, hasPreviousPage: false } };
  const page = { data: { checkpoint: { sequenceNumber: 90000 }, p0: prior, p1: dense, tail: { nodes: [] } } };
  const read = () => historyPage(page, address, { upper: 90000, before: null });
  assert.equal(read().next, address + ".60000.AA+B/");
  dense.nodes[0]!.transaction.effects.status = "FAILURE";
  assert.equal(read().skipped, 1);
  assert.equal(read().next, address + ".60000.AA+B/");
  assert.throws(() => historyPage({ data: { ...page.data, p0: dense } }, address, { upper: 60000, before: "AA+B/" }));
  dense.nodes[0]!.transaction.effects.checkpoint.sequenceNumber = 60001;
  assert.throws(read);
  page.data.checkpoint.sequenceNumber = 89999;
  assert.throws(read);
});

test("warm history reuses only complete pages for this payer and cursor, expires and fails closed", async () => {
  let reads = 0, clock = 0;
  const read = historyReader(async () => {
    reads++;
    const p0 = result(tx()).data.events;
    p0.pageInfo.hasPreviousPage = false;
    return { data: { checkpoint: { sequenceNumber: 50000 }, p0, tail: { nodes: [] } } };
  }, "", undefined, () => clock);
  const params = new URLSearchParams("history=50");
  await Promise.all([read(address, params), read(address, params)]);
  clock = 120000;
  assert.equal((await read(address, params)).trades.length, 1);
  assert.equal(reads, 1);
  assert.equal((await read(zero, params)).trades.length, 0);
  for (const input of ["history=0", "history=3.5", "history=50&history=3", "history=50&before=" + zero + ".48", "history=50&before=" + address + ".51"]) {
    await assert.rejects(read(address, new URLSearchParams(input)));
  }
  assert.equal(reads, 2);
  clock += 900001;
  await read(address, params);
  assert.equal(reads, 3);
});

test("an empty or short continuation fails even when a head at the same height is cached", async () => {
  const page = result(tx()).data.events;
  page.pageInfo.hasPreviousPage = false;
  const read = historyReader(async () => ({
    data: { checkpoint: { sequenceNumber: 50000 }, p0: page, tail: { nodes: [] } },
  }), "");
  const params = new URLSearchParams("history=50");
  assert.equal((await read(address, params)).trades.length, 1);
  params.set("before", address + ".50");
  await assert.rejects(read(address, params));
  page.nodes = [];
  params.set("before", address + ".50.QQ==");
  await assert.rejects(read(address, params));
  page.nodes = result(tx()).data.events.nodes;
  page.nodes[0]!.transaction.effects.status = "FAILURE";
  assert.equal((await read(address, params)).skipped, 1);
});

test("packing cached pages stops on an overlapping digest or cyclic cursor", async () => {
  for (const cycle of [true, false]) {
    const read = historyReader(async (_, before) => {
      const row = tx();
      if (cycle) row.effects.status = "FAILURE";
      const p0 = result(row).data.events;
      p0.pageInfo.startCursor = before === "A" ? "B" : cycle ? "A" : "C";
      return { data: { checkpoint: { sequenceNumber: 50 }, p0, tail: { nodes: [] } } };
    }, "");
    const params = new URLSearchParams("history=50");
    params.set("before", address + ".50.B");
    await read(address, params);
    params.set("before", address + ".50.A");
    await assert.rejects(read(address, params));
  }
});

function replica(rows: unknown[]) {
  return () => ({ read: async (sql: string, values?: readonly unknown[]) => {
    assert.match(sql, /chain_read_v1\.wallet_route_history/);
    assert.deepEqual(values, [address, 42, 901]);
    return { rows } as never;
  } });
}

test("completed intervals keep skipped rows, deduplicate receipts and stop before the archive anchor", async () => {
  const valid = { checkpoint: "42", floor_cp: "20", proof: tx() };
  const database = replica([valid, valid, { ...valid, proof: { ...tx(), effects: { ...tx().effects, status: "FAILURE" } } }, { ...valid, checkpoint: "20" }]);
  const read = historyReader(async () => assert.fail("unexpected archive read"), "", undefined, Date.now, database);
  const page = await read(address, new URLSearchParams("history=50&before=" + address + ".42"));
  assert.equal(page.trades.length, 1);
  assert.equal(page.trades[0]?.recipient, zero);
  assert.equal(page.skipped, 2);
  assert.equal(page.next, address + ".20");
});

test("checkpoint splits, missing ranges, replica failure and opaque cursors return to the archive", async () => {
  const valid = { checkpoint: "42", floor_cp: "0", proof: tx() };
  const block = result(tx()).data.events;
  block.pageInfo.hasPreviousPage = false;
  const cases = [
    replica([]), replica([{ ...valid, proof: null }]), replica([{ ...valid, checkpoint: "41" }]), replica([{ ...valid, floor_cp: "20" }]),
    replica(Array(901).fill(valid)), () => { throw new Error("replica unavailable"); },
  ];
  for (const database of cases) {
    let calls = 0;
    const read = historyReader(async () => {
      calls++;
      return { data: { checkpoint: { sequenceNumber: 50 }, p0: block, tail: { nodes: [] } } };
    }, "", undefined, Date.now, database);
    for (const suffix of ["", "&before=" + address + ".42", "&before=" + address + ".42.QQ=="]) {
      assert.equal((await read(address, new URLSearchParams("history=50" + suffix))).trades.length, 1);
    }
    assert.equal(calls, 3);
  }
});

test("an overflowing checkpoint is served entirely by the next page", async () => {
  const row = { checkpoint: "42", floor_cp: "0", proof: tx() };
  const database = replica([row, ...Array(900).fill({ ...row, checkpoint: "41" })]);
  const read = historyReader(async () => assert.fail("unexpected archive read"), "", undefined, Date.now, database);
  const page = await read(address, new URLSearchParams("history=50&before=" + address + ".42"));
  assert.equal(page.next, address + ".41");
  assert.equal(page.trades.length, 1);
  assert.equal(page.skipped, 0);
});

function head(next: string | null = address + ".42") {
  return { scope: "single_router_history" as const, through: 50, address, trades: [], skipped: 0, next };
}

test("bundle uses an exact checkpoint once, preserving the excluded floor time and evidence", async () => {
  const prior = tx();
  prior.digest = "1".repeat(31) + "2";
  prior.effects.checkpoint.sequenceNumber = 20;
  prior.effects.timestamp = "2026-09-10T00:01:02.345Z";
  const valid = { checkpoint: "42", floor_cp: "20", proof: tx() };
  let reads = 0;
  const bundle = bundleReader(() => {
    reads++;
    return replica([valid, valid, { ...valid, checkpoint: "20", proof: prior }])();
  });
  const start = head();
  const [first, second] = await Promise.all([bundle(start), bundle(start)]);
  assert.deepEqual(first, second);
  assert.equal(first.indexed.length, 1);
  assert.equal(first.indexed[0]?.next, address + ".20");
  assert.equal(first.indexed[0]?.skipped, 1);
  assert.deepEqual(first.indexed[0]?.trades, [readReceipt(tx(), address)]);
  assert.equal(first.before_ms, Date.parse(prior.effects.timestamp));
  assert.equal(start.trades.length, 0);
  assert.equal((await bundle({ ...start, through: 51 })).indexed.length, 1);
  assert.equal(reads, 1);
});

test("bundle cannot skip an opaque cursor, an incomplete interval, or an overlapping receipt", async () => {
  const valid = { checkpoint: "42", floor_cp: "0", proof: tx() };
  let reads = 0;
  const bundle = bundleReader(() => replica(++reads === 1 ? [] : [valid])());
  for (const token of [null, address + ".42.opaque", address + ".60", zero + ".42"]) {
    assert.equal((await bundle(head(token))).indexed.length, 0);
  }
  assert.equal(reads, 0);
  assert.deepEqual(await bundle(head()), { head: head(), indexed: [], before_ms: null });
  assert.equal((await bundle(head())).indexed.length, 1);
  assert.equal((await bundle({ ...head(), trades: [readReceipt(tx(), address)!] })).indexed.length, 0);
  assert.equal(reads, 2);
});

test("a contradictory excluded proof cannot claim the start was reached", async () => {
  for (const [id, timestamp] of [
    [digest, "2026-09-10T00:01:02.345Z"],
    ["1".repeat(31) + "2", "2026-12-10T00:01:02.345Z"],
    ["1".repeat(31) + "2", "1970-01-01T00:00:00.000Z"],
  ] as const) {
    const prior = tx();
    prior.digest = id;
    prior.effects.checkpoint.sequenceNumber = 20;
    prior.effects.timestamp = timestamp;
    const bundle = bundleReader(replica([{ checkpoint: "42", floor_cp: "20", proof: tx() },
      { checkpoint: "20", floor_cp: "20", proof: prior }]));
    const response = await bundle(head());
    assert.equal(response.before_ms, null);
    assert.equal(response.indexed[0]?.next, address + ".20");
  }
});

test("the indexed month requires a contiguous owner range, correct payer and complete floor", async () => {
  const ms = Date.parse(tx().effects.timestamp);
  const position = { checkpoint: "42", ordinal: "1", proof: tx(), through_cp: "50", finished: "41", floor_cp: "0" };
  const read = (...rows: object[]) => indexedMonth({ read: async (sql: string, values: readonly unknown[]) => {
    assertReadOnlyStatement(sql);
    assert.match(sql, /chain_read_v1.wallet_route_live/);
    assert.deepEqual(values, [address, 49, 3601]);
    return { rows };
  } } as unknown as ReadableDatabase, address, 49, ms - 5000, ms + 100);
  const saved = await read(position);
  assert.deepEqual(saved?.trades, [readReceipt(position.proof, address)]);
  assert.equal(saved?.through, 49);
  const empty = { ...position, checkpoint: null, ordinal: null, proof: null };
  assert.deepEqual((await read(empty))?.trades, []);
  assert.equal(await read(), null);
  for (const mismatch of [{ through_cp: "48" }, { checkpoint: "43" }, { floor_cp: "20" },
    { floor_cp: "42" }, { proof: null },
    { proof: { ...tx(), sender: { address: zero } } }]) {
    assert.equal(await read({ ...position, ...mismatch }), null);
  }
  assert.equal(await read(position, { ...position, ordinal: "2" }), null);
  assert.equal(await read(position, empty), null);
  const older = tx();
  older.digest = "11111111111111111111111111111112";
  older.effects.checkpoint.sequenceNumber = 21;
  older.effects.timestamp = new Date(ms - 5000).toISOString();
  for (const cp of [42, 49]) {
    older.effects.checkpoint.sequenceNumber = cp;
    const bad = { ...position, ordinal: "2", checkpoint: String(cp), proof: older };
    assert.equal(await (cp === 49 ? read(bad) : read(position, bad)), null);
  }
  older.effects.checkpoint.sequenceNumber = 21;
  const epoch = { ...older, effects: { ...older.effects, timestamp: new Date(0).toISOString() } };
  assert.equal(await read({ ...position, checkpoint: "21", proof: epoch }), null);
  const anchored = await read({ ...position, floor_cp: "21" }, { ...position, floor_cp: "21", checkpoint: "21", proof: older });
  assert.equal(anchored?.trades.length, 1);
  assert.equal(anchored?.after_ms, ms - 5000);
});

test("recent reads stop before a split checkpoint, and never certify gaps or dense first blocks", async () => {
  const ms = Date.parse(tx().effects.timestamp);
  const position = { checkpoint: "42", ordinal: "1", proof: tx(), through_cp: "50", finished: "41", floor_cp: "0" };
  const read = (...rows: object[]) => indexedRecent({ read: async (sql: string, values: readonly unknown[]) => {
    assertReadOnlyStatement(sql);
    assert.deepEqual(values, [address, 49, 51]);
    return { rows };
  } } as unknown as ReadableDatabase, address, 49, ms + 100);
  const boundary = { ...position, checkpoint: "41" };
  const page = await read(position, ...Array(50).fill(boundary));
  assert.deepEqual(page?.trades, [readReceipt(position.proof, address)]);
  assert.equal(page?.next, address + ".41");
  assert.equal((await read(position))?.next, null);
  assert.equal(await read(...Array(51).fill(position)), null);
  assert.equal(await read({ ...position, floor_cp: "20" }), null);
  assert.equal(await read({ ...position, through_cp: "48" }), null);
  assert.equal(await read({ ...position, proof: null }), null);
  assert.equal(await read(position, { ...position, ordinal: "2" }), null);
  assert.deepEqual((await read({ ...position, checkpoint: null, ordinal: null, proof: null }))?.trades, []);
});

test("one scroll requests one archive window, never packs cached successors", async () => {
  const read = historyReader(async (_, before, query) => {
    assert.doesNotMatch(query!, /p1:/);
    const raw = tx();
    raw.effects.checkpoint.sequenceNumber = before ? 61000 : 62000;
    const p0 = result(raw).data.events;
    p0.pageInfo.hasPreviousPage = !before;
    return { data: { checkpoint: { sequenceNumber: 70000 }, p0, tail: { nodes: [] } } };
  }, "");
  const params = new URLSearchParams("history=65000&page=1");
  const first = await read(address, params);
  assert.ok(first.next);
  const next = new URLSearchParams(params);
  next.set("before", first.next);
  assert.equal((await read(address, next)).next, null);
  assert.deepEqual(await read(address, params), first);
  await assert.rejects(read(address, new URLSearchParams("history=65000&page=2")));
  await assert.rejects(read(address, new URLSearchParams("history=65000&page=1&page=1")));
});
