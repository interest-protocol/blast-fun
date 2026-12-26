import { testClient } from "../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { blastSuiDepositReceiptBcs, blastSuiDepositReceiptType } from "@interest-protocol/blast-sdk/blast-sui";
import { ObjectError, type ClientWithCoreApi } from "@mysten/sui/client";
import { MemoryRateLimiter, withRouteLimits } from "@blast/core/modules/web-security/route-limits.ts";
import { createLstReceiptReads } from "./chain.ts";
import { createLstReceiptImageRoute, receiptPicture, type DepositReceipt, type EpochClock } from "./route.ts";
import { receiptSvg } from "./svg.ts";

const DAY = 86_400_000;
const STARTED = Date.UTC(2026, 11, 26, 0, 5, 47);
const CLOCK: EpochClock = { epoch: 1353n, startedAtMs: STARTED, durationMs: DAY, safeMode: false };
const RECEIPT: DepositReceipt = { principalSui: 100_000_000_000n, activationEpoch: 1354n };
const ID = `0x${"ab".repeat(32)}`;
const PACKAGE = `0x${"c3".repeat(32)}`;

/** The HH:MM:SS a renderer without animation shows: each reel's resting row. */
function stillClock(svg: string): string {
  const digits = [...svg.matchAll(/<g transform="translate\(0 -?(\d+)\)">((?:<text[^>]*>\d<\/text>)+)/g)].map(([, offset, rows]) =>
    [...rows!.matchAll(/>(\d)</g)][Number(offset) / 120]![1]);
  return `${digits.slice(0, 2).join("")}:${digits.slice(2, 4).join("")}:${digits.slice(4).join("")}`;
}

test("a waiting receipt counts down to its epoch and names the fixed time", () => {
  const picture = receiptPicture(RECEIPT, CLOCK, STARTED + 37 * 60_000 + 25_000);
  assert.equal(picture.state, "waiting");
  const svg = receiptSvg(picture);
  assert.equal(stillClock(svg), "23:22:35");
  assert.match(svg, />27 Dec, 00:05 UTC</);
  assert.match(svg, />100 SUI</);
  assert.doesNotMatch(svg, /<script|<style|href=|Claim opens in/);
});

test("the still clock is right at every digit boundary", () => {
  for (const [seconds, expected] of [[1, "00:00:01"], [59, "00:00:59"], [60, "00:01:00"], [3_599, "00:59:59"], [3_600, "01:00:00"], [35_999, "09:59:59"], [36_000, "10:00:00"], [86_399, "23:59:59"]] as const) {
    const picture = receiptPicture(RECEIPT, CLOCK, STARTED + DAY - seconds * 1_000);
    assert.equal(stillClock(receiptSvg(picture)), expected);
  }
});

test("a receipt is ready only once the chain starts its epoch with new rates", () => {
  assert.equal(receiptPicture(RECEIPT, CLOCK, STARTED + DAY + 60_000).state, "opening", "the clock ran out, the epoch has not changed");
  assert.equal(receiptPicture(RECEIPT, { ...CLOCK, epoch: 1354n }, STARTED).state, "ready");
  assert.equal(receiptPicture(RECEIPT, { ...CLOCK, epoch: 1360n }, STARTED).state, "ready");
  assert.equal(receiptPicture(RECEIPT, { ...CLOCK, epoch: 1354n, safeMode: true }, STARTED).state, "opening");
});

function route(options: Partial<{ receipt: DepositReceipt | null; epoch: EpochClock; fails: boolean }> = {}) {
  const limiter = new MemoryRateLimiter();
  return createLstReceiptImageRoute({
    receipt: async () => {
      if (options.fails) throw new Error("node offline");
      return options.receipt === undefined ? RECEIPT : options.receipt;
    },
    epoch: async () => options.epoch ?? CLOCK,
    limit: (client, buckets, handler) => withRouteLimits(client, buckets, handler, { limiter }),
    now: () => STARTED + 60_000,
  });
}

const request = (id = ID) => new Request(`https://www.blast.fun/api/v1/lst/receipts/${id}/image`);
const client = testClient("203.0.113.9");

test("a countdown is never stored, and a ready receipt is stored briefly", async () => {
  const waiting = await route()(request(), client);
  assert.equal(waiting.status, 200);
  assert.equal(waiting.headers.get("content-type"), "image/svg+xml; charset=utf-8");
  assert.equal(waiting.headers.get("cache-control"), "no-store");
  assert.equal(stillClock(await waiting.text()), "23:59:00");

  const ready = await route({ epoch: { ...CLOCK, epoch: 1354n } })(request(), client);
  assert.equal(ready.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
  assert.match(await ready.text(), /Ready to claim/);
});

test("bad ids, missing receipts and a failing node each get their own answer", async () => {
  for (const id of ["0x1", "..", `${ID}00`, "%3Cscript%3E"]) assert.equal((await route()(request(id), client)).status, 400, id);
  assert.equal((await route({ receipt: null })(request(), client)).status, 404);
  const down = await route({ fails: true })(request(), client);
  assert.equal(down.status, 503);
  assert.equal(down.headers.get("retry-after"), "5");
});

test("one client address gets 300 pictures a minute", async () => {
  const limited = route();
  const statuses = await Promise.all(Array.from({ length: 301 }, async () => (await limited(request(), client)).status));
  assert.equal(statuses.filter((status) => status === 429).length, 1);
});

function node(type: string, failure?: Error) {
  const calls = { object: 0, epoch: 0 };
  const uid = { id: { bytes: ID } };
  const content = blastSuiDepositReceiptBcs.serialize({
    id: uid,
    vault_id: { bytes: PACKAGE },
    staked_sui: { id: uid, pool_id: { bytes: PACKAGE }, stake_activation_epoch: 1354n, principal: { value: 5_000_000_000n } },
  }).toBytes();
  const core = {
    async getObject() {
      calls.object++;
      if (failure) throw failure;
      return { object: { objectId: ID, type, owner: { $kind: "AddressOwner", AddressOwner: PACKAGE }, content } };
    },
    async getCurrentSystemState() {
      calls.epoch++;
      return { systemState: { epoch: "1353", epochStartTimestampMs: String(STARTED), safeMode: false, parameters: { epochDurationMs: String(DAY) } } };
    },
  };
  return { calls, client: { core } as unknown as ClientWithCoreApi };
}

test("reads decode the released package's receipts and share repeat reads", async () => {
  const { calls, client: chain } = node(blastSuiDepositReceiptType(PACKAGE));
  const reads = createLstReceiptReads(() => ({ client: chain, originalPackageId: PACKAGE }));
  const found = await Promise.all([reads.receipt(ID), reads.receipt(ID)]);
  assert.deepEqual(found[0], { principalSui: 5_000_000_000n, activationEpoch: 1354n });
  await reads.receipt(ID);
  assert.deepEqual(await reads.epoch(), CLOCK);
  await reads.epoch();
  assert.deepEqual(calls, { object: 1, epoch: 1 });
});

test("another object, a claimed receipt and an unreleased package have no picture; a node failure is not one of them", async () => {
  const read = (type: string, failure?: Error) =>
    createLstReceiptReads(() => ({ client: node(type, failure).client, originalPackageId: PACKAGE })).receipt(ID);
  const type = blastSuiDepositReceiptType(PACKAGE);
  assert.equal(await read(blastSuiDepositReceiptType(ID)), null, "another package's type");
  assert.equal(await read(type, new ObjectError("notFound", "gone", { reason: "notFound" })), null);
  assert.equal(await createLstReceiptReads(() => null).receipt(ID), null);
  await assert.rejects(read(type, new TypeError("fetch failed")));
});
