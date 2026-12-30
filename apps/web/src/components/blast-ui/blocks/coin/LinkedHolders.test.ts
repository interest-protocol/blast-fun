import { holderAddress } from "./holder-address.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { bundles, burnAddress, groupWays } from "./wallet-connections.ts";
import type { CoinLinks, HolderCluster } from "@blast/core/modules/launchpad-contract/links.ts";
import { evidenceFixture, linksFixture, presaleNoHistoryFixture } from "./linked-holders.example-data.ts";
import {
  LINKED_BANDS, outsideFunding, memberDirection, countLabel, groupEvidence, groupReason, hasTies, headlineFigures, historyLine, keptShare, largestCluster, linkedCheckState, linkedDetail, linkedFigure, linkedHeadline, linkedState, mediumKey, possibleLine, serviceStatus,
  sortedMedium, supplySplit, tieLabel, withFewHolders, withMapSupply, bundleFact,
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
  possibleShareBps: null, possibleWallets: null, serviceShareBps: null, mediumGroups: [], inflows: [], inflowsTruncated: false, linksOmitted: 0, mediumGroupsOmitted: 0, coins: new Map(), history: null, balanceHistory: null, pastFromMs: null,
  linkedShareBps: (clusters.reduce((sum, row) => sum + row.balance, 0n) * 10_000n) / SUPPLY,
});

test("the verdict leads with the largest group, not the sum of unrelated groups", () => {
  const three = links([cluster(0, 40_000n), cluster(1, 183_400n), cluster(2, 120_000n)]);
  assert.equal(largestCluster(three)?.id, 1);
  assert.equal(linkedFigure(three), "Yes · 18%");
  assert.equal(linkedDetail(three), "largest of 3 groups");
  assert.equal(linkedHeadline(three), "Largest linked group holds 18.34% of supply; 3 groups hold 34.34% in all");
  assert.equal(linkedState(three), "risk");
});

test("bands: under 5% clean, under 15% watch; three small groups summing past 15% stay clean", () => {
  assert.equal(linkedState(links([cluster(0, 49_999n), cluster(1, 49_999n), cluster(2, 49_999n), cluster(3, 49_999n)])), "ok");
  assert.equal(linkedState(links([cluster(0, 50_000n)])), "watch");
  assert.equal(linkedState(links([cluster(0, 150_000n)])), "risk");
});

test("no group says none was found, beside what was searched", () => {
  const none = links([]);
  assert.equal(linkedFigure(none), "None found");
  assert.equal(linkedDetail(none), "top 200 holders");
  assert.equal(linkedHeadline(none), "No links found among the top 200 holders");
  assert.equal(linkedState(none), "ok");
});

test("Bundle is Yes from the first band up; a smaller group is No, with its share beside it", () => {
  const edge = LINKED_BANDS[0] * SUPPLY / 10_000n;
  const under = links([cluster(0, edge - 100n)]);
  assert.equal(largestCluster(under)?.shareBps, LINKED_BANDS[0] - 1n, "4.99%");
  assert.equal(linkedFigure(under), "No");
  assert.equal(linkedDetail(under), "connected wallets hold 4.9%");
  assert.equal(linkedFigure(links([cluster(0, edge)])), "Yes · 5%");
  assert.equal(linkedDetail(links([cluster(0, 1n)])), "connected wallets hold <0.1%", "a group found is never 0%");
});

const hues = new Map([[0, "1"], [1, "2"], [2, "rest"], [3, "rest"]]);

test("the supply splits into groups, services, other top holders and the rest, from balances rather than floored shares", () => {
  // 200 loose holders of 1 atom each floor to 0 bps apiece; together they are 0.02% of supply.
  const split = supplySplit(links([cluster(0, 40_000n), cluster(1, 120_000n), cluster(2, 10_000n), cluster(3, 5_000n)]), hues)!;
  assert.deepEqual(split.parts.map(({ tone, percent }) => [tone, percent]), [["2", 12], ["1", 4], ["rest", 1.5], ["other", .02], ["service", 0], ["none", 82.48]]);
  assert.equal(Math.round(split.parts.reduce((sum, part) => sum + part.percent, 0)), 100);
  assert.deepEqual(split.keys.map(({ label, held }) => `${label} ${held}`), ["4 groups 17.5%", "Other top 208 0.02%", "Rest 82.48%"]);
});

