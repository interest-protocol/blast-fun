import { holderAddress } from "./holder-address.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { burnAddress, bundleShares, connectionStrength } from "./wallet-connections.ts";
import type { CoinLinks, HolderCluster } from "@blast/core/modules/launchpad-contract/links.ts";
import { evidenceFixture, linksFixture, presaleNoHistoryFixture } from "./linked-holders.example-data.ts";
import {
  LINKED_BANDS, directReceipt, outsideFunding, memberDirection, countLabel, evidenceNote, groupEvidence, hasTies, historyLine, largestCluster, linkedCheckState, linkedDetail, linkedFigure, linkedHeadline, linkedState, mediumKey, possibleLine, serviceStatus,
  sortedMedium, tieLabel, unlinkedLine, unlinkedStatus, withFewHolders, withMapSupply, bundleFact,
} from "./linked-holders.ts";
import { SERVICE_LABELS } from "./service-wallets.ts";
import { SERVICE_KINDS } from "@blast/core/modules/launchpad-contract/links.ts";

const SUPPLY = 1_000_000n;
const cluster = (id: number, balance: bigint): HolderCluster => ({
  id, members: [`0x${id}a`, `0x${id}b`], balance, shareBps: (balance * 10_000n) / SUPPLY, grade: "strong",
  boughtMeme: balance, boughtQuote: 1n, soldMeme: 0n, soldBps: 0n,
});
const links = (clusters: HolderCluster[]): CoinLinks => ({
  coin: "0x9::c::C", liveSupply: SUPPLY,
  holders: [
    ...Array.from({ length: 200 }, () => ({ address: "0x1", balance: 1n, shareBps: 0n, cluster: null, bundled: false, funder: null, service: null })),
    ...clusters.flatMap(group => group.members.map((address, index) => ({
      address, balance: index ? group.balance : 0n, shareBps: index ? group.shareBps : 0n, cluster: group.id, bundled: false, funder: null, service: null,
    }))),
  ],
  clusters, links: clusters.map(group => ({
    kind: "transfer", from: group.members[0]!, to: group.members[1]!, count: 2, coinType: "0x9::c::C", amount: 1n,
    first: { digest: null, checkpoint: 1, txSlot: 0, timestampMs: null },
    last: { digest: null, checkpoint: 1, txSlot: 1, timestampMs: null },
  })), checkpoint: 1, timestampMs: 1,
  possibleShareBps: null, possibleWallets: null, serviceShareBps: null, mediumGroups: [], inflows: [], inflowsTruncated: false, linksOmitted: 0, mediumGroupsOmitted: 0, coins: new Map(), history: null, balanceHistory: null,
  linkedShareBps: (clusters.reduce((sum, row) => sum + row.balance, 0n) * 10_000n) / SUPPLY,
});

test("the verdict leads with the largest group, not the sum of unrelated groups", () => {
  const three = links([cluster(0, 40_000n), cluster(1, 183_400n), cluster(2, 120_000n)]);
  assert.equal(largestCluster(three)?.id, 1);
  assert.equal(linkedFigure(three), "Yes · 18%");
  assert.equal(linkedDetail(three), "largest of 3 groups");
  assert.equal(linkedHeadline(three), "Largest group holds 18.34% of supply; 3 groups hold 34.34% in all");
  assert.equal(linkedState(three), "risk");
});

test("bands: under 5% clean, under 15% watch; three small groups summing past 15% stay clean", () => {
  assert.equal(linkedState(links([cluster(0, 49_999n), cluster(1, 49_999n), cluster(2, 49_999n), cluster(3, 49_999n)])), "ok");
  assert.equal(linkedState(links([cluster(0, 50_000n)])), "watch");
  assert.equal(linkedState(links([cluster(0, 150_000n)])), "risk");
});

test("no group says No, beside what was searched", () => {
  const none = links([]);
  assert.equal(linkedFigure(none), "No");
  assert.equal(linkedDetail(none), "top 200 holders");
  assert.equal(linkedHeadline(none), "No links found among the top 200 holders");
  assert.equal(linkedState(none), "ok");
});

