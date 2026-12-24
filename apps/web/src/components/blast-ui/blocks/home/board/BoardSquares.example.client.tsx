"use client";

import { HomeEmpty } from "../BlastGirlDance.tsx";
import type { BoardFilter } from "./board-seats.ts";
import { ExampleSquare } from "./BoardSquare.example.client.tsx";
import { BoardSquares } from "./BoardSquares.tsx";
import { EXAMPLE_RANKS } from "./example-board.ts";
import styles from "./example-board.module.css";

/** The squares alone, in a whole window. */
export function BoardSquaresExample({ filter = "all", coins = "some" }: Readonly<{ filter?: BoardFilter; coins?: "some" | "none" | "loading" }>) {
  const known = coins === "some" ? EXAMPLE_RANKS : [];
  return (
    <div className={styles.room}>
      <BoardSquares
        coins={coins === "loading" ? null : known} empty={<HomeEmpty title="No coins yet" />} filter={filter} label="All coins" nowMs={0}
        square={(key, w, h) => <ExampleSquare at={key} h={h} w={w} />}
      />
    </div>
  );
}
