import assert from "node:assert/strict";
import test from "node:test";
import { evidenceFixture, linksFixture } from "./linked-holders.example-data.ts";
import { flowStrength } from "./wallet-connections.ts";
import { orderRecipients, DEFAULT_LAYERS, WALLET_LAYERS, primaryHoldings, groupPreview, secondHop, trailBalances, walletTrail, type Flow } from "./wallet-layers.ts";
import { evidence, SUI } from "./wallet-activity.ts";
import { walletRoles } from "./wallet-roles.ts";

const full = evidenceFixture();
const source = full.holders[5]!.funder!;
const a = full.holders[5]!.address;
const b = full.holders[8]!.address;
const deep = { funding: "2", sent: "2" } as const;

function send(from: string, to: string, kind: Flow["kind"] = "transfer", digest = from + to): Flow {
  const at = { digest, timestampMs: 1, checkpoint: 12, txSlot: null };
  return { kind, from, to, coinType: SUI, amount: 20n, count: 1, first: at, last: at };
}

test("a shared first funder counts once even with zero coins and two receipts", () => {
  const trail = walletTrail(full, [a, b], DEFAULT_LAYERS);
  assert.deepEqual(trail.members, [a, b, source.address]);
  assert.equal(trail.rows.length, 2);
  assert.equal(flowStrength(trail.rows), "Weak");
  const sum = full.holders[5]!.balance + full.holders[8]!.balance;
  for (const balance of [0n, 123n]) {
    const total = trailBalances(full, trail.members, new Map([[source.address, balance], [a, 555n]]));
    assert.equal(total.balance, sum + balance);
    assert.equal(total.missing, 0);
  }
  assert.equal(trailBalances(full, trail.members, new Map()).missing, 1);
  assert.deepEqual(walletTrail(full, [a, b], { ...DEFAULT_LAYERS, funding: "0" }).members, [a, b]);
});

test("tiers walk two hops independently, without collecting siblings or inflating cycles", () => {
  const links = linksFixture([]);
  const rows = [send("p", "a", "funded"), send("q", "p", "funded"), send("r", "q", "funded"),
    send("p", "sibling"), send("a", "b"), send("b", "c"), send("c", "d"), send("b", "a")];
  const view = walletTrail(links, ["a", "a"], deep, rows);
  assert.deepEqual([...view.tiers], [["a", 0], ["p", -1], ["q", -2], ["b", 1], ["c", 2]]);
  assert.equal(flowStrength(view.rows), "Mixed");
  assert.deepEqual(walletTrail(links, ["a"], { funding: "0", sent: "1" }, rows).members, ["a", "b"]);
  assert.deepEqual(walletTrail(links, ["a"], DEFAULT_LAYERS, rows).members, ["a", "p"]);
});

test("only reciprocal payments with distinct evidence are strong", () => {
  const out = send(a, b);
  assert.equal(flowStrength([{ ...out, count: 10 }]), "Weak");
  assert.equal(flowStrength([out, send(b, a, "transfer", out.first.digest!)]), "Weak");
  assert.equal(flowStrength([out, send(b, a)]), "Strong");
  assert.equal(flowStrength([out, send(b, a, "gas")]), "Weak");
});

test("burn and service wallets cannot bridge layers", () => {
  const h = full.holders[0]!;
  for (const blocked of [h.funder!.address, full.holders[2]!.address, "0x0", "0x000dead"]) {
    const view = walletTrail(full, [a], deep, [send(a, blocked), send(blocked, "other")]);
    assert.ok(!view.members.includes(blocked) && !view.members.includes("other"));
  }
});

test("API evidence preserves large payments and identifies verified initial funding", () => {
  const payment = { digest: "tx", from: a, to: b, timestampMs: 1, checkpoint: 24, amount: "9007199254740993", coinType: SUI };
  const flow = evidence(payment, true);
  assert.equal(flow.kind, "funded");
  assert.equal(flow.observed, undefined);
  assert.equal(flow.amount, 9007199254740993n);
  assert.equal(flow.first.digest, "tx");
  assert.equal(evidence(payment, false).kind, "transfer");
});

test("the first funder can also be a recipient with their own second hop", () => {
  const links = linksFixture([]);
  const rows = [send("p", "a", "funded"), send("a", "p")];
  const view = walletTrail(links, ["a"], deep, rows);
  assert.deepEqual(view.members, ["a", "p"]);
  assert.deepEqual(secondHop(view, deep, new Set()), [
    { address: "p", upstream: true, before: 12 }, { address: "p", upstream: false },
  ]);
});