test("Bundle is Yes from the first band up; a smaller group is No, with its share beside it", () => {
  const edge = LINKED_BANDS[0] * SUPPLY / 10_000n;
  const under = links([cluster(0, edge - 100n)]);
  assert.equal(largestCluster(under)?.shareBps, LINKED_BANDS[0] - 1n, "4.99%");
  assert.equal(linkedFigure(under), "No");
  assert.equal(linkedDetail(under), "largest group 4.9%");
  assert.equal(linkedFigure(links([cluster(0, edge)])), "Yes · 5%");
  assert.equal(linkedDetail(links([cluster(0, 1n)])), "largest group <0.1%", "a group found is never 0%");
});

test("the not-linked line sums balances, not floored shares, and with no group names the largest holder", () => {
  // 199 loose holders of 1 atom each floor to 0 bps apiece; together they are 19 bps of supply.
  const one = links([cluster(0, 40_000n)]);
  assert.equal(unlinkedLine({ ...one, liveSupply: 100_000n, holders: one.holders.slice(0, 199) }), "199 top holders with no ties hold 0.19%");
  // With nothing linked: what the top holders hold together, and the largest one.
  const none = links([]);
  const holders = none.holders.map((holder, index) => index === 3 ? { ...holder, balance: 14_200n, shareBps: 142n } : { ...holder, balance: 500n, shareBps: 5n });
  assert.equal(unlinkedLine({ ...none, holders: holders.slice(0, 46) }), "46 top holders hold 3.67%, the largest 1.42%");
  assert.equal(unlinkedLine({ ...none, holders: holders.slice(3, 4) }), "1 top holder holds 1.42%");
  assert.equal(unlinkedLine({ ...none, holders: [] }), null);
  const exchange = { ...holders[0]!, address: "0xexchange", balance: 900_000n, shareBps: 9_000n, service: { kind: "exchange" as const, name: "Exchange" } };
  assert.equal(unlinkedLine({ ...none, holders: [exchange, ...holders.slice(0, 46)] }), "46 top holders, services aside, hold 3.67%, the largest 1.42%");
  assert.equal(unlinkedLine(presaleNoHistoryFixture()), null, "a presale with no history states no holdings line");
  assert.equal(linkedHeadline({ ...none, holders: [] }), "No holders yet");
});

test("weaker ties: never in the headline, sorted by share, keyed by what ties them, never summed", () => {
  const only = evidenceFixture({ groups: [] });
  assert.equal(linkedHeadline(only), "No strong links found among the top 80 holders");
  assert.equal(linkedState(only), "ok", "the band reads Strong groups only");
  const sorted = sortedMedium(only);
  assert.ok(sorted.every((group, index) => index === 0 || sorted[index - 1]!.shareBps >= group.shareBps));
  const [first] = sorted;
  assert.equal(mediumKey({ ...first!, id: 99, members: [...first!.members].reverse() }), mediumKey(first!), "a refresh's new id or order finds the same tie");
  assert.match(possibleLine(only)!, /^Including other ties, up to [\d.]+% across \d+ wallets$/);
  assert.equal(possibleLine({ ...only, possibleShareBps: only.linkedShareBps }), null, "nothing to add");
});

test("no ties leaves out services and weaker-tie members", () => {
  const full = evidenceFixture();
  const services = full.holders.filter((holder) => holder.service).length;
  const tied = new Set(full.mediumGroups.flatMap((group) => group.members));
  const loose = full.holders.filter((holder) => holder.cluster === null).length - services - tied.size;
  assert.match(unlinkedLine(full)!, new RegExp(`^${loose} top holders with no ties hold`));
});

test("a capped answer never claims a wallet has no ties", () => {
  const whole = evidenceFixture();
  assert.notEqual(unlinkedLine(whole), null);
  assert.equal(unlinkedLine({ ...whole, mediumGroupsOmitted: 3 }), null);
  assert.equal(linkedHeadline({ ...links([]), mediumGroupsOmitted: 3 }), "No strong links found among the top 200 holders");
  assert.equal(unlinkedStatus(links([])), "Not linked to another top-200 holder");
  assert.equal(unlinkedStatus({ ...links([]), mediumGroupsOmitted: 3 }), "No strong link to another top-200 holder");
  assert.equal(unlinkedStatus(presaleNoHistoryFixture()), "No transfer history to read");
});

