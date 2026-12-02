import assert from "node:assert/strict";
import test from "node:test";
import { DefillamaError } from "@blast/core/modules/defillama/contracts.ts";
import {
  createDailyAnalyticsReader,
  summarizeDailyAnalytics,
} from "./daily-analytics.ts";
import { handleDailyStatsRequest } from "./daily-stats.ts";

const path = "https://blast.test/api/v1/market/launchpad/daily-stats";
const now = Date.parse("2026-11-24T00:00:00Z");

test("daily stats serve one completed UTC date and preserve exact volume", async () => {
  const response = await handleDailyStatsRequest(
    new Request(`${path}?date=2026-11-23`),
    async () => ({
      launches: 2,
      graduations: 1,
      volume: [
        { quote_coin_type: "0x2::sui::SUI", amount_atomic: "9007199254740993" },
      ],
    }),
    now,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    date: "2026-11-23",
    launches: 2,
    graduations: 1,
    volume: [
      { quote_coin_type: "0x2::sui::SUI", amount_atomic: "9007199254740993" },
    ],
  });

  const read = async () =>
    assert.fail("Invalid dates must not reach the reporting database.");
  for (const [query, status, code] of [
    ["", 400, "invalid_parameters"],
    ["?day=2026-11-23", 400, "invalid_parameters"],
    ["?date=2026-11-23&date=2026-11-22", 400, "invalid_parameters"],
    ["?date=2026-11-23&overview=latest", 400, "invalid_parameters"],
    ["?overview=daily", 400, "invalid_parameters"],
    ["?date=2026-11-31", 400, "invalid_date"],
    ["?date=2026-11-24", 409, "day_not_complete"],
  ] as const) {
    const rejected = await handleDailyStatsRequest(
      new Request(path + query),
      read,
      now,
    );
    assert.equal(rejected.status, status);
    assert.equal((await rejected.json()).error.code, code);
  }
});

test("daily stats distinguish an unpublished day from a reporting outage", async () => {
  const response = await handleDailyStatsRequest(
    new Request(`${path}?date=2026-11-23`),
    async () => {
      throw new DefillamaError("not_published", 404);
    },
    now,
  );
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error.code, "daily_stats_not_published");

  for (const error of [
    Object.assign(new Error("Reporting database unavailable"), {
      code: "not_published",
    }),
    new DefillamaError("reporting_profile_unavailable", 503),
  ]) {
    const unavailable = await handleDailyStatsRequest(
      new Request(`${path}?date=2026-11-23`),
      async () => {
        throw error;
      },
      now,
    );
    assert.equal(unavailable.status, 503);
    assert.equal(
      (await unavailable.json()).error.code,
      "daily_stats_unavailable",
    );
    assert.equal(unavailable.headers.get("retry-after"), "5");
  }
});

test("daily overview uses published UTC snapshots and counts each curve quote once", async () => {
  const sui = "0x2::sui::SUI";
  const asset = `sui:${sui}`;
  const revenue = (amount: string | null) => ({
    curve_swaps: { [asset]: amount },
  });
  let reads = 0;
  const load = createDailyAnalyticsReader(
    async (through) => {
      assert.equal(through, "2026-11-23");
      reads++;
      return [
        {
          date: through,
          revenue: revenue("9007199254740993"),
          volume: [{ quote_coin_type: sui, amount_atomic: "9007199254740993" }],
        },
        { date: "2026-11-20", revenue: revenue(null), volume: [] },
        {
          date: "2026-11-15",
          revenue: null,
          volume: [{ quote_coin_type: sui, amount_atomic: "11" }],
        },
        {
          date: "2026-10-01",
          revenue: null,
          volume: [{ quote_coin_type: sui, amount_atomic: "3" }],
        },
      ];
    },
    () => now,
  );
  const request = new Request(`${path}?overview=latest`);
  const unused = async () => assert.fail("This is an overview request.");
  const [first, second] = await Promise.all([
    handleDailyStatsRequest(request, unused, now, load),
    handleDailyStatsRequest(request, unused, now, load),
  ]);
  assert.equal(first.status, 200);
  const report = await first.json();
  assert.deepEqual(await second.json(), report);
  assert.equal(reads, 1);
  assert.equal(report.through, "2026-11-23");
  assert.equal(report.trade_volume.first_published_date, "2026-10-01");
  assert.equal(report.trade_volume.published_days, 4);
  assert.equal(report.trade_volume.recent_days.length, 3);
  assert.deepEqual(report.trade_volume.total, [
    { quote_coin_type: sui, amount_atomic: "9007199254741007" },
  ]);
  assert.deepEqual(report.revenue, [
    { days: 1, published_days: 1, assets: { [asset]: "9007199254740993" } },
    { days: 7, published_days: 2, assets: { [asset]: null } },
    { days: 30, published_days: 2, assets: { [asset]: null } },
  ]);
});

