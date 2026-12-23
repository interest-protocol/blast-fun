import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import type { Pool } from "pg";
import {
  HOLDER_HEALTH_STATEMENT_TIMEOUT_MS,
  knownTraderStatsOf,
  readHolderHealth,
  type HolderHealthRow,
} from "@blast/server/modules/social/home/trader-stats.ts";
import {
  APP_HOME_LAUNCHES_WINDOW,
  appHomeReadPaths,
} from "@blast/core/modules/social/contracts/app-home.ts";
import {
  socialHomePath,
  withHomeDiscoverDetails,
} from "@blast/core/modules/social/contracts/home.ts";
import { HOME_TRENDING_SEED_QUERY, trendingSeedVariant } from "@blast/core/modules/social/contracts/home-trending-seed.ts";
import {
  onePassAtATime,
  PublisherBusyError,
  servesDevHomeSnapshot,
  openDevHomePublisherSource,
  openDevTrendingSeedReader,
} from "../src/app/api/dev-home-publisher.ts";

test("a pass that finds the publisher connection busy waits briefly, then is skipped and counted", async (t) => {
  const info = console.info;
  const enabled = process.env.MISSION_CONTROL_METRICS;
  const skips: Record<string, unknown>[] = [];
  console.info = (value: unknown) => {
    try {
      const metric = JSON.parse(String(value)) as Record<string, unknown>;
      if (metric.metric === "social.home.publisher_skip") {
        skips.push({ pass: metric.pass, busy: metric.busy });
      }
    } catch {
      // Not a metric line.
    }
  };
  process.env.MISSION_CONTROL_METRICS = "on";
  t.after(() => {
    console.info = info;
    if (enabled === undefined) {
      delete process.env.MISSION_CONTROL_METRICS;
    } else {
      process.env.MISSION_CONTROL_METRICS = enabled;
    }
  });

  const onePass = onePassAtATime(20);
  let finishRank!: (value: string) => void;
  const rank = onePass("rank", () => new Promise<string>((resolve) => (finishRank = resolve)));
  let lanesRan = false;
  await assert.rejects(
    onePass("lanes", async () => {
      lanesRan = true;
      return "lanes";
    }),
    PublisherBusyError,
  );
  assert.equal(lanesRan, false, "a skipped pass never touches the connection");
  assert.deepEqual(skips, [{ pass: "lanes", busy: "rank" }]);

  finishRank("rank");
  assert.equal(await rank, "rank");

  // A pass ahead that ends within the wait hands over the connection at once instead of costing a tick.
  const patient = onePassAtATime(10_000);
  let finishSeed!: (value: string) => void;
  const seed = patient("rank", () => new Promise<string>((resolve) => (finishSeed = resolve)));
  const startedAt = performance.now();
  const lanes = patient("lanes", async () => "lanes");
  setTimeout(() => finishSeed("seed"), 10);
  assert.equal(await seed, "seed");
  assert.equal(await lanes, "lanes");
  assert.ok(
    performance.now() - startedAt < 1_000,
    "the waiting pass runs as soon as the one ahead ends",
  );

  // The gate frees itself after a failure too.
  await assert.rejects(
    onePass("rank", () => Promise.reject(new Error("57014"))),
    /57014/,
  );
  assert.equal(await onePass("lanes", async () => "lanes"), "lanes");
  assert.equal(skips.length, 1);
});

test("an aborted pass keeps the connection shut until its server statement must have ended", async () => {
  const settleMs = 80;
  const onePass = onePassAtATime(10, settleMs);
  const aborted = AbortSignal.abort(new Error("pass budget"));
  await assert.rejects(
    onePass("lanes", () => Promise.reject(aborted.reason), aborted),
    /pass budget/,
  );
  const shutAt = performance.now();
  let rankRan = false;
  await assert.rejects(
    onePass("rank", async () => {
      rankRan = true;
    }),
    PublisherBusyError,
    "a pass right after an abort would open a second server connection",
  );
  assert.equal(rankRan, false);
  await new Promise((resolve) => setTimeout(resolve, settleMs - (performance.now() - shutAt) + 20));
  assert.equal(
    await onePass("rank", async () => "rank"),
    "rank",
    "the gate opens once the statement timeout has passed",
  );
});

