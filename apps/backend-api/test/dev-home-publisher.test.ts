import assert from "node:assert/strict";
import test from "node:test";
import type { BoundedRead, HomeReadContext } from "@blast/server/modules/social/home/coins.ts";
import { createHolderHealthHold } from "@blast/server/modules/social/home/trader-stats.ts";
import {
  APP_HOME_LAUNCHES_WINDOW,
  appHomeReadPaths,
} from "@blast/core/modules/social/contracts/app-home.ts";
import {
  socialHomePath,
  withHomeDiscoverDetails,
} from "@blast/core/modules/social/contracts/home.ts";
import { HOME_TRENDING_SEED_QUERY } from "@blast/core/modules/social/contracts/home-trending-seed.ts";
import {
  onePassAtATime,
  PublisherBusyError,
  servesDevHomeSnapshot,
  trendingSeedRead,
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

test("the Trending seed reads trader stats through the holder health hold it is given", () => {
  const hold = createHolderHealthHold();
  const boundedRead: BoundedRead = () => Promise.reject(new Error("not read here"));
  const read = trendingSeedRead(
    { nowMs: 0, hiddenKinds: [] } as unknown as HomeReadContext,
    boundedRead,
    hold,
  );
  assert.equal(
    read.holderHealth,
    hold,
    "a seed whose health read misses its budget serves the held Top 10 and Dev",
  );
  assert.equal(read.boundedRead, boundedRead);
  assert.equal(read.includeTraderStats, true);
  assert.equal(read.includePresales, true);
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
});
