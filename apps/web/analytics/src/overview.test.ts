import assert from "node:assert/strict";
import { test } from "node:test";
import { createOverviewReader, publicOverview } from "./overview.ts";

const token = "test-fixture-analytics-overview-token";
const sui = "0x2::sui::SUI";
const volume = [{ quote_coin_type: sui, amount_atomic: "9007199254740993" }];

function snapshot(through: string, complete = true) {
  return {
    through,
    trade_volume: {
      scope: "canonical_mainnet_bonding_curves",
      first_published_date: "2026-11-07",
      published_days: 24,
      total: volume,
      recent_days: complete ? [{ date: through, volume }] : [],
    },
    revenue: [
      { days: 1, published_days: complete ? 1 : 0, assets: {} },
      { days: 7, published_days: 7, assets: { [`sui:${sui}`]: "82" } },
      { days: 30, published_days: 24, assets: { [`sui:${sui}`]: null } },
    ],
  };
}

test("shares a single private overview read and caches through the UTC day", async () => {
  let at = Date.parse("2026-12-01T04:30:00Z");
  let reads = 0;
  let through = "2026-11-30";
  const read = createOverviewReader(token, {
    now: () => at,
    fetcher: async (target, options) => {
      reads++;
      assert.equal(
        String(target),
        "https://blast-backend-api-oqy1.onrender.com/api/internal/analytics/overview",
      );
      assert.equal(
        new Headers(options?.headers).get("authorization"),
        `Bearer ${token}`,
      );
      assert.equal(options?.redirect, "error");
      return Response.json({
        ...snapshot(through),
        recorded_accounts: { daily: 8, weekly: 12, monthly: 28, unique: 40 },
        trading_accounts: { daily: 2, weekly: 4, monthly: 8, repeat_30d: 3 },
      });
    },
  });
  const result = await Promise.all([read(), read(), read()]);
  assert.deepEqual(result, Array(3).fill(result[0]));
  assert.equal(result[0]?.through, through);
  at = Date.parse("2026-12-01T23:59:59Z");
  assert.equal((await read()).through, through);
  assert.equal(reads, 1);
  at += 1000;
  through = "2026-12-01";
  assert.equal((await read()).through, through);
  assert.equal(reads, 2);
});

test("incomplete days are retried on demand after ten minutes", async () => {
  let at = Date.parse("2026-12-01T01:00:00Z");
  let reads = 0;
  const through = "2026-11-30";
  const read = createOverviewReader(token, {
    now: () => at,
    fetcher: async () => Response.json(snapshot(through, ++reads > 1)),
  });
  assert.equal((await read()).revenue[0]?.published_days, 0);
  at += 599_999;
  assert.equal((await read()).revenue[0]?.published_days, 0);
  assert.equal(reads, 1);
  at += 1;
  assert.equal((await read()).revenue[0]?.published_days, 1);
  assert.equal(reads, 2);
});

test("preserves private counts and revenue ranges, and retries missing account data hourly", async () => {
  let at = Date.parse("2026-12-01T04:30:00Z");
  let reads = 0;
  const through = "2026-11-30";
  const counts = { daily: 8, weekly: 12, monthly: 28, unique: 40 };
  const report = snapshot(through);
  const range = { [`sui:${sui}`]: { lower: "42", upper: "55" } };
  const revenue = report.revenue.map((period) =>
    period.days === 30 ? { ...period, asset_ranges: range } : period,
  );
  const read = createOverviewReader(token, {
    now: () => at,
    fetcher: async () =>
      Response.json({
        ...report,
        revenue,
        recorded_accounts: ++reads === 1 ? undefined : counts,
      }),
  });
  assert.deepEqual((await read()).revenue[2]?.asset_ranges, range);
  at += 3_599_999;
  assert.equal((await read()).recorded_accounts, undefined);
  at += 1;
  assert.deepEqual((await read()).recorded_accounts, counts);
  assert.equal(reads, 2);
});

test("refuses an outdated or oversized summary and can retry", async () => {
  const responses = [
    Response.json(snapshot("2026-11-29")),
    new Response(" ".repeat(1_000_001)),
    Response.json(snapshot("2026-11-30")),
  ];
  const read = createOverviewReader(token, {
    now: () => Date.parse("2026-12-01T01:00:00Z"),
    fetcher: async () => responses.shift()!,
  });
  await assert.rejects(read, /date mismatch/);
  await assert.rejects(read, /too large/);
  assert.equal((await read()).through, "2026-11-30");
});

test("the public response contains only quote assets and aggregate account counts", async () => {
  const source = snapshot("2026-11-30");
  const other = "0x4::meme::MEME";
  const hidden = { quote_coin_type: other, amount_atomic: "200" };
  const trading = { daily: 2, weekly: 4, monthly: 8, repeat_30d: 3 };
  const read = createOverviewReader(token, {
    now: () => Date.parse("2026-12-01T04:30:00Z"),
    fetcher: async () =>
      Response.json({
        ...source,
        accountActivity: { account_id: "unexpected" },
        trade_volume: { ...source.trade_volume, total: [...volume, hidden] },
        revenue: source.revenue.map((period) => ({
          ...period,
          assets: { ...period.assets, [`sui:${other}`]: "200" },
        })),
        latest_daily_revenue: {
          date: "2026-11-29",
          assets: { [`sui:${sui}`]: "4500000000", [`sui:${other}`]: "200" },
        },
        trading_accounts: { ...trading, addresses: ["unexpected"] },
      }),
  });
  const published = publicOverview(await read());
  assert.deepEqual(published.trade_volume.total, volume);
  assert.deepEqual(published.trading_accounts, trading);
  assert.deepEqual(published.latest_daily_revenue?.assets, {
    [`sui:${sui}`]: "4500000000",
  });
  assert.ok(
    published.revenue.every(({ assets }) => !(`sui:${other}` in assets)),
  );
  assert.doesNotMatch(JSON.stringify(published), /unexpected/);
});