test("a capped answer's lists never read as whole, even with nothing listed", () => {
  assert.deepEqual([hasTies(links([])), hasTies({ ...links([]), mediumGroupsOmitted: 1 }), hasTies(evidenceFixture())], [false, true, true]);
  assert.deepEqual([countLabel("Evidence", 5, 0), countLabel("Evidence", 5, 12), countLabel("Evidence", 0, 12)], ["Evidence · 5", "Evidence · 5+", "Evidence"]);
  assert.equal(evidenceNote(5, 0), null);
  assert.equal(evidenceNote(0, 12), "The links for this group are not shown.");
  assert.equal(evidenceNote(5, 12), "Some of this group’s links may not be shown.");
});

test("history: counted while it reads, quiet when fresh, dated when old; no verdict over a presale with no history", () => {
  const reading = evidenceFixture({ groups: [], pending: 40 });
  assert.equal(historyLine(reading), "Wallet history: 147 of 187 read");
  assert.equal(linkedHeadline({ ...reading, mediumGroups: [] }), "No links found yet among the top 80 holders");
  assert.equal(linkedHeadline(reading), "No strong links found yet among the top 80 holders");
  assert.equal(linkedDetail(reading), "reading history");
  assert.equal(linkedFigure(reading), "No", "the detail beside it says the history is still being read");
  assert.equal(historyLine(evidenceFixture()), null, "a five-hour-old crawl says nothing");
  const old = evidenceFixture();
  assert.equal(historyLine({ ...old, history: { ...old.history!, asOfMs: old.timestampMs - 50 * 3_600_000 } }), "Wallet history from 2d ago");
  const none = presaleNoHistoryFixture();
  assert.equal(linkedHeadline(none), "No holder history for this presale");
  assert.equal(linkedFigure(none), "\u2014");
  assert.equal(linkedCheckState({ links: none, updatedAt: null, pending: false, failed: false, retry: () => undefined }), "none", "an answer with nothing to band, so nobody waits on it");
  assert.equal(linkedCheckState({ links: null, updatedAt: 1, pending: false, failed: false, uncovered: true, retry: () => undefined }), "none", "a coin the read never covers is judged on the rest");
  assert.equal(linkedCheckState({ links: null, updatedAt: 1, pending: false, failed: true, retry: () => undefined }), "failed", "a failed read might still answer");
});

test("a busy wallet's per-neighbour groups read as one tie: its neighbours, their balances, legs up to 10", () => {
  const full = evidenceFixture();
  const busy = sortedMedium(full).filter((group) => group.relation === "busy_holder");
  assert.equal(busy.length, 1);
  assert.equal(busy[0]!.members.length, 6, "the hub and five neighbours");
  const balances = new Map(full.holders.map((holder) => [holder.address, holder.balance]));
  const sum = busy[0]!.members.reduce((total, member) => total + balances.get(member)!, 0n);
  assert.equal(busy[0]!.shareBps, (sum * 10_000n) / full.liveSupply, "from the union, not summed group shares");
  assert.equal(busy[0]!.proofs.length, 5);
  assert.equal(sortedMedium(full).length, 4);
});

test("every service kind has a short label and a status", () => {
  for (const kind of SERVICE_KINDS) {
    const status = serviceStatus({ address: "0x1", balance: 1n, shareBps: 0n, cluster: null, bundled: false, funder: null, service: { kind, name: "X" } })!;
    assert.equal(status, `${SERVICE_LABELS[kind]} wallet, left out of groups`);
    assert.doesNotMatch(status, /wallet wallet/);
  }
});

