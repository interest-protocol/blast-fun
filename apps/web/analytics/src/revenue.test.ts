import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { test } from "node:test";
import { createRevenueReader } from "./revenue.ts";

const sui = "sui:0x2::sui::SUI";
const other = "sui:0x3::asset::ASSET";

test("revenue uses complete UTC periods, exact asset amounts, and propagates unknown attribution", async () => {
  const requested: string[] = [];
  const read = createRevenueReader({
    now: () => Date.parse("2026-12-01T22:00:00Z"),
    fetcher: async (input) => {
      const date = new URL(String(input)).searchParams.get("date");
      assert.ok(date);
      requested.push(date);
      if (date === "2026-11-23") return new Response(null, { status: 404 });
      return Response.json({
        date,
        dailyRevenue: {
          curve: {
            [sui]: "9007199254740993",
            [other]: date === "2026-11-29" ? null : "3",
          },
          router: { [sui]: "1" },
        },
      });
    },
  });
  const [report, shared] = await Promise.all([read(), read()]);
  assert.equal(report, shared);
  assert.equal(await read(), report);
  assert.equal(requested.length, 30);
  assert.equal(new Set(requested).size, 30);
  assert.equal(requested[0], "2026-11-30");
  assert.equal(requested[29], "2026-11-01");
  assert.deepEqual(report, {
    through: "2026-11-30",
    failedDays: 0,
    periods: [
      {
        days: 1,
        publishedDays: 1,
        assets: { [sui]: "9007199254740994", [other]: "3" },
      },
      {
        days: 7,
        publishedDays: 7,
        assets: { [sui]: "63050394783186958", [other]: null },
      },
      {
        days: 30,
        publishedDays: 29,
        assets: { [sui]: "261208778387488826", [other]: null },
      },
    ],
  });
});

test("a verified empty day is distinguishable from a missing or misdated publication", async () => {
  const read = createRevenueReader({
    now: () => Date.parse("2026-12-01T00:01:00Z"),
    fetcher: async () =>
      Response.json({ date: "2026-11-30", dailyRevenue: {} }),
  });
  const report = await read();
  assert.equal(report.failedDays, 29);
  assert.deepEqual(report.periods, [
    { days: 1, publishedDays: 1, assets: {} },
    { days: 7, publishedDays: 1, assets: {} },
    { days: 30, publishedDays: 1, assets: {} },
  ]);
});

test("delivery failures preserve published dates from a partial report for concurrent readers", async () => {
  let clock = Date.parse("2026-12-01T10:00:00Z");
  let failed = false;
  const read = createRevenueReader({
    now: () => clock,
    fetcher: async (input) => {
      const date = new URL(String(input)).searchParams.get("date");
      if (failed || date === "2026-11-29") {
        return new Response(null, { status: 503 });
      }
      return Response.json({ date, dailyRevenue: { curve: { [sui]: "1" } } });
    },
  });
  const baseline = await read();
  assert.equal(baseline.failedDays, 1);
  assert.deepEqual(
    baseline.periods.map(({ publishedDays }) => publishedDays),
    [1, 6, 29],
  );
  clock += 2 * 60_000;
  failed = true;
  const [unavailable, concurrent] = await Promise.all([read(), read()]);
  assert.equal(unavailable, concurrent);
  assert.deepEqual(unavailable, { ...baseline, failedDays: 30 });
});

test("a request after UTC midnight waits for the new window within the concurrency limit", async () => {
  let clock = Date.parse("2026-12-01T23:59:59Z");
  let active = 0;
  let peak = 0;
  const gate = new EventEmitter();
  const firstBatch = once(gate, "release");
  const read = createRevenueReader({
    now: () => clock,
    concurrency: 2,
    fetcher: async (input) => {
      active++;
      peak = Math.max(peak, active);
      await firstBatch;
      active--;
      return Response.json({
        date: new URL(String(input)).searchParams.get("date"),
        dailyRevenue: {},
      });
    },
  });
  const before = read();
  clock += 1000;
  const after = read();
  gate.emit("release");
  assert.equal((await before).through, "2026-11-30");
  assert.equal((await after).through, "2026-12-01");
  assert.equal(peak, 2);
});