test("the supply split names services, and waits for a known supply", () => {
  const none = links([]);
  const exchange = { ...none.holders[0]!, address: "0xexchange", balance: 900_000n, shareBps: 9_000n, service: { kind: "exchange" as const, name: "Exchange" } };
  assert.deepEqual(supplySplit({ ...none, holders: [exchange, none.holders[0]!] }, hues)!.keys.map(({ label }) => label), ["Other top 2", "Services", "Rest"]);
  assert.deepEqual(supplySplit(none, hues)!.keys.map(({ label }) => label), ["Top 200", "Rest"], "with no group and no service nothing is other");
  assert.equal(supplySplit({ ...links([cluster(0, 1n)]), liveSupply: 0n }, hues), null);
  assert.equal(supplySplit({ ...none, holders: [] }, hues), null);
  assert.equal(linkedHeadline({ ...none, holders: [] }), "No holders yet");
});

test("the headline is the largest group's holding and what it sold, in coins while the supply is unknown", () => {
  const units = { symbol: "TEST", decimals: 3 };
  const two = links([cluster(0, 40_000n), { ...cluster(1, 120_000n), soldBps: 527n }]);
  assert.deepEqual(headlineFigures(two, units), [{ label: "Largest linked group", held: "12%", unit: null }, { label: "Sold of buys", held: "5.27%", unit: null }]);
  // A listed coin has no purchases to read: no figure, never a 0%.
  const listed = { ...links([{ ...cluster(0, 1_500_000n), soldBps: null }]), liveSupply: 0n };
  assert.deepEqual(headlineFigures(listed, units), [{ label: "Largest linked group", held: "1.5K", unit: "TEST" }]);
  assert.deepEqual(headlineFigures(links([]), units), [], "the headline says nothing was found instead");
});

test("a ring stays lit for what the group still has of what it bought, and says nothing when that is unknown", () => {
  assert.deepEqual([null, 0n, 2_471n, 10_000n, 14_000n].map(keptShare), [null, 100, 75.29, 0, 0]);
});

test("weaker ties: never in the headline, sorted by share, keyed by what ties them, never summed", () => {
  const only = evidenceFixture({ groups: [] });
  assert.equal(linkedHeadline({ ...only, history: { ...only.history!, partial: 0 } }), "No linked groups found among the top 80 holders");
  assert.equal(linkedState(only), "ok", "the band reads Strong groups only");
  const sorted = sortedMedium(only);
  assert.ok(sorted.every((group, index) => index === 0 || sorted[index - 1]!.shareBps >= group.shareBps));
  const [first] = sorted;
  assert.equal(mediumKey({ ...first!, id: 99, members: [...first!.members].reverse() }), mediumKey(first!), "a refresh's new id or order finds the same tie");
  assert.match(possibleLine(only)!, /^Up to [\d.]+% may be linked, across \d+ wallets$/);
  assert.equal(possibleLine({ ...only, possibleShareBps: only.linkedShareBps }), null, "nothing to add");
});

test("a capped answer's lists never read as whole, even with nothing listed", () => {
  assert.deepEqual([hasTies(links([])), hasTies({ ...links([]), mediumGroupsOmitted: 1 }), hasTies(evidenceFixture())], [false, true, true]);
  assert.deepEqual([countLabel("Evidence", 5, 0), countLabel("Evidence", 5, 12), countLabel("Evidence", 0, 12)], ["Evidence · 5", "Evidence · 5+", "Evidence"]);
});

test("a group says which payments joined it, each kind once", () => {
  const { links: rows } = links([cluster(0, 100n)]);
  assert.equal(groupReason(rows), "Grouped because members moved this coin between them.");
  assert.equal(groupReason([...rows, { ...rows[0]!, kind: "gas" }, { ...rows[0]!, kind: "sponsored" }, { ...rows[0]!, kind: "asset_transfer" }]),
    "Grouped because members paid each other, moved this coin between them and paid another’s gas.");
  assert.equal(groupReason([]), "The payments behind this group are not listed.");
});

