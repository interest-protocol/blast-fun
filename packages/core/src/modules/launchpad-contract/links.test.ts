import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ContractViolation } from "./decimal.ts";
import { coinLinksPath, parseCoinLinks } from "./links.ts";

/** blast-infra docs/api.md's `links` example, verbatim. */
const BODY = JSON.parse(readFileSync(new URL("../../../test/fixtures/modules/launchpad-contract/fixtures/links.fixture.json", import.meta.url), "utf8")) as Record<string, unknown>;
const COIN = BODY.coin as string;
type Row = Record<string, string | null>;
type Body = Record<string, unknown> & { holders: Row[]; clusters: { members: string[] }[]; links: Row[] };
const copy = () => structuredClone(BODY) as Body;

test("blast-infra's links example parses with exact shares, clusters and proofs", () => {
  const links = parseCoinLinks(COIN, BODY);
  assert.equal(links.linkedShareBps, 3240n);
  assert.equal(links.clusters.length, 1);
  assert.equal(links.clusters[0]!.members.length, 3);
  assert.equal(links.clusters[0]!.soldBps, 1900n);
  assert.deepEqual(links.holders.map((holder) => holder.cluster), [0, 0, 0, null]);
  assert.equal(links.links[1]!.first.digest, null, "a plain transfer has no digest");
  assert.equal(links.links[0]!.first.digest, "8Lq3nTw9vXc2JbZp5RkHf7Ym4Ds1Ga6Ue2Wq9Nt3Hx5P");
});

test("answers that name the wrong coin, an unmapped member or a cross-cluster link are refused", () => {
  const refuse = (body: unknown, coin = COIN) => assert.throws(() => parseCoinLinks(coin, body), ContractViolation);
  refuse(BODY, `0x${"1".repeat(64)}::other::OTHER`);
  const member = copy();
  member.clusters[0]!.members[2] = member.holders[3]!.address!;
  refuse(member);
  const link = copy();
  link.links[0]!.to = link.holders[3]!.address!;
  refuse(link);
  const share = copy();
  share.holders[0]!.share_bps = "1501";
  refuse(share);
  const linked = copy();
  linked.linked_share_bps = "3241";
  refuse(linked);
  const twice = copy();
  twice.links.push({ ...twice.links[0]! });
  refuse(twice);
});

test("a link kind or cluster grade added upstream later is read around, not a failed answer", () => {
  const later = copy();
  later.links.push({ ...later.links[0]!, kind: "shared_funder" });
  (later.clusters[0] as Record<string, unknown>).grade = "medium";
  assert.equal(parseCoinLinks(COIN, later).links.length, (BODY.links as unknown[]).length);
  assert.equal(parseCoinLinks(COIN, later).clusters[0]!.grade, "medium");
});

test("a proof's time is optional, so the engine can add it without breaking this reader", () => {
  assert.equal(parseCoinLinks(COIN, BODY).links[0]!.last.timestampMs, null);
  const timed = copy();
  (timed.links[0] as Record<string, unknown>).last = { ...(timed.links[0] as unknown as Record<string, Record<string, unknown>>).last, timestamp_ms: 1_790_235_061_218 };
  assert.equal(parseCoinLinks(COIN, timed).links[0]!.last.timestampMs, 1_790_235_061_218);
});

test("the path takes only a canonical coin type", () => {
  assert.equal(coinLinksPath(COIN), `/v1/coins/${COIN}/links`);
  assert.throws(() => coinLinksPath("0x2::sui"));
  assert.equal(coinLinksPath(COIN, "2026-12-15"), `/v1/coins/${COIN}/links?day=2026-12-15`);
  assert.throws(() => coinLinksPath(COIN, "2026-02-30"));
});

