import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeLaneCoin, HomeLaneView } from "@blast/core/modules/social/contracts/home-lanes.ts";
import { arrivalColumn, statKey, type Arrival } from "./app-home-live.ts";

const milestones = [2500, 5000, 7500, 9000, 10000] as const;
const FRESH_MS = 15_000;

function recent(since: number | null, now: number) {
  return (at: number | undefined | null) => at != null && since !== null && at >= Math.max(since, now - FRESH_MS) && at <= now;
}

/** Only deltas received during one uninterrupted, visible subscription can create cues.
 * Baselines also advance the high water marks, including while hidden. */
export function laneMotion() {
  const high = new Map<string, number>();
  let newest = -1;
  function remember(key: string, value: number) {
    high.delete(key);
    high.set(key, value);
    if (high.size > 512) high.delete(high.keys().next().value!);
  }
  return (lane: AppHomeColumn, before: HomeLaneView | undefined, after: HomeLaneView, since: number | null, now: number) => {
    const events: Arrival[] = [];
    const live = before && since !== null;
    const fresh = recent(since, now);
    const baseline = newest;
    const old = new Map(Array.from(before?.coins.values() ?? [], coin => [statKey(coin.coin), coin]));
    for (const coin of after.coins.values()) {
      const key = statKey(coin.coin);
      const was = old.get(key);
      if (lane === "new") newest = Math.max(newest, coin.born ?? -1);
      const previous = Math.max(high.get(key) ?? -1, was?.s.p ?? -1);
      remember(key, Math.max(previous, coin.s.p ?? -1));
      if (!live) continue;
      const column = arrivalColumn(lane, was, coin, baseline, now);
      const change = cueFor(column, was, coin, previous, fresh);
      if (change) events.push({ key, column: column ?? lane, ...change });
    }
    return events;
  };
}

function cueFor(column: AppHomeColumn | null, was: HomeLaneCoin | undefined, coin: HomeLaneCoin, previous: number, fresh: ReturnType<typeof recent>) {
  const { s, born } = coin;
  if (column === "new" && fresh(born)) return { cue: "spawn" as const };
  if (column === "graduated" && fresh(coin.g ?? s.t)) return { cue: "graduation" as const };
  if (!was) return;
  return progressCue(was, coin, previous, fresh);
}

function progressCue(was: HomeLaneCoin, coin: HomeLaneCoin, previous: number, fresh: ReturnType<typeof recent>) {
  const { s, born } = coin;
  if (s.k < was.s.k || s.l === "migrated" || s.p === null || was.s.p === null || coin.pool !== was.pool) return;
  if (s.k > was.s.k && fresh(s.t)) {
    const threshold = milestones.findLast(point => previous < point && s.p! >= point);
    if (threshold) return { cue: "milestone" as const, threshold };
  }
  // Small buys can round down to zero basis points. Require dated counts across the
  // curve's entire life instead of inferring a buy from movement or absent data.
  // Count-only frames have their own clock and can retain the old curve checkpoint.
  if (born != null && born <= was.s.t && s.nt != null && fresh(s.nt) && s.nt - born < 86_400_000 &&
    was.s.l === "live" && was.s.p === 0 &&
    was.s.n?.["24h"]?.[0] === 0 && (s.n?.["24h"]?.[0] ?? 0) > 0 &&
    was.s.nt != null && was.s.nt >= born && s.nt > was.s.nt) return { cue: "activation" as const };
}
