import assert from "node:assert/strict";
import test from "node:test";
import { evidenceFixture, linksFixture } from "./linked-holders.example-data.ts";
import { paidWays } from "./wallet-connections.ts";
import { pairAmount, flowOrder, keyWallets, DEFAULT_LAYERS, WALLET_LAYERS, ownHoldings, ownTrail, sharedWallet, trailBalances, walletTrail, type Flow } from "./wallet-layers.ts";
import { evidence, SUI } from "./wallet-activity.ts";
import { walletRoles } from "./wallet-roles.ts";

const full = evidenceFixture();
const source = full.holders[5]!.funder!;
const a = full.holders[5]!.address;
const b = full.holders[8]!.address;


function send(from: string, to: string, kind: Flow["kind"] = "transfer", digest = from + to): Flow {
  const at = { digest, timestampMs: 1, checkpoint: 12, txSlot: null };
  return { kind, from, to, coinType: SUI, amount: 20n, count: 1, first: at, last: at };
}

test("a shared first funder counts once even with zero coins and two receipts", () => {
  const trail = walletTrail(full, [a, b], DEFAULT_LAYERS);
  assert.deepEqual(trail.members, [a, b, source.address]);
  assert.equal(trail.rows.length, 2);
  assert.equal(paidWays(trail.rows), "One way");
  const sum = full.holders[5]!.balance + full.holders[8]!.balance;
  for (const balance of [0n, 123n]) {
    const total = trailBalances(full, trail.members, new Map([[source.address, balance], [a, 555n]]));
    assert.equal(total.balance, sum + balance);
    assert.equal(total.missing, 0);
  }
  assert.equal(trailBalances(full, trail.members, new Map()).missing, 1);
  assert.deepEqual(walletTrail(full, [a, b], { ...DEFAULT_LAYERS, funding: "0" }).members, [a, b]);
});

test("only direct funders and recipients appear, without siblings, onward payments or cycles", () => {
  const links = linksFixture([]);
  const rows = [send("p", "a", "funded"), send("q", "p", "funded"), send("r", "q", "funded"),
    send("p", "sibling"), send("a", "b"), send("b", "c"), send("c", "d"), send("b", "a")];
  const view = walletTrail(links, ["a", "a"], WALLET_LAYERS, rows);
  assert.deepEqual([...view.tiers], [["a", 0], ["p", -1], ["b", 1]]);
  assert.equal(paidWays(view.rows), "Mixed");
  assert.deepEqual(walletTrail(links, ["a"], { funding: "0", sent: "1" }, rows).members, ["a", "b"]);
  assert.deepEqual(walletTrail(links, ["a"], DEFAULT_LAYERS, rows).members, ["a", "p"]);
});

test("only reciprocal payments with distinct evidence are strong", () => {
  const out = send(a, b);
  assert.equal(paidWays([{ ...out, count: 10 }]), "One way");
  assert.equal(paidWays([out, send(b, a, "transfer", out.first.digest!)]), "One way");
  assert.equal(paidWays([out, send(b, a)]), "Both ways");
  assert.equal(paidWays([out, send(b, a, "gas")]), "One way");
});