/** blast-infra tests/fixtures/links/slice2-sample.json, verbatim: its contract test keeps the route's answer equal to it. */
const SLICE_TWO = JSON.parse(readFileSync(new URL("../../../test/fixtures/modules/launchpad-contract/fixtures/links.slice2.fixture.json", import.meta.url), "utf8")) as Record<string, unknown>;
const TWO_COIN = SLICE_TWO.coin as string;
type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- test edits of a JSON fixture
const two = () => structuredClone(SLICE_TWO) as Loose;

test("blast-infra's slice 2 sample parses: its kinds, services, funders, Medium groups, inflows and history", () => {
  const links = parseCoinLinks(TWO_COIN, SLICE_TWO);
  assert.deepEqual(new Set(links.links.map((link) => link.kind)), new Set((SLICE_TWO.links as Loose[]).map((link) => link.kind)));
  assert.equal(links.mediumGroups.length, (SLICE_TWO.medium_groups as unknown[]).length, "every relation in the sample is known");
  assert.equal(links.inflows.length, (SLICE_TWO.inflows as unknown[]).length);
  assert.equal(links.holders.filter((holder) => holder.service !== null).every((holder) => holder.cluster === null), true);
  assert.ok(links.holders.some((holder) => holder.service !== null), "the sample lists a service holder");
  assert.ok(links.holders.some((holder) => holder.funder !== null), "the sample has a funder");
  assert.ok(links.links.some((link) => link.first.txSlot === null), "crawled proofs have no position");
  assert.equal(links.balanceHistory, "full");
  const history = (SLICE_TWO.coverage as Loose).history;
  assert.deepEqual(links.history, { watched: history.watched, complete: history.complete, partial: history.partial, pending: history.pending, asOfMs: history.as_of });
  assert.ok(links.holders.some((holder) => holder.funder?.service), "the sample has a listed funder");
  assert.ok(links.inflows.some((inflow) => inflow.fromService !== null), "the sample has an inflow from a service");
  assert.equal(typeof links.inflowsTruncated, "boolean");
  assert.notEqual(links.possibleShareBps, null);
  assert.equal(links.pastFromMs, null, "an engine from before past maps names none");
  const dated = two();
  dated.coverage.past_from_ms = 1_790_000_000_000;
  assert.equal(parseCoinLinks(TWO_COIN, dated).pastFromMs, 1_790_000_000_000);
  const long = two();
  long.holders.find((holder: Loose) => holder.service !== null).service.name = "x".repeat(80);
  long.links[0].kind = "transfer_v2";
  const read = parseCoinLinks(TWO_COIN, long);
  assert.equal(read.holders.find((holder) => holder.service !== null)!.service!.name.length, 64, "a long service name is shortened");
  assert.equal(read.links.length, long.links.length - 1, "a later kind with a digit is read around");
  const funded = two();
  const withFunder = funded.holders.find((holder: Loose) => holder.funder !== null);
  withFunder.funder.service = { kind: "exchange", name: "An exchange" };
  const address = withFunder.address as string;
  assert.deepEqual(parseCoinLinks(TWO_COIN, funded).holders.find((holder) => holder.address === address)!.funder!.service, { kind: "exchange", name: "An exchange" }, "a listed funder carries its label");
  const older = two();
  delete older.holders.find((holder: Loose) => holder.address === address).funder.service;
  assert.equal(parseCoinLinks(TWO_COIN, older).holders.find((holder) => holder.address === address)!.funder!.service, null, "an engine before the label leaves it out");
  const summed = parseCoinLinks(TWO_COIN, { ...two(), service_share_bps: "120" });
  assert.equal(summed.serviceShareBps, 120n, "the P0 fix's services share is read when sent");
});

test("an answer from before slice 2 still parses, with the new parts empty", () => {
  const before = parseCoinLinks(COIN, BODY);
  assert.deepEqual(
    [before.mediumGroups, before.inflows, before.inflowsTruncated, before.coins.size, before.history, before.balanceHistory, before.possibleShareBps],
    [[], [], false, 0, null, null, null],
  );
  assert.deepEqual(before.holders.map((holder) => [holder.funder, holder.service]), before.holders.map(() => [null, null]));
});

