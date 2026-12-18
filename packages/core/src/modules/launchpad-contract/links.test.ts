import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ContractViolation } from "./decimal.ts";
import { coinLinksPath, parseCoinLinks } from "./links.ts";

/** blast-infra docs/api.md's `links` example, verbatim. */
const BODY = JSON.parse(readFileSync(new URL("./links.fixture.json", import.meta.url), "utf8")) as Record<string, unknown>;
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
  const extra = copy();
  extra.surprise = true;
  refuse(extra);
  const linked = copy();
  linked.linked_share_bps = "3241";
  refuse(linked);
  const twice = copy();
  twice.links.push({ ...twice.links[0]! });
  refuse(twice);
});

test("a link kind or grade added upstream later is read around, not a failed answer", () => {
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
});

/** The slice 2 keys, all optional: a body with every one of them, on the verbatim example. */
function sliceTwo(): Body & Record<string, unknown> {
  const body = copy() as Body & Record<string, unknown>;
  const [a, b, c, outside] = body.holders.map((holder) => holder.address!) as [string, string, string, string];
  const usdc = `0x${"d".repeat(64)}::usdc::USDC`;
  const leg = (address: string, direction: string) => ({ address, direction, amount: "5000000", digest: null, checkpoint: 9, timestamp_ms: 1_790_000_000_000 });
  (body.links[0] as Record<string, unknown>).coin_type = usdc;
  (body.links[0] as Record<string, unknown>).grade = "strong";
  (body.links[0] as unknown as Record<string, Record<string, unknown>>).last = { ...(body.links[0] as unknown as Record<string, Record<string, unknown>>).last, tx_slot: null, timestamp_ms: 1_790_000_000_000, amount: "5000000" };
  (body.holders[1] as Record<string, unknown>).funder = { address: a, is_holder: true, coin_type: `0x${"0".repeat(63)}2::sui::SUI`, amount: "1000000000", digest: null, checkpoint: 5, timestamp_ms: 1_700_000_000_000 };
  body.possible_share_bps = "3300";
  body.possible_wallets = 4;
  body.medium_groups = [
    { id: 0, kind: "shared_counterparty", via: `0x${"e".repeat(64)}`, via_label: null, coin_type: usdc, share_bps: "60", members: [leg(c, "sent_to"), leg(outside, "sent_to")] },
    { id: 1, kind: "a_later_kind", via: null, via_label: null, coin_type: usdc, share_bps: "1", members: [leg(a, "sent"), leg(b, "received")] },
    { id: 2, kind: "same_funder", via: `0x${"f".repeat(64)}`, via_label: "Bridge", coin_type: usdc, share_bps: "1", members: [leg(a, "funded_by"), leg(b, "a_later_direction")] },
  ];
  body.inflows = [{ to: b, from: `0x${"e".repeat(64)}`, amount: "100", share_bps: "0", count: 1, first: { digest: null, checkpoint: 3, tx_slot: null }, last: { digest: null, checkpoint: 4, tx_slot: 2 } }];
  body.coins = { [usdc]: { symbol: "USDC", decimals: 6 }, [`0x${"c".repeat(64)}::new::NEW`]: { symbol: null, decimals: null } };
  (body.coverage as Record<string, unknown>).history = { complete: 3, partial: 1, pending: 0 };
  return body;
}

test("slice 2 keys parse: cross-coin links, funders, Medium groups, inflows, coins and history", () => {
  const links = parseCoinLinks(COIN, sliceTwo());
  assert.equal(links.links[0]!.coinType.endsWith("::usdc::USDC"), true);
  assert.equal(links.links[0]!.last.txSlot, null);
  assert.equal(links.links[0]!.last.amount, 5_000_000n);
  assert.equal(links.links[1]!.coinType, COIN, "a row without coin_type is this coin");
  assert.equal(links.holders[1]!.funder?.isHolder, true);
  assert.equal(links.holders[0]!.funder, null);
  assert.equal(links.possibleShareBps, 3300n);
  assert.deepEqual(links.mediumGroups.map((group) => group.kind), ["shared_counterparty"], "an unknown kind, or a group left with one known member, is dropped");
  assert.equal(links.inflows[0]!.amount, 100n);
  assert.deepEqual(links.coins.get(`0x${"c".repeat(64)}::new::NEW`), { symbol: null, decimals: null });
  assert.deepEqual(links.history, { complete: 3, partial: 1, pending: 0 });
  const before = parseCoinLinks(COIN, BODY);
  assert.deepEqual([before.mediumGroups, before.inflows, before.coins.size, before.history, before.possibleShareBps], [[], [], 0, null, null]);
});

test("slice 2 rows that name outsiders as holders, or bad coin types, are refused", () => {
  const refuse = (body: unknown) => assert.throws(() => parseCoinLinks(COIN, body), ContractViolation);
  const member = sliceTwo();
  (member.medium_groups as { members: { address: string }[] }[])[0]!.members[0]!.address = `0x${"9".repeat(64)}`;
  refuse(member);
  const inflow = sliceTwo();
  (inflow.inflows as { to: string }[])[0]!.to = `0x${"9".repeat(64)}`;
  refuse(inflow);
  const coin = sliceTwo();
  (coin.links[0] as Record<string, unknown>).coin_type = "0x2::sui::SUI";
  refuse(coin);
  const extra = sliceTwo();
  (extra.coverage as Record<string, unknown>).surprise = 1;
  refuse(extra);
});

test("slice 2 edges: generic coins, a pair linked in two coins, sums past u64, nulls for absent keys", () => {
  const body = sliceTwo();
  const lp = `0x${"a".repeat(64)}::lp::LP<0x${"b".repeat(64)}::a::A, 0x${"c".repeat(64)}::b::B>`;
  (body.medium_groups as Record<string, unknown>[])[0]!.coin_type = lp;
  (body.coins as Record<string, unknown>)[lp] = { symbol: "X".repeat(40), decimals: 255 };
  body.links.push({ ...body.links[1]!, coin_type: `0x${"0".repeat(63)}2::sui::SUI` } as Row);
  body.links[1]!.amount = (1n << 70n).toString();
  (body.inflows as Record<string, unknown>[])[0]!.amount = (1n << 70n).toString();
  body.possible_wallets = null;
  (body.coverage as Record<string, unknown>).history = null;
  const links = parseCoinLinks(COIN, body);
  assert.equal(links.mediumGroups[0]!.coinType, lp);
  assert.deepEqual(links.coins.get(lp), { symbol: null, decimals: null }, "unusable metadata reads as unknown");
  assert.equal(links.links.length, 3, "the same pair in this coin and in SUI is two rows");
  assert.equal(links.links[1]!.amount, 1n << 70n);
  assert.equal(links.possibleWallets, null);
  assert.equal(links.history, null);
});