test("burn and service wallets cannot bridge layers", () => {
  const h = full.holders[0]!;
  for (const blocked of [h.funder!.address, full.holders[2]!.address, "0x0", "0x000dead"]) {
    const view = walletTrail(full, [a], WALLET_LAYERS, [send(a, blocked), send(blocked, "other")]);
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

test("a first funder who also receives money is counted once", () => {
  const links = linksFixture([]);
  const rows = [send("p", "a", "funded"), send("a", "p")];
  const view = walletTrail(links, ["a"], WALLET_LAYERS, rows);
  assert.deepEqual(view.members, ["a", "p"]);
  assert.ok(view.funders.has("p") && view.recipients.has("p"));
});

test("a group's row counts its own wallets, and its funder joins when it opens", () => {
  const links = linksFixture([[0, 1]]);
  const group = links.clusters[0]!;
  const holders = links.holders.map((h, i) => i === 0 ? { ...h, funder: { ...source, address: links.holders[2]!.address, isHolder: true } } : h);
  const funded = { ...links, holders };
  assert.deepEqual(ownTrail(funded, group).members, group.members);
  const open = walletTrail(funded, group.members, DEFAULT_LAYERS);
  assert.equal(open.members.length, 3);
  const { balance, missing } = trailBalances(funded, open.members, new Map());
  assert.deepEqual([balance, missing], [group.balance + holders[2]!.balance, 0]);
  assert.equal(trailBalances(full, [a, b, "outside"], new Map()).missing, 1);
});

test("a tie shows the outside wallet it runs through, on the side the coins came from or went to", () => {
  const links = evidenceFixture();
  const [paid] = links.mediumGroups;
  assert.equal(sharedWallet(paid!)?.tier, -1);
  assert.equal(sharedWallet({ ...paid!, relation: "sent_to" })?.tier, 1);
  const trail = ownTrail(links, paid!);
  assert.equal(trail.tiers.get(paid!.via!), -1);
  assert.equal(walletRoles(trail, null).get(paid!.via!)?.label, "Shared wallet");
  // A wallet already among the members, a strong group and nothing open all have no outside wallet to add.
  for (const none of [links.mediumGroups.find(({ relation }) => relation === "one_way_transfer")!, links.clusters[0]!, null]) assert.equal(sharedWallet(none), undefined);
});

test("wallet focus shows direct money in and out while a group counts its own wallets", () => {
  const links = linksFixture([]);
  const rows = [send("p", "a", "funded"), send("a", "b"), send("b", "a"), send("a", "c"), send("c", "d")];
  const balances = new Map([["a", 9n], ["b", 7n], ["p", 0n], ["c", 1n]] as const);
  const local = walletTrail(links, ["a"], WALLET_LAYERS, rows);
  assert.deepEqual(local.members, ["a", "p", "b", "c"]);
  assert.equal(ownHoldings({ ...local, balances }), 9n);
  const group = walletTrail(links, ["a", "b", "c"], DEFAULT_LAYERS, rows);
  assert.equal(ownHoldings({ ...group, balances }), 17n, "the same wallets as the group's row, however they paid");
  assert.equal(trailBalances(links, group.members, balances).balance, 17n);
  assert.equal(ownHoldings({ ...local, balances: new Map() }), undefined);
});

test("an aggregate sharing the first funding receipt keeps the funder in either order", () => {
  const links = linksFixture([]);
  const funding = send("p", "a", "funded");
  const total = { ...send("p", "a", "asset_transfer"), count: 2, amount: 40n };
  for (const extra of [[funding, total], [total, funding]]) {
    const view = walletTrail(links, ["a"], WALLET_LAYERS, extra);
    assert.deepEqual(view.members, ["a", "p"]);
    assert.equal(view.rows.length, 1);
    assert.equal(view.rows[0]!.firstFunding, 20n);
    assert.equal(view.rows[0]!.amount, 40n);
  }
});

test("the same wallet keeps its role across incoming, returned and onward payments", () => {
  const tiers = new Map([[a, -1], [b, 0], ["dev", 1], ["other", 1]] as const);
  const rows = [send("source", a, "funded"), { ...send(a, b, "funded"), observed: true },
    send(b, a), send(b, "dev"), send(b, "other"), send("dev", "end")];
  const roles = walletRoles({ tiers, rows }, "dev");
  assert.deepEqual([...roles.values()], [
    { label: "Earlier sender", tone: "incoming" },
    { label: "This wallet", tone: "focus" },
    { label: "DEV", tone: "developer" },
    { label: "Recipient", tone: "outgoing" },
  ]);
  assert.equal(walletRoles({ tiers, rows }, b).get(b)?.tone, "developer");
});

test("only distinct payments back to the same counterparty get a two-way role", () => {
  const tiers = new Map([[a, 0], [b, 0]] as const);
  const roles = walletRoles({ tiers, rows: [send(a, b)] }, null);
  assert.equal(roles.get(a)?.label, "Sender");
  assert.equal(roles.get(b)?.label, "Recipient");
  const mutual = walletRoles({ tiers, rows: [send(a, b), send(b, a)] }, null);
  assert.equal(mutual.get(a)?.tone, "both");
  assert.equal(mutual.get(b)?.tone, "both");
  // The same pair seen from one open wallet, where the other is a recipient.
  const open = new Map([[a, 0], [b, 1]] as const);
  assert.equal(walletRoles({ tiers: open, rows: [send(a, b), send(b, a)] }, null).get(b)?.label, "Both ways");
  assert.equal(walletRoles({ tiers: open, rows: [send(a, b)] }, null).get(b)?.label, "Recipient");
  const duplicate = [send(a, b), send(b, a, "transfer", a + b)];
  assert.equal(walletRoles({ tiers, rows: duplicate }, null).get(a)?.tone, "holder");
  const chain = { tiers: new Map([...tiers, ["third", 0] as const]), rows: [send(a, b), send(b, "third")] };
  assert.equal(walletRoles(chain, null).get(b)?.tone, "holder");
  const mixed = { ...chain, rows: [...chain.rows, send(b, a)] };
  assert.deepEqual([...walletRoles(mixed, a).values()].map(role => role.tone), ["developer", "both", "outgoing"]);
});

test("key wallets include DEV, funders, reciprocal and holding wallets without changing the direct total", () => {
  const view = walletTrail(linksFixture([]), ["root"], WALLET_LAYERS, [
    send("parent", "root", "funded"), send("root", "dev"), send("root", "zero"),
    send("root", "both"), send("both", "root"), send("root", "holder"), send("root", "pending"),
  ]);
  const balances = new Map([["zero", 0n], ["holder", 9n]]);
  const key = keyWallets({ ...view, balances }, "dev");
  assert.deepEqual(key.members, ["root", "parent", "dev", "both", "holder"]);
  assert.equal(key.rows.length, 5);
  assert.equal(view.members.length, 7);
  assert.equal(view.rows.length, 7);
  balances.set("pending", 1n);
  assert.equal(keyWallets({ ...view, balances }, "dev").members.at(-1), "pending");
});

test("show a funded chain in payment order without changing the underlying holdings or roots", () => {
  const view = walletTrail(linksFixture([]), ["recipient", "sender"], DEFAULT_LAYERS,
    [send("sender", "recipient", "funded"), send("first", "sender", "funded")]);
  const ordered = flowOrder(view);
  assert.deepEqual(ordered.members, ["first", "sender", "recipient"]);
  assert.deepEqual(ordered.rows.map(row => row.from), ["first", "sender"]);
  assert.deepEqual(view.members, ["recipient", "sender", "first"]);
  assert.deepEqual([...view.tiers.values()], [0, 0, -1]);
});

test("cycles keep both directions and branching payments keep siblings in their original order", () => {
  const view = walletTrail(linksFixture([]), ["b", "a"], WALLET_LAYERS,
    [send("a", "b"), send("b", "a"), send("a", "c"), send("a", "d"), send("first", "b", "funded")]);
  const ordered = flowOrder(view);
  assert.deepEqual(ordered.members, ["first", "b", "a", "c", "d"]);
  assert.equal(ordered.rows.length, 5);
  assert.equal(ordered.rows[0]!.from, "first");
});

test("funders stand above the wallet they funded", () => {
  const view = walletTrail(linksFixture([]), ["sender", "recipient"], DEFAULT_LAYERS,
    [send("sender", "recipient"), send("right", "recipient", "funded"), send("left", "sender", "funded")]);
  assert.deepEqual(view.members, ["sender", "recipient", "right", "left"]);
  assert.deepEqual(flowOrder(view).members, ["left", "right", "sender", "recipient"]);
});

test("a payment label never passes off one receipt as the total or an aggregate as first funding", () => {
  const first = send("first", "sender", "funded");
  const next = { ...send("first", "sender", "transfer", "next"), amount: 70n };
  const amount = (row: Flow) => String(row.amount);
  assert.equal(pairAmount([first, next], first, amount), "Multiple");
  const aggregate = { ...first, count: 2, amount: 90n, firstFunding: first.amount };
  assert.equal(pairAmount([aggregate], aggregate, amount), "20");
  assert.equal(pairAmount([first, send("sender", "recipient")], first, amount), "20");
});

test("one answer's payments are read once, however many rows ask for them", () => {
  let reads = 0;
  const counted = new Proxy(full, { get(target, key, self) {
    if (key === "mediumGroups") reads++;
    return Reflect.get(target, key, self) as unknown;
  } });
  const trail = walletTrail(counted, [a], WALLET_LAYERS);
  const first = reads;
  for (const { address } of full.holders) walletTrail(counted, [address], WALLET_LAYERS);
  assert.equal(reads, first);
  assert.deepEqual(trail, walletTrail({ ...full }, [a], WALLET_LAYERS));
  // A row reads its own wallets' payments. The rest of the answer is not walked again.
  let walked = 0;
  const strangers = Array.from({ length: 500 }, (_, at) => {
    const link = send("0x" + String(1000 + at).padStart(64, "0"), "0x" + String(2000 + at).padStart(64, "0"));
    return Object.defineProperty({ ...link }, "from", { get: () => { walked++; return link.from; } });
  });
  const wide = { ...full, links: [...full.links, ...strangers] };
  walletTrail(wide, [a], WALLET_LAYERS);
  walked = 0;
  assert.deepEqual(walletTrail(wide, [a], WALLET_LAYERS), trail);
  assert.equal(walked, 0);
  // A payment found later joins them for this trail only.
  const more = walletTrail(counted, [a], WALLET_LAYERS, [send(a, "0x" + "7".repeat(64))]);
  assert.equal(more.rows.length, trail.rows.length + 1);
  assert.equal(walletTrail(counted, [a], WALLET_LAYERS).rows.length, trail.rows.length);
});
