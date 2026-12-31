import assert from "node:assert/strict";
import test from "node:test";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { newerStats, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { coinPageQuery } from "#web/components/social/coin-home/home-client.ts";
import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import { frameMove, leadingMove, periodMove } from "./day-move.ts";
import { homeDay, homeHour, homeRead } from "./home-move.ts";
import type { ShownPrice } from "./shown-price.ts";
import { coinOpensQuery, tilesOpening, type OpensRead } from "./use-coin-returns.ts";

const NOW = 1_790_000_000_000;
const HOUR = 3_600_000;
const COIN = "0x9::a::A";
const PERIODS = ["1h", "24h"] as const;
type Period = (typeof PERIODS)[number];
type Source = "tiles" | "home" | "stream";
/** What an answer says of a period: the price it opened at, that the coin has none, or nothing, since it came without it. */
type Says = "open" | "none" | "missing";
type Kind = Readonly<Record<Period, Says>>;
type Answer = Readonly<{ source: Source; checkpoint: number; says: Kind }>;

const kind = (hour: Says, day: Says): Kind => ({ "1h": hour, "24h": day });
/** Every form in which each source's answers come. */
const KINDS: Readonly<Record<Source, readonly Kind[]>> = {
  tiles: [kind("open", "open"), kind("missing", "open"), kind("none", "none"), kind("missing", "missing")],
  home: [kind("open", "open"), kind("open", "missing"), kind("none", "none"), kind("missing", "missing")],
  stream: [kind("open", "open"), kind("open", "missing"), kind("missing", "open"), kind("missing", "missing")],
};
const SOURCES = Object.keys(KINDS) as Source[];
/** Each answer's period opened at another price. */
const OPEN: Readonly<Record<number, string>> = { 100: "1.10", 110: "1", 120: "0.90" };
const ORDERS = [[100, 110, 120], [100, 120, 110], [110, 100, 120], [110, 120, 100], [120, 100, 110], [120, 110, 100]] as const;

/** All serve still. An answer is ten seconds younger than the one before it on the chain. */
const madeAt = (checkpoint: number) => NOW - (120 - checkpoint) * 1_000;
const asOf = (checkpoint: number) => ({ checkpoint, timestamp_ms: madeAt(checkpoint), lag_ms: 0 });
const openOf = ({ checkpoint, says }: Answer, period: Period) => says[period] === "open" ? OPEN[checkpoint]! : null;
const share = <Data>(query: { structuralSharing?: unknown }, old: Data | undefined, next: Data) => (query.structuralSharing as (old: unknown, next: unknown) => Data)(old, next);

function tilesAnswer(answer: Answer): OpensRead {
  const { checkpoint, says } = answer;
  const [hour, day] = [openOf(answer, "1h"), openOf(answer, "24h")];
  return { clockMs: madeAt(checkpoint), asOf: asOf(checkpoint), price: {
    presale_id: null, coin_type: COIN, tier: "5m", from_ms: 0, points: [], price_usd: "1.02", price_as_of_ms: NOW, price_24h_usd: day, change_24h_bps: null, day_open_usd: null, day_open_ms: null,
    ...(says["1h"] !== "missing" && { opens: { "1h": hour, "6h": hour, "24h": day, "7d": day, "30d": day } }),
  } };
}

/** A listed coin whose market could not be read has no price in Home's answer. */
function homeAnswer(answer: Answer) {
  const unread = Object.values(answer.says).includes("missing");
  return { missing: [], clock_ms: NOW, window: "24h", as_of: asOf(answer.checkpoint), pool_volumes: {}, coins: [{
    ...fixtureMarket(), presale_id: null, coin_type: COIN, lifecycle: "migrated", launched_ms: null, price_usd: unread ? null : "1.02", price_as_of_ms: unread ? null : NOW, change_24h_bps: null,
    mobile_market: { market_cap_usd: null, change_1h_bps: null },
    live_inputs: { ...(!unread && { price_checkpoint: answer.checkpoint + 5 }), total_supply: null, circulating_supply: null, open_1h_usd: openOf(answer, "1h"), open_24h_usd: openOf(answer, "24h"), baselines_until_ms: NOW + 60_000 },
  }] };
}

function streamAnswer(answer: Answer): LiveCoinStats {
  const move = (period: Period) => changeBps("1.02", openOf(answer, period));
  return { checkpoint: answer.checkpoint, asOfMs: madeAt(answer.checkpoint), poolKey: "p", price: "1.02", quoteUsd: "1", holderRead: null, tradedSinceMs: 0, changeBps: move("24h"),
    windows: { "5m": { changeBps: null }, "1h": { changeBps: move("1h") }, "6h": { changeBps: null } } } as unknown as LiveCoinStats;
}

/** The page after these answers came, in this order. */
function pageAfter(answers: readonly Answer[], shown: ShownPrice) {
  let tiles: OpensRead | undefined, home: ReturnType<typeof homeAnswer> | undefined, stream: LiveCoinStats | null = null;
  for (const answer of answers) {
    if (answer.source === "tiles") tiles = share(coinOpensQuery(COIN), tiles, tilesAnswer(answer));
    else if (answer.source === "home") home = share(coinPageQuery({ coinType: COIN }), home, homeAnswer(answer));
    else stream = newerStats(stream, streamAnswer(answer));
  }
  const row = home ? homeRead(home, home.coins[0]! as never, NOW) : null;
  return (period: Period) => leadingMove(tiles && periodMove(tilesOpening(tiles, period, () => true), shown),
    period === "1h" ? homeHour(row, shown, NOW) : row ? homeDay(row, shown, NOW).move : undefined, frameMove(stream, period, shown, NOW))?.bps ?? null;
}

/** Every run of three answers: which source, what each says, and the order in which they come. */
function* runs(): Generator<readonly [Answer, Answer, Answer]> {
  const answers = SOURCES.flatMap((source) => KINDS[source].map((says) => ({ source, says })));
  for (const order of ORDERS) for (const a of answers) for (const b of answers) for (const c of answers) {
    yield [{ ...a, checkpoint: order[0] }, { ...b, checkpoint: order[1] }, { ...c, checkpoint: order[2] }];
  }
}

const shownAt = (asOfMs: number, behindFence = false) => ({ usd: "1.03", rate: "1", asOfMs, close: { poolKey: "p", price: "1.03", behindFence, provenance: { checkpoint: 130 } } }) as unknown as ShownPrice;
const told = (run: readonly Answer[]) => run.map(({ source, checkpoint, says }) => `${source} ${checkpoint}: hour ${says["1h"]}, day ${says["24h"]}`).join("; then ");

// Reviewed at 922fb0755: a period took the checkpoint of the coin's price, and an opening price was lost with the second answer without it.
// This fails if, after any three answers, a period is not measured from the newest opening price that came for it, or a dash where that answer says there is none.
test("after any three answers each period has the newest opening price that came for it", () => {
  let count = 0;
  for (const run of runs()) {
    const page = pageAfter(run, shownAt(NOW));
    for (const period of PERIODS) {
      const newest = run.filter(({ says }) => says[period] !== "missing").reduce<Answer | null>((lead, next) => !lead || next.checkpoint > lead.checkpoint ? next : lead, null);
      const [figure, expected] = [page(period), newest && changeBps("1.03", openOf(newest, period))];
      count += 1;
      // A frame's own move is rounded before it is taken to the price on screen.
      if (figure === null || expected === null ? figure !== expected : Math.abs(figure - expected) > 1) assert.fail(`${period} is ${figure}, not ${expected}, after ${told(run)}`);
    }
  }
  assert.equal(count, 6 * 12 ** 3 * 2);
});

// Reviewed at 36d3f80c4: an older answer that came late measured a price from before the newest answer's period.
// This fails if an answer without an opening price, or one that others came after, no longer says when its period began.
test("after any three answers, a price that waits for proof has no move from before the newest period", () => {
  for (const run of runs()) {
    for (const [period, length] of [["1h", HOUR], ["24h", 24 * HOUR]] as const) {
      const figure = pageAfter(run, shownAt(madeAt(110) - length - 1, true))(period);
      if (figure !== null) assert.fail(`${period} is ${figure} after ${told(run)}`);
    }
  }
});
