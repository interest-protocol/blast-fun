/*
 * One step of the board: who gets a square, how big it is and where it goes. It remembers the step before, so a live market
 * moves as little as it can.
 */
import { boardPlaces, boardSeats, type BoardPlace, type BoardRoom } from "./board-layout.ts";
import { rankBoard, type BoardFilter, type BoardRankCoin } from "./board-seats.ts";

export type BoardArrangement = Readonly<{
  filter: BoardFilter;
  room: BoardRoom;
  /** Every coin the filter lets in, the best first, by key. */
  order: readonly string[];
  /** What each square's size was made from. */
  weights: ReadonlyMap<string, number>;
  /** One whole board each, one swipe apart: a place for each coin by key. */
  groups: readonly ReadonlyMap<string, BoardPlace>[];
  /**
   * Every coin on a board, in the order the page keeps its squares. A coin holds its turn for as long as it has a square:
   * an element that changes its turn in the page jumps to its new place instead of sliding there.
   */
  seated: readonly string[];
}>;

export type BoardStep = Readonly<{
  coins: readonly BoardRankCoin[];
  filter: BoardFilter;
  room: BoardRoom;
  nowMs: number;
  keep?: ReadonlySet<string>;
}>;

/** How many groups a phone can swipe through. Positions shows all of them, within reason. */
const GROUPS = 3;
const OWN_GROUPS = 9;
/** A size follows its coin only after a move this big, so small moves do not reshuffle the board. */
const RESIZE = .08;

function groupsOf(count: number, seats: number, { filter, room }: BoardStep): number {
  if (!room.phone) return 1;
  return Math.min(Math.max(1, Math.ceil(count / seats)), filter === "mine" ? OWN_GROUPS : GROUPS);
}

/** A square's size: real market cap, pressed together so that small coins can still be read. In Positions it is what you hold. */
function weightsOf(coins: readonly BoardRankCoin[], { filter, keep }: BoardStep, before: BoardArrangement | null): ReadonlyMap<string, number> {
  const own = filter === "mine";
  const held = coins.reduce((sum, { mine }) => sum + (mine ?? 0), 0);
  return new Map(coins.map(({ key, cap, mine }) => {
    const weight = own ? Math.max(mine ?? 0, held * .03, .01) ** .92 : Math.max(60, cap ?? 0) ** .4;
    const old = (before?.filter === "mine") === own ? before?.weights.get(key) : undefined;
    const stays = old !== undefined && (keep?.has(key) || Math.abs(weight / old - 1) <= RESIZE);
    return [key, stays ? old : weight];
  }));
}

/** The places of one group. Nothing changed for its coins: the same places. */
function groupPlaces(keys: readonly string[], weights: ReadonlyMap<string, number>, room: BoardRoom, last: Readonly<{ places?: ReadonlyMap<string, BoardPlace>; same: (key: string) => boolean }>): ReadonlyMap<string, BoardPlace> {
  if (last.places && last.places.size === keys.length && keys.every(last.same)) return last.places;
  const biggestFirst = keys.toSorted((a, b) => weights.get(b)! - weights.get(a)! || (a < b ? -1 : 1));
  const places = boardPlaces(biggestFirst.map((key) => ({ weight: weights.get(key)!, was: last.places?.get(key) ?? null })), room);
  return new Map(biggestFirst.map((key, at) => [key, places[at]!]));
}

export function arrangeBoard(before: BoardArrangement | null, step: BoardStep): BoardArrangement {
  const { coins, filter, room, nowMs, keep } = step;
  const seats = boardSeats(room);
  const ranked = rankBoard(coins, { filter, seats, nowMs, before: before?.filter === filter ? before.order : [], keep });
  const count = groupsOf(ranked.length, seats, step);
  const shown = ranked.slice(0, count * seats);
  const sameRoom = before !== null && before.room.w === room.w && before.room.h === room.h && before.room.phone === room.phone;
  const groups: ReadonlyMap<string, BoardPlace>[] = [];
  const weights = new Map<string, number>();
  for (let at = 0; at < count; at++) {
    const group = shown.slice(at * seats, (at + 1) * seats);
    const sizes = weightsOf(group, step, before);
    const places = before?.groups[at];
    groups.push(groupPlaces(group.map(({ key }) => key), sizes, room, { places, same: (key) => sameRoom && places!.has(key) && before!.weights.get(key) === sizes.get(key) }));
    for (const [key, weight] of sizes) weights.set(key, weight);
  }
  const onBoard = new Set(groups.flatMap((group) => [...group.keys()]));
  const seated = [...new Set([...before?.seated.filter((key) => onBoard.has(key)) ?? [], ...onBoard])];
  return { filter, room, order: ranked.map(({ key }) => key), weights, groups, seated };
}