test("history: counted while it reads, a gap said in words, quiet when fresh and whole, dated when old; no verdict over a presale with no history", () => {
  const reading = evidenceFixture({ groups: [], pending: 40 });
  assert.equal(historyLine(reading), "40 of 80 wallets read");
  assert.equal(linkedHeadline({ ...reading, mediumGroups: [] }), "No links found so far among the top 80 holders");
  assert.equal(linkedHeadline(reading), "No linked groups found so far among the top 80 holders");
  assert.equal(linkedDetail(reading), "40 of 80 wallets read");
  assert.equal(linkedFigure(reading), "\u2014", "unread wallets cannot answer No");
  const old = evidenceFixture();
  assert.equal(historyLine(old), "May miss links");
  assert.equal(historyLine({ ...old, history: { ...old.history!, complete: 0, partial: 0, pending: 1 } }), "0 of 1 wallet read");
  assert.equal(historyLine({ ...old, history: { ...old.history!, partial: 0 } }), null, "a whole, five-hour-old crawl says nothing");
  assert.equal(historyLine({ ...old, history: { ...old.history!, partial: 1, asOfMs: old.timestampMs - 50 * 3_600_000 } }), "May miss links · 2d ago");
  assert.equal(historyLine({ ...old, history: { ...old.history!, partial: 0, asOfMs: old.timestampMs - 50 * 3_600_000 } }), "Wallets read 2d ago");
  const none = presaleNoHistoryFixture();
  assert.equal(linkedHeadline(none), "No holder history for this presale");
  assert.equal(linkedFigure(none), "\u2014");
  assert.equal(linkedCheckState({ links: none, updatedAt: null, pending: false, failed: false, retry: () => undefined }), "none", "an answer with nothing to band, so nobody waits on it");
  assert.equal(linkedCheckState({ links: null, updatedAt: 1, pending: false, failed: false, uncovered: true, retry: () => undefined }), "none", "a coin the read never covers is judged on the rest");
  assert.equal(linkedCheckState({ links: null, updatedAt: 1, pending: false, failed: true, retry: () => undefined }), "failed", "a failed read might still answer");
  assert.equal(linkedCheckState({ links: null, updatedAt: null, pending: true, failed: false, retrying: true, retry: () => undefined }), "failed", "asking again never brings the skeleton back");
});

test("a failed refresh keeps a group it found, and takes back that there is none", () => {
  const read = { updatedAt: 1, pending: false, failed: true, retry: () => undefined };
  const whole = { watched: 12, complete: 12, partial: 0, pending: 0, asOfMs: 1 };
  const clean = { ...linksFixture([], 12), balanceHistory: "full" as const, history: whole };
  assert.deepEqual([linkedCheckState({ ...read, failed: false, links: clean }), bundleFact({ ...read, failed: false, links: clean })?.state], ["ok", "ok"]);
  assert.deepEqual([linkedCheckState({ ...read, links: clean }), bundleFact({ ...read, links: clean })], ["failed", null]);
  assert.deepEqual([linkedCheckState({ ...read, failed: false, expired: true, links: clean }), bundleFact({ ...read, failed: false, expired: true, links: clean })], ["failed", null], "too old to say so");
  const found = linksFixture([[0, 1]], 12);
  const grouped = { ...found, balanceHistory: "full" as const, history: whole, links: found.links.map(row => ({ ...row, count: 2 })) };
  assert.equal(bundleFact({ ...read, links: grouped })?.state, bundleFact({ ...read, failed: false, links: grouped })?.state);
  assert.notEqual(linkedCheckState({ ...read, expired: true, links: grouped }), "failed");
});

test("no verdict rules out a Bundle while any holder's history is unread, even one nobody watches yet", () => {
  const read = { updatedAt: null, pending: false, failed: false, retry: () => undefined };
  // The live reader's own shapes: `watched` leaves out the wallets still waiting.
  for (const history of [
    { watched: 1, complete: 1, partial: 0, pending: 3, asOfMs: 1 }, { watched: 0, complete: 0, partial: 0, pending: 4, asOfMs: null },
  ]) {
    const none = { ...linksFixture([], 4), balanceHistory: "full" as const, history };
    const seen = history.complete + history.partial;
    assert.equal(linkedFigure(none), "\u2014");
    assert.equal(linkedDetail(none), `${seen} of 4 wallets read`);
    assert.equal(historyLine(none), `${seen} of 4 wallets read`);
    assert.equal(linkedHeadline(none), "No links found so far among the top 4 holders");
    assert.equal(linkedCheckState({ ...read, links: none }), "none");
    assert.equal(bundleFact({ ...read, links: none }), null);
    const found = linksFixture([[0, 1]], 4);
    const known = { ...found, balanceHistory: "full" as const, history, links: found.links.map(row => ({ ...row, count: 2 })) };
    assert.match(linkedFigure(known), /^Yes/, "a group already found stands");
    assert.equal(bundleFact({ ...read, links: known })?.state, "watch");
  }
});

