import test from "node:test";
import assert from "node:assert/strict";
import { groupActivitySchema, type GroupActivity, type GroupEvent } from "@blast/core/web/contracts/group-activity.ts";
import { linksFixture } from "#web/components/blast-ui/blocks/coin/linked-holders.example-data.ts";
import { createVisitStore, dayOf, matchesRead, nextRead, parseVisit, reportVisit, sameVisit, visitOf } from "./map-visit.ts";

const address = (c: string) => "0x" + c.repeat(64);
const a = address("1"), b = address("2"), c = address("3");
const coin = a + "::test::TEST";
const previous = { checkpoint: "10", groups: [[a, b]] };
const target = { checkpoint: "20", groups: [[b, c]] };
const request = { wallets: [a, b], after_checkpoint: "10", map_checkpoint: "20" };
const leg = { digest: "x".repeat(44), checkpoint: "11", tx_slot: "3", timestamp_ms: "1787000000000", coin_atoms: "9007199254740993" };
const buy: GroupEvent = { ...leg, kind: "trade_buy", id: "buy", wallet: a, quote_atoms: null, settlement: "gross", venue: null, quote_type: "SUI" };
const internal: GroupEvent = { ...leg, kind: "transfer_internal", id: "internal", from: a, to: b };
const page: GroupActivity = groupActivitySchema.parse({
  coin_type: coin, after_checkpoint: "10", map_checkpoint: "20", first_checkpoint: "11", through_checkpoint: "20",
  events: [buy, internal], next: null, status: "covered", gaps: [],
});

test("prior groups include exits, ignore group ids and reject invalid device history", () => {
  const view = { clusters: [{ members: [b, a], id: 8 }], checkpoint: 10 } as unknown as Parameters<typeof visitOf>[0];
  assert.ok(sameVisit(visitOf(view), previous));
  assert.deepEqual(parseVisit(JSON.stringify(previous)), previous);
  for (const raw of ["{", "null", JSON.stringify({ ...previous, groups: [[a, a]] }), JSON.stringify({ ...previous, groups: [[a, b], [c, a]] })])
    assert.equal(parseVisit(raw), null);
  assert.equal(matchesRead(page, coin, request), true);
  assert.equal(matchesRead(page, coin, { ...request, wallets: [b, c] }), false);
  assert.equal(matchesRead(page, coin + "X", request), false);
  assert.equal(matchesRead(page, coin, { ...request, map_checkpoint: "22" }), false);
});

test("one digest with multiple legs counts once, internal movements stay separate and amounts remain exact", () => {
  const first = { ...page, events: [buy], next: "cursor" };
  assert.deepEqual(nextRead(first), { after_checkpoint: "10", before: "cursor" });
  assert.equal(reportVisit([first], previous, target).complete, false);
  const report = reportVisit([first, page], previous, target);
  assert.deepEqual([report.complete, report.count, report.events.length], [true, 1, 2]);
  assert.equal(report.gross, true);
  assert.equal(report.totals.trade_buy, BigInt(leg.coin_atoms));
  assert.equal(report.totals.transfer_internal, BigInt(leg.coin_atoms));
  assert.equal(report.totals.transfer_out, 0n);
  assert.equal(reportVisit([first, { ...page, through_checkpoint: "18" }], previous, target).consistent, false);
  assert.equal(reportVisit([first, first], previous, target).consistent, false);
  const conflict = { ...page, events: [{ ...buy, coin_atoms: "1" }] };
  assert.equal(reportVisit([first, conflict], previous, target).consistent, false);
});

test("never advance on a partial response, missing receipt coverage or unclassified movement", () => {
  const empty = { ...page, events: [] };
  assert.equal(reportVisit([empty], previous, target).complete, true);
  for (const gap of ["market_lag", "early_history", "receipts_lag", "presale_lag", "receipt_coverage_missing",
    "checkpoint_history_missing", "unclassified_movements", "window_limit"] as const) {
    assert.equal(reportVisit([{ ...empty, gaps: [gap] }], previous, target).complete, false);
  }
  for (const status of ["unavailable", "behind"] as const)
    assert.equal(reportVisit([{ ...empty, status }], previous, target).complete, false);
  assert.equal(matchesRead({ ...empty, first_checkpoint: "13" }, coin, request), false);
  assert.equal(matchesRead({ ...page, events: [{ ...internal, to: c }] }, coin, request), false);
});

test("a long absence advances by covered windows only once the final page lands", () => {
  const first: GroupActivity = { ...page, through_checkpoint: "15", gaps: ["window_limit"] };
  assert.deepEqual(nextRead(first), { after_checkpoint: "15" });
  assert.equal(reportVisit([first], previous, target).complete, false);
  const second = { ...page, after_checkpoint: "15", first_checkpoint: "16", events: [] };
  assert.equal(reportVisit([first, second], previous, target).complete, true);
  assert.equal(reportVisit([{ ...first, gaps: ["receipts_lag", "window_limit"] }, second], previous, target).complete, true);
  assert.equal(reportVisit([{ ...first, gaps: ["early_history", "window_limit"] }, second], previous, target).complete, false);
  assert.equal(reportVisit([first, { ...second, after_checkpoint: "17" }], previous, target).complete, false);
});