test("a capped answer says what it left out; one from before the cap left out nothing", () => {
  const before = parseCoinLinks(TWO_COIN, two());
  assert.deepEqual([before.linksOmitted, before.mediumGroupsOmitted], [0, 0]);
  const whole = parseCoinLinks(TWO_COIN, { ...two(), links_omitted: 0, medium_groups_omitted: 0 });
  assert.deepEqual([whole.linksOmitted, whole.mediumGroupsOmitted], [0, 0]);
  const body = two();
  // Groups come in the engine's order, and a size cap can cut the transfers in below 100.
  const capped = parseCoinLinks(TWO_COIN, { ...body, medium_groups: [...body.medium_groups].reverse(), inflows_truncated: true, links_omitted: 12, medium_groups_omitted: 340 });
  assert.deepEqual([capped.linksOmitted, capped.mediumGroupsOmitted, capped.inflowsTruncated], [12, 340, true]);
  assert.equal(capped.mediumGroups.length, before.mediumGroups.length);
  const one = parseCoinLinks(TWO_COIN, { ...two(), links_omitted: 5, medium_groups_omitted: null });
  assert.deepEqual([one.linksOmitted, one.mediumGroupsOmitted], [5, 0], "each is read alone; null is none, like the other later keys");
  for (const wrong of [-1, 1.5, "3", true]) {
    assert.throws(() => parseCoinLinks(TWO_COIN, { ...two(), links_omitted: wrong }), /links_omitted/);
    assert.throws(() => parseCoinLinks(TWO_COIN, { ...two(), medium_groups_omitted: wrong }), /medium_groups_omitted/);
  }
});

/** The body with a key no reader knows on every object in it; `coins` maps coin types, so only its values get one. */
function withLaterKeys(value: unknown, isMap = false): unknown {
  if (Array.isArray(value)) return value.map((each) => withLaterKeys(each));
  if (value === null || typeof value !== "object") return value;
  const entries = Object.entries(value).map(([key, each]) => [key, withLaterKeys(each, key === "coins")]);
  return Object.fromEntries(isMap ? entries : [...entries, ["a_later_key", { nested: true }]]);
}

test("a key the engine adds later is ignored at the top level and in every nested object", () => {
  const top = { ...two(), a_later_key: 7 };
  assert.deepEqual(parseCoinLinks(TWO_COIN, top), parseCoinLinks(TWO_COIN, two()));
  assert.deepEqual(parseCoinLinks(TWO_COIN, withLaterKeys(two())), parseCoinLinks(TWO_COIN, two()));
  assert.deepEqual(parseCoinLinks(COIN, withLaterKeys(BODY)), parseCoinLinks(COIN, BODY), "the answer from before slice 2 too");
});

test("ignoring later keys never excuses a known one that is missing or wrong", () => {
  const missing = withLaterKeys(two()) as Loose;
  delete missing.live_supply;
  assert.throws(() => parseCoinLinks(TWO_COIN, missing), /live_supply: is required/);
  const nested = withLaterKeys(two()) as Loose;
  delete nested.links[0].first.checkpoint;
  assert.throws(() => parseCoinLinks(TWO_COIN, nested), /checkpoint: is required/);
  const wrong = withLaterKeys(two()) as Loose;
  wrong.holders[0].balance = 5;
  assert.throws(() => parseCoinLinks(TWO_COIN, wrong), ContractViolation);
  assert.throws(() => parseCoinLinks(TWO_COIN, { ...two(), coverage: [] }), /coverage: must be an object/);
});