test("a wallet read only in part finds a Bundle but never rules one out, and a whole read does", () => {
  const read = { updatedAt: null, pending: false, failed: false, retry: () => undefined };
  const partly = evidenceFixture({ groups: [], medium: false });
  assert.deepEqual([linkedFigure(partly), linkedDetail(partly), linkedHeadline(partly)],
    ["None so far", "May miss links", "No links found so far among the top 80 holders"]);
  assert.deepEqual([linkedCheckState({ ...read, links: partly }), bundleFact({ ...read, links: partly })], ["none", null]);
  const whole = { ...partly, history: { ...partly.history!, partial: 0 } };
  assert.deepEqual([linkedFigure(whole), linkedHeadline(whole), bundleFact({ ...read, links: whole })?.state], ["None found", "No links found among the top 80 holders", "ok"]);
  // Repeat payers under the first band: their share stands, and it may still grow.
  const pair = linksFixture([[78, 79]]);
  const small = { ...pair, history: partly.history, links: pair.links.map(row => ({ ...row, count: 2 })), holders: pair.holders.map((row, i) => i > 77 ? { ...row, balance: row.balance / 4n } : row) };
  assert.deepEqual([linkedFigure(small), linkedCheckState({ ...read, links: small })], ["0.2% so far", "none"]);
  assert.deepEqual([linkedFigure({ ...small, history: whole.history }), linkedDetail({ ...small, history: whole.history })], ["No", "connected wallets hold 0.2%"]);
});

test("with no known supply repeat payers are counted, never No and never a share", () => {
  const found = linksFixture([[0, 1, 2]]);
  const links = { ...found, liveSupply: 0n, links: found.links.map(row => ({ ...row, kind: "transfer" as const, count: 2 })) };
  const read = { links, updatedAt: null, pending: false, failed: false, retry: () => undefined };
  assert.deepEqual([linkedFigure(links), linkedDetail(links)], ["3 wallets", "connected wallets, supply unknown"]);
  assert.deepEqual([linkedCheckState(read), bundleFact(read)], ["none", null], "a share nobody knows sits in no band");
  assert.equal(linkedFigure({ ...links, links: [] }), "None found", "with no repeat payers there is no share to miss");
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
  assert.equal(linkedHeadline(links([cluster(1, 0n)])), "Largest linked group holds 0% of supply");
  const dust = links([cluster(1, 21n), cluster(2, 1n)]);
  assert.equal(linkedHeadline({ ...dust, liveSupply: 0n }), "2 wallets in the largest linked group", "an unknown supply is never a dash");
  assert.equal(linkedHeadline(dust), "Largest linked group holds <0.01% of supply; 2 groups hold <0.01% in all");
  const noGroups = links([]);
  assert.deepEqual(supplySplit({ ...noGroups, holders: noGroups.holders.slice(0, 2) }, hues)!.keys[0], { tones: ["other"], label: "Top 2", held: "<0.01%" });
  assert.equal(linkedHeadline(links([cluster(1, 100n)])), "Largest linked group holds 0.01% of supply");
});

