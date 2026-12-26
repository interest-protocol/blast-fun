import assert from "node:assert/strict";
import test from "node:test";
import type { MediumGroup } from "@blast/core/modules/launchpad-contract/links.ts";
import { csvLine } from "#web/lib/csv.ts";
import { evidenceFixture, LINKED_DEV, LINKED_NAMES, LINKED_UNITS } from "./linked-holders.example-data.ts";
import { linkedDetail, mediumKey, sortedMedium } from "./linked-holders.ts";
import {
  connectedWallets, filterCount, findWallets, keepFlows, linkKey, linksCsv, mapLink, mapSearch, movedCoins, NO_FILTER, narrowed, readMapView, shownLinks,
  walletsCsv, type MapFilter,
} from "./map-view.ts";
import { SUI } from "./wallet-activity.ts";
import { mapTransfers, transfer, withFunding } from "./wallet-layers.ts";

const full = evidenceFixture();
const usdc = [...full.coins].find(([, coin]) => coin.symbol === "USDC")![0];
const only = (change: Partial<MapFilter>): MapFilter => ({ ...NO_FILTER, ...change });

test("filters choose which groups and ties are listed and never change what a group holds", () => {
  const whole = shownLinks(full, NO_FILTER, null);
  assert.equal(whole.clusters.length + whole.ties.length, whole.total, "nothing is hidden before a filter");
  const paid = shownLinks(full, only({ coin: usdc }), 6);
  assert.deepEqual(paid.clusters.map(group => group.id), [0], "only the first group moved USDC");
  assert.equal(paid.clusters[0]!.balance, full.clusters[0]!.balance);
  assert.deepEqual(paid.ties.map(group => group.relation), ["one_way_transfer"]);
  assert.equal(paid.total, whole.total, "the count left out is known");
  // 1,089 USDC in the group, 250 in the tie: the minimum is a whole amount in that coin.
  assert.equal(shownLinks(full, only({ coin: usdc, min: "1,000" }), 6).ties.length, 0);
  assert.equal(shownLinks(full, only({ coin: usdc, min: "1,000" }), 6).clusters.length, 1);
  assert.equal(shownLinks(full, only({ coin: usdc, min: "1090" }), 6).clusters.length, 0);
  assert.equal(shownLinks(full, only({ coin: usdc, min: "1090" }), null).clusters.length, 1, "unknown decimals cannot size an amount");
  const unsized = { ...full, mediumGroups: full.mediumGroups.map(group => ({ ...group, proofs: group.proofs.map(leg => ({ ...leg, amount: 0n })) })) };
  const kept = shownLinks(unsized, only({ coin: usdc, min: "1,000" }), 6);
  assert.deepEqual([kept.ties.length, kept.unsized], [1, 1], "several sends with no total are not under the minimum, and the count says so");
  assert.equal(shownLinks(full, only({ coin: usdc, min: "100" }), 6).unsized, 0);
});

test("a tie kept for one payment lists only the payments the filter keeps", () => {
  const spread = full.mediumGroups.find(group => group.relation === "received_from")!;
  const swapped = { ...full, mediumGroups: [{ ...spread, proofs: spread.proofs.map((leg, i) => i ? leg : { ...leg, coinType: usdc }) }] };
  const { ties, legs } = shownLinks(swapped, only({ coin: usdc }), 6);
  assert.equal(ties.length, 1);
  assert.deepEqual(ties[0]!.proofs.map(leg => legs.has(leg)), [true, false, false]);
  assert.ok(shownLinks(swapped, NO_FILTER, null).ties[0]!.proofs.every(leg => shownLinks(swapped, NO_FILTER, null).legs.has(leg)));
});

test("a minimum finer than the coin's smallest unit rounds up, so nothing below it is listed", () => {
  const cent = { ...full, mediumGroups: full.mediumGroups.map(group => ({ ...group, proofs: group.proofs.map(leg => ({ ...leg, amount: 1n })) })) };
  assert.equal(shownLinks(cent, only({ coin: usdc, min: "0.0000019" }), 6).ties.length, 0);
  assert.equal(shownLinks(cent, only({ coin: usdc, min: "0.000001" }), 6).ties.length, 1);
});

