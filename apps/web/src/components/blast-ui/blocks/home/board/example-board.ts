/** Home's made-up coins as the board draws them, for the catalog's examples only. */
import type { DeltaDir } from "../../../kit/Delta.tsx";
import type { DesktopCoin } from "../desktop/coin.ts";
import { EDGE_COINS, GRADUATED_LANE, GRADUATING_LANE, NEW_LANE } from "../desktop/example-coins.ts";
import type { BoardRankCoin } from "./board-seats.ts";
import type { BoardCoin } from "./BoardSquare.tsx";

export type ExampleSquare = Readonly<{ rank: BoardRankCoin; coin: BoardCoin }>;

/** What the wallet holds: dollars, and how they did since they were bought. */
const HELD: Readonly<Record<string, readonly [usd: number, gain: string, dir: DeltaDir]>> = {
  SNOW: [14.2, "+77.5%", "up"],
  AUG: [9.5, "−13.6%", "down"],
  MOON: [3.64, "+4.1%", "up"],
  SUPERLONGTICKER: [2.05, "0.0%", "flat"],
};

const QUIET = { usd: 0, buyers: 0 };

function square({ key, symbol, address, logo, kind, progress, marketCap, change, spark }: DesktopCoin): ExampleSquare {
  const held = HELD[symbol];
  const cap = marketCap === null ? null : Number.parseFloat(marketCap.slice(1)) * (marketCap.endsWith("K") ? 1_000 : 1);
  const stage = kind === "bonding" ? "new" : kind;
  return {
    rank: { key, stage, cap, full: (progress ?? 100) / 100, launchedMs: null, mine: held?.[0] ?? null, hour: QUIET, minutes: QUIET },
    coin: {
      symbol, address, logo, stage, progress, cap: marketCap, change, ...(spark && { line: spark }),
      own: held ? { value: `$${held[0].toFixed(2)}`, gain: { text: held[1], dir: held[2] } } : null,
    },
  };
}

export const EXAMPLE_SQUARES: readonly ExampleSquare[] = [...GRADUATED_LANE, ...GRADUATING_LANE, ...NEW_LANE, ...EDGE_COINS].map(square);

export const EXAMPLE_COINS: ReadonlyMap<string, BoardCoin> = new Map(EXAMPLE_SQUARES.map(({ rank, coin }) => [rank.key, coin]));