test("device history starts after hydration and repeated subscriptions and saves write once", () => {
  let raw: string | null = null;
  let reads = 0;
  let writes = 0;
  const device = {
    read() { reads++; return raw; },
    write(value: string) { writes++; raw = value; return true; },
  };
  const initial = createVisitStore(previous, device);
  assert.equal(initial.snapshot(), undefined);
  assert.deepEqual([reads, writes], [0, 0]);
  initial.subscribe(() => undefined)();
  initial.subscribe(() => undefined)();
  assert.deepEqual(initial.snapshot()?.baseline, previous);
  assert.deepEqual([reads, writes], [1, 1]);

  const update = createVisitStore(target, device);
  const unsubscribe = update.subscribe(() => undefined);
  update.save();
  update.save();
  assert.equal(writes, 2);
  assert.deepEqual(parseVisit(raw), target);
  assert.deepEqual(update.snapshot(), { baseline: previous, saved: true });
  unsubscribe();
});

test("an empty first map, blocked storage and a newer visit in another tab cannot overwrite history", () => {
  const denied = { read: () => null, write: () => false };
  const empty = createVisitStore({ ...target, groups: [] }, denied);
  empty.subscribe(() => undefined)();
  assert.equal(empty.snapshot()?.baseline, null);
  const blocked = createVisitStore(target, denied);
  blocked.subscribe(() => undefined)();
  assert.equal(blocked.snapshot()?.baseline, false);

  let raw = JSON.stringify(previous);
  const store = createVisitStore(target, { read: () => raw, write: () => assert.fail("stale visit write") });
  const unsubscribe = store.subscribe(() => undefined);
  raw = JSON.stringify({ ...target, checkpoint: "30" });
  store.save();
  assert.deepEqual(store.snapshot(), { baseline: previous, saved: false });
  unsubscribe();
});

test("the summary counts distinct participants per action, not everyone watched", () => {
  const events: GroupEvent[] = [buy, { ...buy, id: "another" }, internal,
    { ...leg, kind: "transfer_in", id: "in", from: c, to: b },
    { ...leg, kind: "transfer_out", id: "out", from: a, to: c }];
  const report = reportVisit([{ ...page, events }], previous, target);
  assert.deepEqual(report.participants.get("trade_buy"), new Set([a]));
  assert.deepEqual(report.participants.get("transfer_in"), new Set([b]));
  assert.deepEqual(report.participants.get("transfer_out"), new Set([a]));
  assert.deepEqual(report.participants.get("transfer_internal"), new Set([a]));
  assert.equal(report.totals.trade_buy, BigInt(leg.coin_atoms) * 2n);
});

test("the last day starts at a payment known to be older, and says so when it has to estimate", () => {
  const data = linksFixture([[0, 1]], 3);
  const links = { ...data, checkpoint: 358_683_217, timestampMs: 1_787_000_000_000, links: [] };
  const since = links.timestampMs - 86_400_000;
  const groups = [data.clusters[0]!.members.toSorted()];
  assert.deepEqual(dayOf(links), { previous: { checkpoint: "358283217", groups }, since, exact: false }, "no payment to go by: a usual day");
  assert.equal(dayOf({ ...links, checkpoint: 5 }).previous.checkpoint, "0");
  // Checkpoints came faster that day: the usual count would have started inside it.
  const [row] = data.links;
  const paid = (checkpoint: number, timestampMs: number | null) => {
    const proof = { digest: null, checkpoint, txSlot: 1, timestampMs };
    return { ...row!, first: proof, last: proof };
  };
  const dated = { ...links, links: [paid(358_100_000, since - 5), paid(358_150_000, since), paid(358_400_000, since + 1), paid(358_300_000, null)] };
  assert.deepEqual([dayOf(dated).previous.checkpoint, dayOf(dated).exact], ["358149999", true], "the newest payment at or before the start");
  assert.deepEqual([dayOf({ ...links, links: [paid(300_000_000, since - 5)] }).previous.checkpoint, dayOf({ ...links, links: [paid(300_000_000, since - 5)] }).exact], ["358283217", false], "too far back to read");
  const late = { ...buy, id: "late", timestamp_ms: String(since) };
  const early = { ...buy, id: "early", timestamp_ms: String(since - 1) };
  const report = reportVisit([{ ...page, events: [early, late] }], previous, target, since);
  assert.deepEqual([report.events.map(({ id }) => id), report.reached], [["late"], true]);
  assert.equal(reportVisit([{ ...page, events: [late] }], previous, target, since).reached, false);
  assert.equal(reportVisit([{ ...page, events: [early, late] }], previous, target).events.length, 2, "since last visit counts everything read");
});