test("both ways is about the pair; one way leaves it out; in and out need an open wallet", () => {
  const rows = mapTransfers(full);
  const [a, b] = full.clusters[0]!.members;
  const both = keepFlows(rows, only({ flow: "both" }), null);
  assert.ok(both.length >= 2 && both.every(row => [a, b].includes(row.from) && [a, b].includes(row.to)));
  assert.ok(keepFlows(rows, only({ flow: "out" }), null).every(row => !both.includes(row)));
  assert.deepEqual(keepFlows(rows, only({ flow: "in" }), null), keepFlows(rows, only({ flow: "out" }), null), "no wallet open: one way");
  assert.ok(keepFlows(rows, only({ flow: "in" }), null, a).every(row => row.to === a));
  assert.ok(keepFlows(rows, only({ flow: "out" }), null, a).every(row => row.from === a));
  assert.ok(keepFlows(rows, only({ proof: "gas" }), null).every(row => row.kind === "gas" || row.kind === "sponsored"));
  const first = full.links[0]!;
  const back = { ...first, from: first.to, to: first.from };
  const pair = { ...full, links: [first, back], mediumGroups: [] };
  const [paidIn, paidOut] = (["in", "out"] as const).map(flow => [...shownLinks(pair, only({ flow }), null, first.to).links]);
  assert.deepEqual([paidIn, paidOut], [[linkKey(first)], [linkKey(back)]], "the lists read in and out from the open wallet too");
  const coins = movedCoins(rows, full.coin);
  assert.deepEqual(coins.slice(0, 2), [full.coin, SUI]);
});

test("a minimum alone is no filter, and the switches count without narrowing the lists", () => {
  assert.equal(narrowed(only({ min: "5" })), false);
  assert.equal(filterCount(only({ min: "5" })), 0);
  assert.equal(filterCount(only({ coin: usdc, min: "5", services: false })), 3);
  assert.equal(narrowed(only({ services: false, ties: false })), false);
});

test("search finds a holder by rank, name, service, tag or either end of the address, and wallets that left the top holders", () => {
  const find = (query: string) => findWallets(full, LINKED_NAMES, LINKED_DEV, query);
  assert.deepEqual(find("#3").map(row => row.rank), [3]);
  assert.equal(find("Willie")[0]!.address, LINKED_DEV);
  assert.equal(find("dev")[0]!.address, LINKED_DEV);
  assert.equal(find("binance")[0]!.rank, 3);
  assert.equal(find(" " + full.holders[20]!.address.toUpperCase().replace("0X", "0x")).at(0)!.rank, 21);
  const go = full.mediumGroups[0]!.via!;
  assert.deepEqual(find(go), [{ address: go, holder: null, rank: null, ties: 2 }], "the shared funder holds nothing and is still found");
  assert.deepEqual([find(""), find("0x" + "9".repeat(64)), find("nobody")], [[], [], []]);
  assert.ok(![...connectedWallets(full).keys()].some(address => full.holders.some(holder => holder.address === address)));
});