test("the overview retries incomplete publications and changes windows at UTC midnight", async () => {
  let clock = now;
  const requests: string[] = [];
  const load = createDailyAnalyticsReader(
    async (through) => {
      requests.push(through);
      const date = requests.length === 1 ? "2026-11-22" : through;
      return [{ date, revenue: {}, volume: [] }];
    },
    () => clock,
  );
  assert.equal((await load()).revenue[0]?.published_days, 0);
  clock += 9 * 60_000;
  await load();
  assert.equal(requests.length, 1);
  clock += 60_000;
  assert.equal((await load()).revenue[0]?.published_days, 1);
  clock = now + 86_400_000;
  assert.equal((await load()).through, "2026-11-24");
  assert.deepEqual(requests, ["2026-11-23", "2026-11-23", "2026-11-24"]);
});

test("private revenue bounds retain confirmed fees and cap only the matching unresolved item", () => {
  const sui = "0x2::sui::SUI";
  const asset = `sui:${sui}`;
  const report = summarizeDailyAnalytics("2026-11-23", [
    {
      date: "2026-11-23",
      volume: [],
      revenue: { curve_swaps: { [asset]: "10" } },
    },
    {
      date: "2026-11-22",
      volume: [],
      revenue: { curve_swaps: { [asset]: null }, cetus: { [asset]: "7" } },
      unresolved_protocol: [
        { source: "curve_swaps", coin_type: sui, amount: "70" },
      ],
    },
    {
      date: "2026-11-08",
      volume: [],
      revenue: { curve_swaps: { [asset]: null } },
      unresolved_protocol: [
        { source: "migration", coin_type: sui, amount: "80" },
      ],
    },
  ]);
  assert.deepEqual(report.revenue, [
    { days: 1, published_days: 1, assets: { [asset]: "10" } },
    {
      days: 7,
      published_days: 2,
      assets: { [asset]: null },
      asset_ranges: { [asset]: { lower: "17", upper: "87" } },
    },
    { days: 30, published_days: 3, assets: { [asset]: null } },
  ]);
});

test("the overview holds unpublished and failed reads until their retry times", async () => {
  let clock = now;
  let reads = 0;
  const load = createDailyAnalyticsReader(
    async (date) => {
      reads++;
      if (reads === 1) return [];
      if (reads === 2) throw new Error("Reporting database unavailable");
      return [{ date, revenue: {}, volume: [] }];
    },
    () => clock,
  );
  await assert.rejects(load(), { code: "not_published" });
  clock += 599_999;
  await assert.rejects(load(), { code: "not_published" });
  assert.equal(reads, 1);
  clock++;
  await assert.rejects(load(), /Reporting database unavailable/);
  clock += 4_999;
  await assert.rejects(load(), /Reporting database unavailable/);
  assert.equal(reads, 2);
  clock++;
  assert.equal((await load()).through, "2026-11-23");
  assert.equal(reads, 3);
});

test("the dashboard can show the latest reported daily revenue until yesterday publishes", () => {
  const asset = "sui:0x2::sui::SUI";
  const days = [
    { date: "2026-11-23", volume: null, revenue: null },
    {
      date: "2026-11-22",
      volume: [],
      revenue: { curve_swaps: { [asset]: "4500000000" } },
    },
    {
      date: "2026-11-21",
      volume: [],
      revenue: { curve_swaps: { [asset]: "2000000000" } },
    },
  ];
  assert.equal(
    summarizeDailyAnalytics("2026-11-23", days).latest_daily_revenue,
    undefined,
  );
  const report = summarizeDailyAnalytics("2026-11-23", days, true);
  assert.deepEqual(report.latest_daily_revenue, {
    date: "2026-11-22",
    assets: { [asset]: "4500000000" },
  });
  assert.equal(report.revenue[0]?.published_days, 0);
  assert.equal(report.revenue[1]?.assets[asset], "6500000000");
  assert.equal(
    summarizeDailyAnalytics("2026-11-22", days.slice(1), true)
      .latest_daily_revenue,
    undefined,
  );
});