test("tiny holdings stay distinct from zero for wallets and combined groups", () => {
  assert.equal(linkedHeadline(links([cluster(1, 0n)])), "Largest group holds 0% of supply");
  const dust = links([cluster(1, 21n), cluster(2, 1n)]);
  assert.equal(linkedHeadline({ ...dust, liveSupply: 0n }), "Largest group holds — of supply; 2 groups hold — in all");
  assert.equal(linkedHeadline(dust), "Largest group holds <0.01% of supply; 2 groups hold <0.01% in all");
  const noGroups = links([]);
  assert.equal(unlinkedLine({ ...noGroups, holders: noGroups.holders.slice(0, 2) }), "2 top holders hold <0.01%, the largest <0.01%");
  assert.equal(linkedHeadline(links([cluster(1, 100n)])), "Largest group holds 0.01% of supply");
});

test("listed wallets show coverage gaps without scoring an unknown history", () => {
  const snapshot: CoinLinks = {
    ...links([]), liveSupply: 0n, balanceHistory: "snapshot",
    history: { complete: 3, partial: 1, pending: 196, watched: 6, asOfMs: null },
  };
  const read = { links: snapshot, failed: false, pending: false, retry: () => {}, updatedAt: null };
  assert.equal(linkedCheckState(read), "none");
  assert.equal(bundleFact(read), null);
  assert.equal(historyLine(snapshot), "Wallets read 4 of 200 · 1 partial · No balance history");
  assert.equal(linkedHeadline(snapshot), "No links found in available receipts");
  assert.equal(unlinkedLine(snapshot), null);
  assert.equal(linkedHeadline({ ...snapshot, history: null }), "Wallet history unavailable");
  assert.equal(unlinkedStatus({ ...snapshot, history: null }), "Wallet history unavailable");
  assert.equal(unlinkedStatus({ ...snapshot, mediumGroupsOmitted: 1 }), "No strong link in the available receipts");
  const grouped = { ...snapshot, clusters: [cluster(0, 100n)] };
  assert.equal(linkedHeadline(grouped), "2 wallets in the largest linked group");
  for (const bad of [undefined, "0", "199", "1.25", "18446744073709551616"]) assert.equal(withMapSupply(grouped, bad), grouped);
  const display = withMapSupply(grouped, "400");
  assert.equal(display.linkedShareBps, 2500n);
  assert.equal(display.holders[0]?.shareBps, 25n);
  assert.equal(display.possibleShareBps, null);
  assert.equal(linkedHeadline(display), "Largest linked group holds 25%");
  assert.equal(withMapSupply(display, "900"), display);
  assert.equal(bundleFact({ ...read, links: display }), null);
});

test("a SUI payment and a reverse token send share one weaker tie and both receipts", () => {
  const full = evidenceFixture({ groups: [] });
  const send = full.mediumGroups.find((group) => group.relation === "one_way_transfer")!;
  const leg = send.proofs[0]!;
  const back = { ...leg, from: leg.to, to: leg.from, coinType: full.coin, timestampMs: leg.timestampMs - 50 };
  const reverse = { ...send, id: 8, relation: "unvalued_transfer" as const, via: null, coinType: full.coin,
    members: [...send.members].reverse(), proofs: [back] };
  for (const mediumGroups of [[send, reverse], [reverse, send]]) {
    const ties = sortedMedium({ ...full, mediumGroups });
    assert.equal(ties.length, 1);
    const pair = ties[0]!;
    assert.equal(tieLabel(pair), "Both sent");
    assert.equal(mediumKey(pair), mediumKey(send));
    assert.deepEqual(pair.proofs, [back, leg]);
    assert.deepEqual([pair.balance, pair.shareBps], [send.balance, send.shareBps]);
  }
  assert.equal(tieLabel(send), "Direct send");
  const same = { ...reverse, proofs: [{ ...leg, coinType: full.coin }] };
  const outside = { ...send, via: "outside", relation: "same_funder" as const };
  const separate = sortedMedium({ ...full, mediumGroups: [send, same, outside] });
  assert.equal(separate.length, 2);
  assert.deepEqual(separate.map(tieLabel).sort(), ["Direct send", "Same funder"]);
});

