"use client";

import { accountSample, players } from "./example-board.ts";
import { mira } from "./Leaderboard.example.client.tsx";
import { History, HistorySkeleton } from "./trades.tsx";
import styles from "./Leaderboard.module.css";

// Both of the account's tabs are passed in, so the frame makes no request.
export function ExampleHistory({ state }: { state: "wallet" | "account" | "loading" }) {
  if (state === "loading") return <div className={styles.page}><HistorySkeleton /></div>;
  return (
    <div className={styles.page}>
      {state === "account" ? (
        <History
          p={mira}
          checkpoint="1"
          initial={{
            wins: accountSample("mira"),
            losses: accountSample("mira", "losses"),
          }}
        />
      ) : (
        <History
          suiName="long-leaderboard-name.sui"
          p={{ ...players[1]!, wins: 0, losses: 0 }}
          checkpoint="1"
        />
      )}
    </div>
  );
}