test("a pass that succeeds but owes a wait (an aborted step inside it) returns at once and keeps the gate shut", async () => {
  const onePass = onePassAtATime(10, 0);
  let settle!: () => void;
  const owed = new Promise<void>((resolve) => (settle = resolve));
  assert.equal(
    await onePass(
      "rank",
      async () => "rank",
      undefined,
      () => owed,
    ),
    "rank",
    "the rank already read is not held back",
  );
  await assert.rejects(
    onePass("lanes", async () => "lanes"),
    PublisherBusyError,
    "the step's statement may still run",
  );
  settle();
  await owed;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    await onePass("lanes", async () => "lanes"),
    "lanes",
    "the gate opens once the step has settled",
  );
  // A hold that fails still opens the gate, and no pass fails for it.
  await onePass(
    "rank",
    async () => "rank",
    undefined,
    () => Promise.reject(new Error("hold failed")),
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await onePass("lanes", async () => "lanes"), "lanes");
});

test("Dev's browser Launches reads take the published board, as the first frame and the lanes do", () => {
  const board = new URL(
    `https://dev.blast.fun${appHomeReadPaths(APP_HOME_LAUNCHES_WINDOW).preferred}`,
  );
  const trending = new URL(
    `https://dev.blast.fun${withHomeDiscoverDetails(socialHomePath(HOME_TRENDING_SEED_QUERY))}`,
  );
  const proof = (purpose: "browser" | "ssr-read", siteOrigin = "https://dev.blast.fun") => ({
    purpose,
    namespace: "dev",
    siteOrigin,
  });

  assert.equal(servesDevHomeSnapshot("launches", board, proof("ssr-read"), "dev"), true);
  assert.equal(
    servesDevHomeSnapshot("launches", board, proof("browser"), "dev"),
    true,
    "a browser refresh reads the same board, so Graduating never empties between lane frames",
  );
  // Only the exact live board, on Dev, in its own namespace.
  const filtered = new URL(board);
  filtered.searchParams.set("graduating_progress_bps", "5000");
  assert.equal(servesDevHomeSnapshot("launches", filtered, proof("browser"), "dev"), false);
  assert.equal(
    servesDevHomeSnapshot("launches", board, proof("browser", "https://blast.fun"), "dev"),
    false,
  );
  assert.equal(servesDevHomeSnapshot("launches", board, proof("browser"), "prod"), false);
  // Trending's browser reads keep Dev's own read; only its server render takes the seed.
  assert.equal(servesDevHomeSnapshot("trending", trending, proof("ssr-read"), "dev"), true);
  assert.equal(servesDevHomeSnapshot("trending", trending, proof("browser"), "dev"), false);
  assert.deepEqual(trendingSeedVariant(trending), { recentVolume: false, hideZeroTrades: false });
  trending.searchParams.set("hide_zero_trades", "1");
  for (const recentVolume of [false, true]) {
    if (recentVolume) {
      trending.searchParams.set("recent_volume", "1");
    }
    assert.deepEqual(trendingSeedVariant(trending), { recentVolume, hideZeroTrades: true });
    assert.equal(servesDevHomeSnapshot("trending", trending, proof("ssr-read"), "dev"), true);
    assert.equal(servesDevHomeSnapshot("trending", trending, proof("browser"), "dev"), false);
  }
  for (const suffix of ["&hide_zero_trades=1", "&stage=new", "&recent_volume=1", "&limit=10"]) {
    assert.equal(trendingSeedVariant(new URL(trending.href + suffix)), null);
  }
  trending.searchParams.delete("dex_swaps");
  assert.equal(trendingSeedVariant(trending), null);
});

const publisherUrl = new URL("postgresql://publisher.invalid/published");
const devUrl = new URL("postgresql://ordinary-dev.invalid/dev");

function holderFixture(row?: HolderHealthRow, beforeRead = async () => {}) {
  const calls = { reads: 0, closed: 0 };
  const client = Object.assign(new EventEmitter(), {
    release: () => {},
    async query(sql: string, values: readonly unknown[] = []) {
      if (!sql.startsWith("SELECT health.*")) {
        return { command: sql, rows: [] };
      }
      calls.reads += 1;
      await beforeRead();
      const [coinTypes] = values as [readonly string[]];
      return { rows: row && coinTypes.includes(row.coin_type) ? [row] : [] };
    },
  });
  const pool = {
    connect: async () => client,
    end: async () => {
      calls.closed += 1;
    },
  } as unknown as Pool;
  return { calls, pool };
}