test("group focus uses the newest internal link, preserves direction, and never substitutes another group's evidence", () => {
  const links = linksFixture([[0, 1, 2], [3, 4]]);
  const [first, last, unrelated] = links.links;
  const other = { ...unrelated!, from: first!.from };
  const rows = groupEvidence({ ...links, links: [...links.links, other] }, links.clusters[0]!);
  assert.deepEqual(rows, [last, first]);
  assert.deepEqual(groupEvidence(links, links.clusters[1]!), [unrelated]);
  assert.deepEqual(groupEvidence({ ...links, links: [], linksOmitted: 3 }, links.clusters[0]!), []);
});

test("first funding is separate from transfers between members", () => {
  const full = evidenceFixture();
  const members = full.clusters[0]!.members;
  const [outside] = outsideFunding(full, members);
  assert.equal(outside!.service?.name, "Binance");
  assert.equal(outside!.to, members[0]);
  assert.equal(outside!.source.amount, 12_500_000_000n);
  assert.deepEqual(outsideFunding(full, [...members, outside!.from]), []);
  const row = groupEvidence(full, full.clusters[0]!).find(link => link.kind === "asset_transfer")!;
  assert.equal(memberDirection(row), "Within group");
  assert.equal(memberDirection(row, row.from), "Out");
  assert.equal(memberDirection(row, row.to), "In");
  assert.equal(memberDirection(row, outside!.from), null);
});

test("a weaker pair needs a receipt between two known wallets, even for a tiny balance", () => {
  const full = evidenceFixture();
  const direct = full.mediumGroups[2]!;
  const leg = direct.proofs[0]!;
  const tiny = { ...full, holders: full.holders.map(holder => holder.address === leg.to ? { ...holder, balance: 1n } : holder) };
  const group = { ...direct, relation: "unvalued_transfer" as const };
  assert.equal(tieLabel(group), "Direct send");
  assert.deepEqual(directReceipt(group, tiny), { kind: "transfer", from: leg.from, to: leg.to, coinType: leg.coinType,
    amount: leg.amount, count: 1, first: leg, last: leg });
  assert.equal(directReceipt(full.mediumGroups[0]!, full), undefined);
  assert.equal(directReceipt({ ...direct, proofs: [] }, full), undefined);
  assert.equal(directReceipt({ ...direct, proofs: [{ ...leg, to: leg.from }] }, full), undefined);
  assert.equal(directReceipt(direct, { ...full, holders: full.holders.filter(holder => holder.address !== leg.to) }), undefined);
});

test("first funding is a weak connection and the same transaction cannot strengthen itself", () => {
  const full = linksFixture([[0, 1]]);
  const row = { ...full.links[0]!, kind: "funded" as const };
  const duplicate = { ...row, kind: "asset_transfer" as const };
  const group = full.clusters[0]!;
  assert.equal(connectionStrength(group, [row, duplicate]), "Weak");
  assert.equal(linkedFigure({ ...full, links: [row, duplicate] }), "No");
  assert.equal(linkedFigure(full), "No");
  assert.equal(largestCluster(full)?.balance, group.balance);
  const next = { ...duplicate, first: { ...row.first, txSlot: 9 } };
  assert.equal(connectionStrength(group, [row, next]), "Weak");
  assert.equal(linkedState({ ...full, links: [row, next] }), "watch");
  assert.equal(linkedState({ ...full, links: [{ ...row, kind: "gas" }] }), "watch");
});

test("a one-off payment between two repeated pairs cannot combine their balances for Bundle", () => {
  const full = linksFixture([[0, 1, 2, 3]]);
  const [a, b, c, d] = full.clusters[0]!.members;
  const repeat = { ...full.links[0]!, count: 2 };
  const rows = [repeat, { ...repeat, from: b!, to: c!, count: 1 }, { ...repeat, from: c!, to: d! }];
  assert.equal(connectionStrength(full.clusters[0]!, rows), "Weak");
  assert.equal(linkedState({ ...full, links: rows }), "watch");
  assert.equal(linkedState({ ...full, links: rows.map(link => ({ ...link, count: 2 })) }), "risk");
  assert.equal(linkedState({ ...full, links: rows.map(link => ({ ...link, count: 1 })) }), "ok");
  assert.equal(linkedState({ ...full, links: [{ ...repeat, to: a! }] }), "ok");
});

