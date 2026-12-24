"use client";

import { HomeEmpty } from "../BlastGirlDance.tsx";
import type { BoardFilter } from "./board-seats.ts";
import { BoardSquare } from "./BoardSquare.tsx";
import { BoardSquares } from "./BoardSquares.tsx";
import { EXAMPLE_COINS, EXAMPLE_SQUARES } from "./example-board.ts";
import styles from "./example-board.module.css";

/** The squares alone, in a whole window. */
export function BoardSquaresExample({ filter = "all", coins = "some" }: Readonly<{ filter?: BoardFilter; coins?: "some" | "none" | "loading" }>) {
  const known = coins === "some" ? EXAMPLE_SQUARES.map(({ rank }) => rank) : [];
  return (
    <div className={styles.room}>
      <BoardSquares
        coins={coins === "loading" ? null : known} empty={<HomeEmpty title="No coins yet" />} filter={filter} label="All coins" nowMs={0}
        square={(key, w, h) => <BoardSquare coin={EXAMPLE_COINS.get(key)!} h={h} w={w} />}
      />
    </div>
  );
}
