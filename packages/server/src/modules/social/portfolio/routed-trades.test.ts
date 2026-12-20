import assert from "node:assert/strict";
import test from "node:test";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { createSocialRouteKit } from "../route-kit/route.ts";
import { reconcileSwap, ROUTER_EVENT } from "./reconcile-swap.ts";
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
  for (const arg of ["?other=1", "?before=" + zero + ".abc", "?before=" + address + ".!", "?before=x&before=y"]) {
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
