import assert from "node:assert/strict";
import test from "node:test";
import { LINKED_UNITS, linksFixture } from "./linked-holders.example-data.ts";
import { litWallets, mapCardText, mapFileName } from "./map-share-card.ts";
import type { MapTarget } from "./map-view.ts";

const links = linksFixture([[0, 1], [3, 4, 5]]);
const model = (target: MapTarget, from = links) => ({ links: from, units: LINKED_UNITS, dev: null, target, url: "https://blast.fun/c/frog" });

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

test("the file is named for the coin, whatever its ticker is written in", () => {
  assert.equal(mapFileName("FROGGY"), "blast-froggy-map.png");
  assert.equal(mapFileName("$A/B c"), "blast-a-b-c-map.png");
  assert.equal(mapFileName("青蛙"), "blast-coin-map.png");
});
