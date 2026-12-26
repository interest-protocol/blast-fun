"use client";

import { longResults, mira, miraResults } from "./example-board.ts";
import { resultsNow } from "./scores.ts";
import { History, HistorySkeleton } from "./trades.tsx";
import styles from "./Leaderboard.module.css";

const NONE = { usd: "0.00", total: 0, coins: [] };
const results = {
  loading: null,
  account: miraResults,
  long: longResults,
  holding: { ...miraResults, wins: NONE, losses: NONE },
};
// A held coin is worth more than its cost until it falls under this price.
const now = () => ({ price: "0.0075", cap: 7_500_000 });

export function ExampleHistory({ state }: { state: keyof typeof results }) {
  const read = results[state];
  return (
    <div className={styles.page}>
      {read ? <History p={mira} results={resultsNow(read, now)} pending={false} /> : <HistorySkeleton />}
    </div>
  );
}