test("the closed row includes a mapped funder's coins and excludes unavailable balances", () => {
  const links = linksFixture([[0, 1]]);
  const group = links.clusters[0]!;
  const holders = links.holders.map((h, i) => i === 0 ? { ...h, funder: { ...source, address: links.holders[2]!.address, isHolder: true } } : h);
  const preview = groupPreview({ ...links, holders }, group.members);
  assert.equal(preview.balance, group.balance + holders[2]!.balance);
  assert.equal(preview.members.length, 3);
  assert.equal(preview.missing, 0);
  assert.equal(groupPreview(full, [a, b]).missing, 1);
});

test("wallet focus shows direct money in and out while group focus keeps reciprocal holdings separate", () => {
  const links = linksFixture([]);
  const rows = [send("p", "a", "funded"), send("a", "b"), send("b", "a"), send("a", "c"), send("c", "d")];
  const balances = new Map([["a", 9n], ["b", 7n], ["p", 0n], ["c", 1n]] as const);
  const local = walletTrail(links, ["a"], WALLET_LAYERS, rows);
  assert.deepEqual(local.members, ["a", "p", "b", "c"]);
  assert.deepEqual(primaryHoldings({ ...local, balances }, false), { count: 1, strong: false, balance: 9n });
  const group = walletTrail(links, ["a", "b", "c"], DEFAULT_LAYERS, rows);
  assert.deepEqual(primaryHoldings({ ...group, balances }, true), { count: 2, strong: true, balance: 16n });
  assert.equal(trailBalances(links, group.members, balances).balance, 17n);
  assert.equal(primaryHoldings({ ...local, balances: new Map() }, false).balance, undefined);
});

test("an aggregate sharing the first funding receipt keeps the funder in either order", () => {
  const links = linksFixture([]);
  const funding = send("p", "a", "funded");
  const total = { ...send("p", "a", "asset_transfer"), count: 2, amount: 40n };
  for (const extra of [[funding, total], [total, funding]]) {
    const view = walletTrail(links, ["a"], deep, extra);
    assert.deepEqual(view.members, ["a", "p"]);
    assert.equal(view.rows.length, 1);
    assert.equal(view.rows[0]!.firstFunding, 20n);
    assert.equal(view.rows[0]!.amount, 40n);
    assert.deepEqual(secondHop(view, deep, new Set()), [{ address: "p", upstream: true, before: 12 }]);
  }
});

test("the same wallet keeps its role across incoming, returned and onward payments", () => {
  const tiers = new Map([["source", -2], [a, -1], [b, 0], ["dev", 1], ["other", 1], ["end", 2]] as const);
  const rows = [send("source", a, "funded"), { ...send(a, b, "funded"), observed: true },
    send(b, a), send(b, "dev"), send(b, "other"), send("dev", "end")];
  const roles = walletRoles({ tiers, rows }, "dev");
  assert.deepEqual([...roles.values()], [
    { label: "Funder · 2", tone: "incoming" },
    { label: "Earlier sender", tone: "incoming" },
    { label: "This wallet", tone: "focus" },
    { label: "DEV", tone: "developer" },
    { label: "Recipient", tone: "outgoing" },
    { label: "Recipient · 2", tone: "outgoing" },
  ]);
  assert.equal(walletRoles({ tiers, rows }, b).get(b)?.tone, "developer");
});

test("one-way group payments distinguish sender and recipient without assigning a direction to mutual holders", () => {
  const tiers = new Map([[a, 0], [b, 0]] as const);
  const roles = walletRoles({ tiers, rows: [send(a, b)] }, null);
  assert.equal(roles.get(a)?.label, "Sender");
  assert.equal(roles.get(b)?.label, "Recipient");
  const mutual = walletRoles({ tiers, rows: [send(a, b), send(b, a)] }, null);
  assert.equal(mutual.get(a)?.tone, "holder");
  assert.equal(mutual.get(b)?.tone, "holder");
});

test("the visible parents get a second-hop arrow first without dropping hidden branches", () => {
  const view = walletTrail(linksFixture([]), ["root"], deep, [
    send("root", "off"), send("root", "dev"), send("root", "b"),
    send("off", "z"), send("dev", "one"), send("dev", "two"), send("b", "three"),
  ]);
  assert.deepEqual(orderRecipients(view, ["z", "one", "two", "three"], ["dev", "b"]), ["one", "three", "two", "z"]);
});