test("a relation, link kind or service kind added later is read around, not a failed answer", () => {
  const later = two();
  later.medium_groups.push({ ...later.medium_groups[0], id: 99, relation: "a_later_relation" });
  later.links.push({ ...later.links[0], kind: "a_later_kind" });
  const labelled = later.holders.find((holder: Loose) => holder.service !== null);
  labelled.service = { kind: "a_later_service", name: "Somewhere" };
  const links = parseCoinLinks(TWO_COIN, later);
  assert.equal(links.mediumGroups.length, (SLICE_TWO.medium_groups as unknown[]).length);
  assert.equal(links.links.length, (SLICE_TWO.links as unknown[]).length);
  assert.deepEqual([links.linksOmitted, links.mediumGroupsOmitted], [1, 1], "what it could not word counts as not listed");
  assert.deepEqual(links.holders.find((holder) => holder.address === labelled.address)!.service, { kind: "service", name: "Somewhere" });
});

test("slice 2 rows that break the contract are refused", () => {
  const refuse = (edit: (body: Loose) => void) => {
    const body = two();
    edit(body);
    assert.throws(() => parseCoinLinks(TWO_COIN, body), ContractViolation);
  };
  const outsider = `0x${"9".repeat(64)}`;
  refuse((body) => { body.medium_groups[0].members[0] = outsider; });
  refuse((body) => { body.medium_groups[0].share_bps = "9999"; });
  refuse((body) => { body.medium_groups[0].proofs = []; });
  refuse((body) => { body.inflows[0].to = outsider; });
  refuse((body) => { body.links[0].coin_type = "0x2::sui::SUI"; });
  refuse((body) => { body.links[0].first = { ...body.links[0].first, digest: null, tx_slot: null }; });
  refuse((body) => { body.coverage.balance_history = "partial"; });
  refuse((body) => { body.holders.find((holder: Loose) => holder.funder !== null).funder.digest = null; });
  refuse((body) => {
    const labelled = body.holders.find((holder: Loose) => holder.service !== null);
    const clustered = body.holders.find((holder: Loose) => holder.cluster !== null);
    labelled.cluster = clustered.cluster;
  });
});

test("slice 2 edges: generic coins, a pair linked in two coins, sums past u64, unusable coin metadata", () => {
  const body = two();
  const lp = `0x${"a".repeat(64)}::lp::LP<0x${"b".repeat(64)}::a::A, 0x${"c".repeat(64)}::b::B>`;
  body.medium_groups[0].coin_type = lp;
  body.coins[lp] = { symbol: "X".repeat(40), decimals: 255 };
  const transfer = body.links.find((link: Loose) => link.kind === "transfer") ?? body.links[0];
  body.links.push({ ...transfer, coin_type: `0x${"e".repeat(64)}::usdc::USDC` });
  transfer.amount = (1n << 70n).toString();
  body.inflows[0].amount = (1n << 70n).toString();
  body.inflows[0].from_service = { kind: "exchange", name: "An exchange" };
  const links = parseCoinLinks(TWO_COIN, body);
  assert.deepEqual(links.inflows[0]!.fromService, { kind: "exchange", name: "An exchange" });
  assert.equal(links.mediumGroups[0]!.coinType, lp);
  assert.deepEqual(links.coins.get(lp), { symbol: null, decimals: null }, "unusable metadata reads as unknown");
  assert.equal(links.links.length, (SLICE_TWO.links as unknown[]).length + 1, "the same pair in two coins is two rows");
  assert.ok(links.links.some((link) => link.amount === 1n << 70n));
  assert.equal(links.inflows[0]!.amount, 1n << 70n);
});

test("wallet-only evidence is distinct from a presale with no history", () => {
  const snapshot = two();
  Object.assign(snapshot.coverage, { balance_history: "none", wallet_evidence: true, changes_per_holder: 0 });
  assert.equal(parseCoinLinks(TWO_COIN, snapshot).balanceHistory, "snapshot");
  snapshot.coverage.balance_history = "full";
  assert.throws(() => parseCoinLinks(TWO_COIN, snapshot), ContractViolation);
  snapshot.coverage.balance_history = "none";
  delete snapshot.coverage.wallet_evidence;
  assert.equal(parseCoinLinks(TWO_COIN, snapshot).balanceHistory, "none");
});
