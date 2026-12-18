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