test("the Trending seed uses holder rows and held supply from the publisher replica", async () => {
  const coinType = "0x1::holder_test::HOLDER_TEST";
  const coin = { coin_type: coinType, presale_id: null, pool_id: null, launch_id: null };
  const row = {
    coin_type: coinType,
    top10: "300",
    dev: null,
    dev_balance: null,
    dev_sold: false,
  };
  const release = Promise.withResolvers<void>();
  let paused = false;
  const published = holderFixture(row, async () => {
    if (paused) {
      await release.promise;
    }
  });
  const dev = holderFixture({ ...row, top10: null });
  const byReplica = new Map([
    [publisherUrl.href, published],
    [devUrl.href, dev],
  ]);
  const makePool = (url: string) => {
    const source = byReplica.get(url);
    assert.ok(source);
    return source.pool;
  };
  const ordinary = openDevTrendingSeedReader(devUrl, makePool);
  const publisher = openDevTrendingSeedReader(publisherUrl, makePool);

  try {
    const base = { nowMs: 1, hiddenKinds: [], terms: null };
    const devContext = ordinary.context(base);
    const context = publisher.context(base);
    const read = (ctx: typeof context, coins: readonly (typeof coin)[], ms: number) =>
      ctx.holderHealth.read(
        coins,
        (startBy) =>
          ctx.boundedRead(
            HOLDER_HEALTH_STATEMENT_TIMEOUT_MS,
            (db) => readHolderHealth(db, coins, 1),
            startBy,
          ),
        ms,
        1,
      );
    const devRows = await read(devContext, [coin], 500);
    assert.equal(knownTraderStatsOf(devRows?.get(coinType), "1000", null, 1)?.top10_bps, null);
    assert.equal(context.includeTraderStats, true);
    assert.equal(context.includePresales, true);
    assert.equal(
      context.includePastLine,
      true,
      "the first frame asks for what the browser's path asks for",
    );
    const publisherRows = await read(context, [coin], 500);
    const snapshot = { checkpoint: 1, startedAtMs: 1 };
    const supply = context.holderHealth.supply(coinType, "1000", snapshot);
    assert.equal(
      knownTraderStatsOf(publisherRows?.get(coinType), supply, null, 1)?.top10_bps,
      3_000,
    );

    paused = true;
    const stale = await read(context, [coin, { ...coin, coin_type: "0x2::new::NEW" }], 0);
    const heldSupply = context.holderHealth.supply(coinType, null, snapshot);
    assert.equal(knownTraderStatsOf(stale?.get(coinType), heldSupply, null, 1)?.top10_bps, 3_000);
    assert.equal(dev.calls.reads, 1);
  } finally {
    release.resolve();
    await Promise.all([ordinary.close(), publisher.close()]);
  }
});

test("the publisher allocates two one-connection pools on its replica and releases both", async () => {
  const rank = holderFixture();
  const holder = holderFixture();
  const pools = [rank.pool, holder.pool];
  const create: NonNullable<Parameters<typeof openDevHomePublisherSource>[1]> = (url, settings) => {
    assert.equal(url, publisherUrl.href);
    assert.equal(settings.max, 1);
    const pool = pools.shift();
    assert.ok(pool);
    return pool;
  };
  const source = openDevHomePublisherSource(publisherUrl, create);
  assert.ok(source);
  assert.deepEqual(pools, []);
  await source.close();
  assert.equal(rank.calls.closed, 1);
  assert.equal(holder.calls.closed, 1);
});

test("the publisher releases the rank pool if holder pool initialization fails", () => {
  const rank = holderFixture();
  const unavailable = new Error("holder pool unavailable");
  let opened = 0;
  assert.throws(
    () =>
      openDevHomePublisherSource(publisherUrl, () => {
        if (opened++ === 0) {
          return rank.pool;
        }
        throw unavailable;
      }),
    unavailable,
  );
  assert.equal(rank.calls.closed, 1);
});