test("repeat direct sends count once per transaction even when the map lists a separate tie", () => {
  const full = evidenceFixture({ groups: [] });
  const group = full.mediumGroups.find(row => row.relation === "one_way_transfer")!;
  const leg = group.proofs[0]!;
  const same = { ...group, proofs: [leg, { ...leg, coinType: full.coin }] };
  const twice = { ...group, proofs: [leg, { ...leg, digest: "another" }] };
  assert.equal(connectionStrength(same), "Weak");
  assert.equal(connectionStrength(twice), "Weak");
  assert.equal(bundleShares({ ...full, mediumGroups: [twice] }).length, 1);
});

test("burn and service wallets cannot join repeated payments or become ordinary funders", () => {
  const full = linksFixture([[0, 1]]);
  const repeat = { ...full.links[0]!, count: 3 };
  const listed = full.holders.map(h => h.address === repeat.from ? { ...h, service: { name: "Exchange", kind: "exchange" as const } } : h);
  assert.deepEqual(bundleShares({ ...full, links: [repeat], holders: listed }), []);
  for (const address of ["0x0", "0x" + "0".repeat(64), "0x" + "0".repeat(60) + "dead"]) {
    assert.equal(burnAddress(address), true);
    const funder = { address, amount: 1n, coinType: full.coin, isHolder: false, service: null, digest: "tx", timestampMs: 1, checkpoint: 1 };
    const holders = full.holders.map(h => h.address === repeat.to ? { ...h, funder } : h);
    assert.deepEqual(outsideFunding({ ...full, holders }, full.clusters[0]!.members), []);
  }
  assert.equal(burnAddress("0x00008ecd" + "0".repeat(56)), false);
});

test("an omitted receipt elsewhere cannot promote a visible weak connection", () => {
  const full = linksFixture([[0, 1], [2, 3]]);
  const partial = { ...full, linksOmitted: 1, links: [full.links[0]!] };
  assert.deepEqual(bundleShares(partial), []);
  const read = { links: partial, pending: false, failed: false, updatedAt: null, retry: () => undefined };
  assert.equal(bundleFact(read), null);
  const known = { ...partial, links: [{ ...full.links[0]!, count: 2 }] };
  assert.equal(bundleFact({ ...read, links: known })?.state, "watch");
  assert.equal(linkedDetail(known), "limited receipts");
});

test("a handful of holders can prove a bundle and never rule one out", () => {
  const read = (from: CoinLinks) => ({ links: from, pending: false, failed: false, updatedAt: null, retry: () => undefined });
  const holding = (count: number) => { const none = links([]); return { ...none, holders: none.holders.slice(0, count) }; };
  assert.equal(bundleFact(read(holding(1))), null);
  assert.equal(linkedCheckState(read(holding(9))), "none");
  assert.deepEqual(bundleFact(read(holding(10))), { label: "Bundle", value: "No", state: "ok" });
  // The coin's own count is newer than a read kept for a minute.
  assert.equal(bundleFact(withFewHolders(read(holding(10)), true)), null);
  assert.equal(linkedCheckState(withFewHolders(read(holding(10)), true)), "none");
  const pair = links([cluster(0, 180_000n)]);
  assert.equal(bundleFact(withFewHolders(read(pair), true))?.state, "risk");
  assert.equal(bundleFact(read({ ...pair, holders: pair.holders.slice(-2) }))?.state, "risk");
});

test("short labels distinguish zero-padded wallets and reserve 0x0 for the zero address", () => {
  for (const id of ["2a18", "4ed6", "8ecd"]) {
    const address = `0x0000${id}${"a".repeat(52)}0000`;
    assert.equal(holderAddress(address, "0x0000…0000"), `0x…${id}…0000`);
  }
  assert.equal(holderAddress("0x" + "0".repeat(64)), "0x0");
});
