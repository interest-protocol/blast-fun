import type { Standouts } from "./desktop/coin.ts";

/**
 * How a figure earns its place on a row with room for one or two of them.
 *
 * The old line carried a fixed list, so every coin spent its two slots on the same fields and the
 * holder count fell off whichever coin had traded: LONG with 11 holders and PQ with 43 both read
 * `12h · Vol $3.4K`, and the one figure that tells them apart was the one we cut. These weights rank
 * a coin's own figures instead, so the slot carries whatever is most worth knowing about *that* coin
 * (LEAN-5, Jose 2026-12-10).
 *
 * `standout` already says a figure is top of its lane, and `fastHolderGrowth` already says holders
 * are arriving quickly. Both are computed for the colour, so ranking reuses them rather than
 * inventing a second opinion about what is interesting.
 */
const BASE: Readonly<Record<string, number>> = {
  // How much traded says whether anyone is there at all, so it leads an ordinary coin.
  volume: 3,
  holders: 2,
  sides: 1,
  // The narrow line's stand-in for the pair, so it is worth what the pair is worth.
  trades: 1,
  liq: 0,
};

/** Top of its lane beats any ordinary figure; holders arriving fast beats the rest. */
const TOP_OF_LANE = 10;
const ARRIVING_FAST = 8;

export type Ranked = Readonly<{ key: string; weight: number }>;

/** The lane flag that marks each figure, so one name is read from `Standouts` in one place. */
function topOfLane(key: string, standout: Standouts): boolean {
  if (key === "volume") return Boolean(standout.volume);
  if (key === "holders") return Boolean(standout.holders);
  if (key === "sides" || key === "trades") return Boolean(standout.buys);
  if (key === "liq") return Boolean(standout.liquidity);
  return false;
}

export function figureWeight(key: string, standout: Standouts, fastHolders: boolean): number {
  const base = BASE[key] ?? 0;
  const top = topOfLane(key, standout) ? TOP_OF_LANE : 0;
  const fast = key === "holders" && fastHolders ? ARRIVING_FAST : 0;
  return base + top + fast;
}

/**
 * Heaviest first, and ties keep the order they came in, so a coin with nothing remarkable still
 * reads in the familiar order instead of shuffling between renders.
 */
export function rankFigures<T extends { key: string }>(parts: readonly T[], standout: Standouts, fastHolders: boolean): readonly T[] {
  return parts
    .map((part, index) => ({ part, index, weight: figureWeight(part.key, standout, fastHolders) }))
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map((entry) => entry.part);
}

/**
 * The figures a narrow row shows this turn: the best one, and the rest taking turns beside it.
 *
 * The leader is never just another entry in the cycle, because the thing most worth knowing should
 * not be the thing you waited three turns to see. Where there is room for two or more figures it
 * holds the first slot outright. Where there is room for only one — the phone at 390px, once the age
 * has taken its share — it instead takes every other turn, so it is on screen half the time and the
 * others share what is left.
 *
 * When everything already fits, nothing rotates and the row holds still. That is most rows most of
 * the time, which is the point: motion marks the coins that have more than one thing worth saying
 * (HEAT-6).
 */
export type FigureSlot<T> = Readonly<{
  /** Figures that hold their place every turn. */
  pinned: readonly T[];
  /** Every figure that shares the turning slot, whichever one is showing. The row keeps them all
   *  mounted at once so the slot can be as wide as the widest of them and never resize. */
  taking: readonly T[];
  /** The one of `taking` on screen this turn, or null when nothing is turning. */
  active: T | null;
}>;

/**
 * How the slots are spent this turn. With room for everything, every figure is pinned and nothing
 * turns. Otherwise the last slot takes turns: with two slots the leader keeps the first, and with
 * one the leader comes back every other turn, so the best figure is on screen half the time.
 */
export function figureSlot<T>(ranked: readonly T[], slots: number, turn: number): FigureSlot<T> {
  if (slots <= 0) return { pinned: [], taking: [], active: null };
  if (ranked.length <= slots) return { pinned: ranked, taking: [], active: null };
  const step = Number.isFinite(turn) ? Math.max(0, Math.trunc(turn)) : 0;
  if (slots === 1) {
    if (step % 2 === 0) return { pinned: [], taking: ranked, active: ranked[0]! };
    const rest = ranked.slice(1);
    return { pinned: [], taking: ranked, active: rest[Math.floor(step / 2) % rest.length]! };
  }
  const pinned = ranked.slice(0, slots - 1);
  const taking = ranked.slice(slots - 1);
  return { pinned, taking, active: taking[step % taking.length]! };
}

export function figuresThisTurn<T>(ranked: readonly T[], slots: number, turn: number): readonly T[] {
  const { pinned, active } = figureSlot(ranked, slots, turn);
  return active ? [...pinned, active] : pinned;
}