test("a shared link opens the same wallet, group, tie and filters, and a broken one opens the whole map", () => {
  const filter = only({ coin: usdc, min: "0.5", flow: "both", proof: "payment", services: false });
  for (const target of [{ kind: "all" } as const, { kind: "wallet", address: LINKED_DEV } as const, { kind: "group", address: LINKED_DEV } as const, ...sortedMedium(full).map(tie => ({ kind: "tie", key: mediumKey(tie) }) as const)]) {
    const url = new URL(mapLink("https://blast.fun/coin/x69", { target, filter }));
    assert.deepEqual(readMapView(url.search), { target, filter });
    assert.equal(url.pathname, "/coin/x69");
  }
  assert.equal(readMapView("?ref=abc"), null, "a page without the parameter opens as usual");
  // A tie is every wallet in it: one with another member is another tie. Two wallets are one pair whichever send comes first,
  // and a busy wallet stays one tie however its neighbours change.
  const [a, b, c, d] = full.holders.map(holder => holder.address);
  const key = (relation: MediumGroup["relation"], members: (string | undefined)[], via: string | null = null) =>
    mediumKey({ ...full.mediumGroups[0]!, relation, via, members: members as string[] });
  assert.notEqual(key("received_from", [a, b, c], "0x9"), key("received_from", [a, b, d], "0x9"));
  assert.notEqual(key("one_way_transfer", [a, b]), key("one_way_transfer", [a, c]));
  assert.equal(key("one_way_transfer", [a, b]), key("unvalued_transfer", [b, a]));
  assert.equal(key("busy_holder", [a, b], a), key("busy_holder", [a, c], a));
  const target = { kind: "tie", key: mediumKey(sortedMedium(full)[0]!) } as const;
  // Everything else in the address stays.
  assert.equal(mapSearch(mapSearch("?ref=abc&embed", { target, filter }), null), mapSearch("?ref=abc&embed", null));
  assert.equal(new URLSearchParams(mapSearch("?ref=abc", { target, filter })).get("ref"), "abc");
  for (const broken of ["wallet.0x5", "tie.guess." + LINKED_DEV, "tie.pair", "tie.pair.0x5", "<script>", ""]) {
    assert.deepEqual(readMapView("?map=" + encodeURIComponent(broken) + "&mapFlow=sideways"), { target: { kind: "all" }, filter: NO_FILTER });
  }
});

test("a browser without URLSearchParams.size keeps the whole address", t => {
  const size = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, "size")!;
  Reflect.deleteProperty(URLSearchParams.prototype, "size");
  t.after(() => Object.defineProperty(URLSearchParams.prototype, "size", size));
  const view = { target: { kind: "wallet", address: LINKED_DEV }, filter: NO_FILTER } as const;
  assert.equal(mapSearch("?ref=abc", view), "?ref=abc&map=wallet." + LINKED_DEV);
  assert.equal(mapSearch(mapSearch("?ref=abc", view), null), "?ref=abc");
  assert.equal(mapSearch("?map=all", null), "");
});

test("a tie made by a first funding is found under first funding, on the map as in its wallets' trail", () => {
  const tie = full.mediumGroups.find(group => group.relation === "same_funder")!;
  assert.ok(shownLinks(full, only({ proof: "funding" }), null).ties.includes(tie));
  assert.ok(!shownLinks(full, only({ proof: "payment" }), null).ties.includes(tie), "and not listed as a payment too");
  // A total that includes the first funding is both.
  const [leg] = tie.proofs;
  const row = { ...transfer(leg!), kind: "asset_transfer", count: 3 } as const;
  for (const proof of ["funding", "payment"] as const) assert.equal(keepFlows([withFunding(full, row)], only({ proof }), null).length, 1, proof);
});

test("one gas payment with an unknown supply is a connection, not a repeat payer", () => {
  const [a, b] = full.holders.filter(holder => !holder.service);
  const gas = { ...full.links[0]!, kind: "gas", from: a!.address, to: b!.address, count: 1 } as const;
  assert.equal(linkedDetail({ ...full, liveSupply: 0n, links: [gas] }), "connected wallets, supply unknown");
});

test("exports keep exact atoms, say what joins a group and cannot run as a formula", () => {
  const wallets = walletsCsv(full, new Map([[LINKED_DEV, "=cmd()"]]), LINKED_DEV, LINKED_UNITS).trimEnd().split("\r\n");
  assert.equal(wallets.length, full.holders.length + 1);
  assert.ok(wallets[1]!.startsWith(`"1","${LINKED_DEV}","'=cmd()","yes"`));
  assert.ok(wallets[1]!.includes(`"${full.holders[0]!.balance}"`));
  const links = linksCsv(full).trimEnd().split("\r\n");
  assert.equal(links.length, 1 + full.links.length + full.mediumGroups.reduce((sum, group) => sum + group.proofs.length, 0));
  assert.equal(links.filter(line => line.includes('"yes"')).length, full.links.length);
  const untold = linksCsv({ ...full, mediumGroups: full.mediumGroups.map(group => ({ ...group, proofs: group.proofs.map(leg => ({ ...leg, amount: 0n })) })) });
  assert.doesNotMatch(untold, /"0"/, "an amount nobody knows is an empty cell, not zero");
  assert.equal(csvLine(["a\"b", null]), '"a""b",""\r\n');
});
