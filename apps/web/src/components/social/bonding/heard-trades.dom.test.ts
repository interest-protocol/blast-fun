import assert from "node:assert/strict";
import test from "node:test";

import type { MarketCoinSwap } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { CoinTradeListener, MarketStreamRequest, MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";
import { installLiveSocket } from "../../../../test/fixtures/lib/live-socket.testing.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
const { followTrades } = await import("./heard-trades.ts");

const COIN = `0x${"a".repeat(64)}::moon::MOON`;
const POOLS = ["cetus:0x1", "bluefin:0x2", "cetus:0x3"];
const OTHER = "cetus:0x9";

function dice(seed: number) {
  let state = seed;
  return () => (state = (state * 1_664_525 + 1_013_904_223) >>> 0) / 2 ** 32;
}

/** What a follower was given, held against all that was traded. */
function follower(pools: readonly string[] | null) {
  const given = new Map<string, number>();
  const told: (number | null)[] = [];
  const stop = followTrades(COIN, pools, {
    from: (checkpoint) => { told.push(checkpoint); },
    trade: (cursor, { checkpoint }) => { given.set(cursor, checkpoint); },
  });
  return { stop, told, from: () => told.at(-1) ?? null, after: (checkpoint: number) => [...given].filter(([, at]) => at > checkpoint).map(([cursor]) => cursor).sort() };
}

const checkpointOf = (cursor: string) => Number(cursor.split(":")[0]);

/** A coin that trades on, the tape that tells it, and a connection that may be away meanwhile. */
function tape(roll: () => number, listener: () => MarketStreamRequest["listener"]) {
  const made: MarketCoinSwap[] = [];
  let checkpoint = 100;
  let coverage = { fromCheckpoint: 90, throughCheckpoint: 0 };
  let held: readonly MarketCoinSwap[] = [];
  const swap = () => {
    if (roll() < 0.7) checkpoint += 1 + Math.floor(roll() * 3);
    const [venue, pool_id] = (roll() < 0.8 ? POOLS[Math.floor(roll() * 3)]! : OTHER).split(":");
    const one = { cursor: `${checkpoint}:${made.length}:0:0`, venue, pool_id, side: roll() < 0.5 ? "buy" : "sell", usd_value: "1", timestamp_ms: checkpoint, sender: null } as unknown as MarketCoinSwap;
    made.push(one);
    return one;
  };
  return {
    unheard: (most: number) => { for (let left = roll() * most; left > 0; left--) swap(); },
    land: () => {
      const one = swap();
      held = [one, ...held].slice(0, 20);
      listener().coinTape!(held, one, coverage);
    },
    away: () => listener().state("reconnecting"),
    /** The relay sends the last twenty of what it covers, which may start anew. */
    back: () => {
      coverage = { fromCheckpoint: roll() < 0.2 ? checkpoint : coverage.fromCheckpoint, throughCheckpoint: checkpoint };
      held = made.filter(({ cursor }) => checkpointOf(cursor) >= coverage.fromCheckpoint).slice(-20).reverse();
      listener().coinTape!(held, null, coverage);
      listener().state("live");
    },
    counted: (after: number) => made.filter(({ venue, pool_id, cursor }) => POOLS.includes(`${venue}:${pool_id}`) && checkpointOf(cursor) > after).map(({ cursor }) => cursor).sort(),
  };
}

test("a listed coin's trades come whole from its one tape, over any number of pools and any gap", (t) => {
  const socket = installLiveSocket();
  t.after(() => socket.restore());
  let listener!: MarketStreamRequest["listener"];
  t.mock.method(MarketStreamHub.prototype, "subscribe", (request: MarketStreamRequest) => {
    assert.deepEqual([request.pools, request.swapCoin], [[], COIN], "no pool of its own");
    ({ listener } = request);
    return { stop: () => {} };
  });
  const kept = { over: 0, raised: 0 };
  for (let round = 0; round < 60; round++) {
    const roll = dice(round);
    const follow = follower(POOLS);
    const coin = tape(roll, () => listener);
    coin.unheard(40);
    assert.equal(follow.from(), null, "nothing is known before the first tape");
    coin.back();
    for (let step = 0; step < 30; step++) {
      if (roll() < 0.8) coin.land();
      else {
        const before = follow.from()!;
        coin.away();
        assert.equal(follow.from(), null, "while it is away nothing says that none was missed");
        coin.unheard(40);
        coin.back();
        kept[follow.from()! > before ? "raised" : "over"]++;
      }
      const from = follow.from()!;
      assert.deepEqual(follow.after(from), coin.counted(from), `round ${round}, step ${step}`);
    }
    follow.stop();
  }
  assert.ok(kept.over > 50 && kept.raised > 50, JSON.stringify(kept));
});

test("a launch's trades come from the pools the page streams, and an opening round's fill is none", (t) => {
  const socket = installLiveSocket();
  t.after(() => socket.restore());
  let listener!: CoinTradeListener;
  t.mock.method(MarketStreamHub.prototype, "observe", (_: string, given: CoinTradeListener) => { listener = given; return () => {}; });
  t.mock.method(MarketStreamHub.prototype, "subscribe", () => assert.fail("no stream of its own"));
  const follow = follower(null);
  const tell = (checkpoint: number, kind = "trade") => listener.trade({ checkpoint, trade: { cursor: `${checkpoint}:0:0:0`, kind, side: "buy", timestampMs: 1, volumeUsd: null } } as unknown as MarketTrade);
  listener.live(false, new Map(), false, null);
  listener.live(true, new Map(), false, 12);
  tell(13);
  tell(14, "opening_round_fill");
  assert.deepEqual([follow.told, follow.after(12)], [[null, 12], ["13:0:0:0"]]);
  // A listener that is not told from where on hears nothing whole.
  listener.live(true);
  assert.equal(follow.from(), null);
});