test("listed wallets show coverage gaps without scoring an unknown history", () => {
  const snapshot: CoinLinks = {
    ...links([]), liveSupply: 0n, balanceHistory: "snapshot",
    history: { complete: 3, partial: 1, pending: 196, watched: 6, asOfMs: null },
  };
  const read = { links: snapshot, failed: false, pending: false, retry: () => {}, updatedAt: null };
  assert.equal(linkedCheckState(read), "none");
  assert.equal(bundleFact(read), null);
  assert.equal(historyLine(snapshot), "4 of 200 wallets read", "said the same way as on a launched coin");
  assert.equal(linkedHeadline(snapshot), "No links found in available receipts");
  assert.equal(linkedHeadline({ ...snapshot, history: null }), "Wallet history unavailable");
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

test("first funding is a weak connection and the same transaction cannot strengthen itself", () => {
  const full = linksFixture([[0, 1]]);
  const row = { ...full.links[0]!, kind: "funded" as const };
  const duplicate = { ...row, kind: "asset_transfer" as const };
  const group = full.clusters[0]!;
  assert.equal(groupWays(group, [row, duplicate]), "One way");
  assert.equal(linkedFigure({ ...full, links: [row, duplicate] }), "None found");
  assert.equal(linkedFigure(full), "None found");
  assert.equal(linkedDetail(full), "weak connections only");
  assert.equal(largestCluster(full)?.balance, group.balance);
  const next = { ...duplicate, first: { ...row.first, txSlot: 9 } };
  assert.equal(groupWays(group, [row, next]), "One way");
  assert.equal(linkedState({ ...full, links: [row, next] }), "watch");
  assert.equal(linkedState({ ...full, links: [{ ...row, kind: "gas" }] }), "watch");
});

test("a one-off payment between two repeated pairs cannot combine their balances for Bundle", () => {
  const full = linksFixture([[0, 1, 2, 3]]);
  const [a, b, c, d] = full.clusters[0]!.members;
  const repeat = { ...full.links[0]!, count: 2 };
  const rows = [repeat, { ...repeat, from: b!, to: c!, count: 1 }, { ...repeat, from: c!, to: d! }];
  assert.equal(groupWays(full.clusters[0]!, rows), "One way");
  assert.equal(linkedState({ ...full, links: rows }), "watch");
  assert.equal(linkedState({ ...full, links: rows.map(link => ({ ...link, count: 2 })) }), "risk");
  assert.equal(linkedState({ ...full, links: rows.map(link => ({ ...link, count: 1 })) }), "ok");
  assert.equal(linkedState({ ...full, links: [{ ...repeat, to: a! }] }), "ok");
});

test("one-way sends never score as a Bundle: one stranger can pay any two holders, as often as they like", () => {
  const full = evidenceFixture({ groups: [] });
  const group = full.mediumGroups.find(row => row.relation === "one_way_transfer")!;
  const leg = group.proofs[0]!;
  const twice = { ...group, proofs: [leg, { ...leg, digest: "another" }, { ...leg, digest: "third" }] };
  assert.equal(groupWays(twice), "One way");
  // The payer sends to two large holders. Neither agreed to anything, so nothing may join them.
  const [whale, other] = full.holders.filter(holder => !holder.service);
  const spray = [whale!, other!].map((to, id) => ({
    ...group, id, members: [leg.from, to.address], proofs: ["a", "b"].map(digest => ({ ...leg, to: to.address, digest: digest + id })),
  }));
  const junk = spray.map(row => ({ ...row, relation: "unvalued_transfer" as const, coinType: null }));
  for (const mediumGroups of [[twice], spray, junk]) {
    assert.deepEqual(bundles({ ...full, mediumGroups }), []);
    assert.equal(linkedState({ ...full, mediumGroups }), "ok");
  }
});

test("burn and service wallets cannot join repeated payments or become ordinary funders", () => {
  const full = linksFixture([[0, 1]]);
  const repeat = { ...full.links[0]!, count: 3 };
  const listed = full.holders.map(h => h.address === repeat.from ? { ...h, service: { name: "Exchange", kind: "exchange" as const } } : h);
  assert.deepEqual(bundles({ ...full, links: [repeat], holders: listed }), []);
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
  assert.deepEqual(bundles(partial), []);
  const read = { links: partial, pending: false, failed: false, updatedAt: null, retry: () => undefined };
  assert.equal(bundleFact(read), null);
  const known = { ...partial, links: [{ ...full.links[0]!, count: 2 }] };
  assert.equal(bundleFact({ ...read, links: known })?.state, "watch");
  assert.equal(linkedDetail(known), "May miss links");
});

test("a handful of holders can prove a bundle and never rule one out", () => {
  const read = (from: CoinLinks) => ({ links: from, pending: false, failed: false, updatedAt: null, retry: () => undefined });
  const holding = (count: number) => { const none = links([]); return { ...none, holders: none.holders.slice(0, count) }; };
  assert.equal(bundleFact(read(holding(1))), null);
  assert.equal(linkedCheckState(read(holding(9))), "none");
  assert.deepEqual(bundleFact(read(holding(10))), { label: "Bundle", value: "None found", state: "ok" });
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
