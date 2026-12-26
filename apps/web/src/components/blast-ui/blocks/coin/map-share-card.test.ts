import assert from "node:assert/strict";
import test from "node:test";
import { evidenceFixture, LINKED_UNITS, linksFixture } from "./linked-holders.example-data.ts";
import { mediumKey, sortedMedium } from "./linked-holders.ts";
import { groupLabels } from "./map-drawing.ts";
import { placeHolders } from "./map-placing.ts";
import { seriesByCluster } from "./map-series.ts";
import { litWallets, mapCardText, mapFileName } from "./map-share-card.ts";
import { NO_FILTER, type MapFilter, type MapTarget } from "./map-view.ts";

const links = linksFixture([[0, 1], [3, 4, 5]]);
const model = (target: MapTarget, from = links, filter: MapFilter = NO_FILTER) => ({ links: from, units: LINKED_UNITS, dev: null, target, filter, url: "https://blast.fun/c/frog" });

test("the picture leads with whatever is open, and leaves only that lit", () => {
  const all = mapCardText(model({ kind: "all" }));
  assert.match(all.notes[0]!, /^2 linked groups in the top \d+$/);
  assert.equal(litWallets(model({ kind: "all" })), null);

  const cluster = links.clusters[1]!;
  const group: MapTarget = { kind: "group", address: cluster.members[1]! };
  assert.equal(mapCardText(model(group)).label, "This group holds");
  assert.equal(mapCardText(model(group)).notes[0], `${cluster.members.length} linked wallets`);
  assert.deepEqual(litWallets(model(group)), new Set(cluster.members));

  const wallet: MapTarget = { kind: "wallet", address: links.holders[2]!.address };
  assert.equal(mapCardText(model(wallet)).label, "This wallet holds");
  assert.deepEqual(litWallets(model(wallet)), new Set([wallet.address]));
});

test("a link to something no longer on the map pictures the whole map", () => {
  for (const kind of ["wallet", "group"] as const) {
    const gone: MapTarget = { kind, address: "0x" + "9".repeat(64) };
    assert.equal(litWallets(model(gone)), null, kind);
    assert.deepEqual(mapCardText(model(gone)), mapCardText(model({ kind: "all" })), kind);
  }
});

test("a coin with no linked groups says so instead of showing a figure", () => {
  const { figure, notes } = mapCardText(model({ kind: "all" }, linksFixture([])));
  assert.equal(figure, "None");
  assert.match(notes[0]!, /holders checked$/);
});

test("a picture never says there are no groups when the read could not tell", () => {
  const none = linksFixture([]);
  const said = (from: typeof none) => {
    const { figure, notes } = mapCardText(model({ kind: "all" }, from));
    return [figure, ...notes];
  };
  const history = { watched: 80, complete: 80, partial: 0, pending: 0, asOfMs: none.timestampMs };
  assert.deepEqual(said({ ...none, balanceHistory: "none" }), ["Unknown", "No history for this presale"]);
  assert.deepEqual(said({ ...none, balanceHistory: "snapshot" }), ["Unknown", "Wallet history unavailable"]);
  assert.deepEqual(said({ ...none, balanceHistory: "snapshot", history }), ["None found", "In available receipts"]);
  assert.deepEqual(said({ ...none, history: { ...history, complete: 0, pending: 80 } }), ["Unknown", "0 of 80 wallets read"]);
  assert.deepEqual(said({ ...none, history: { ...history, complete: 30, pending: 50 } }), ["None so far", "30 of 80 wallets read"]);
  assert.deepEqual(said({ ...none, history: { ...history, complete: 74, partial: 6 } }), ["None so far", "May miss links"]);
  assert.deepEqual(said({ ...none, history, linksOmitted: 2 }), ["None so far", "May miss links"]);
  assert.deepEqual(said({ ...none, history }), ["None", "Top 80 holders checked"]);
  assert.deepEqual(said({ ...none, holders: [] }), ["None", "No holders yet"]);
  const { notes } = mapCardText(model({ kind: "all" }, { ...links, history: { ...history, complete: 30, pending: 50 } }));
  assert.equal(notes[1], "30 of 80 wallets read", "a group found so far may not be the largest");
});

test("an open tie is pictured with its own wallets and figure, a busy wallet with every neighbour", () => {
  const from = evidenceFixture();
  for (const tie of sortedMedium(from)) {
    const target: MapTarget = { kind: "tie", key: mediumKey(tie) };
    const { label, notes } = mapCardText(model(target, from));
    assert.equal(label, "Tied wallets hold", tie.relation);
    assert.match(notes[0]!, /not a linked group$/);
    assert.deepEqual(litWallets(model(target, from)), new Set(tie.members), tie.relation);
  }
  const busy = sortedMedium(from).find(({ relation }) => relation === "busy_holder")!;
  assert.equal(busy.members.length, 6);
});

test("a wallet outside the top holders is said to be off the map, with its ties lit", () => {
  const from = evidenceFixture();
  const { via, members } = from.mediumGroups[0]!;
  const target: MapTarget = { kind: "wallet", address: via! };
  assert.equal(mapCardText(model(target, from)).figure, "Off the map");
  assert.deepEqual(litWallets(model(target, from)), new Set(members));
});

test("a filter that leaves groups out is said on the picture", () => {
  const { notes } = mapCardText(model({ kind: "all" }, evidenceFixture(), { ...NO_FILTER, proof: "gas" }));
  assert.match(notes[0]!, /^\d of 2 groups match the filter$/);
});

test("a group's tag never lands on the badge under its developer", () => {
  const { nodes } = placeHolders(links, 1, null);
  const series = seriesByCluster(links);
  for (const dev of nodes.filter(({ cluster }) => cluster !== null)) {
    for (const { x, y, below } of groupLabels(links, LINKED_UNITS, nodes, series, dev.address)) {
      const top = below ? y + 1 : y - 7;
      const foot = dev.y + dev.r;
      const apart = Math.abs(x - dev.x) >= 12 || top >= foot + 4.6 || top + 6 <= foot;
      assert.ok(apart, `the tag at ${x},${y} covers the badge of ${dev.address}`);
    }
  }
});

test("the file is named for the coin, whatever its ticker is written in", () => {
  assert.equal(mapFileName("FROGGY"), "blast-froggy-map.png");
  assert.equal(mapFileName("$A/B c"), "blast-a-b-c-map.png");
  assert.equal(mapFileName("青蛙"), "blast-coin-map.png");
});
