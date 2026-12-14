"use client";

import type { SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";
import { TradeOwnerContext } from "./card-session.ts";
import { sample, sale, loss, winner, players } from "./example-board.ts";
import { Leaderboard } from "./Leaderboard.tsx";
import { TradeCard } from "./TradeCard.tsx";
import { Effects, Fireworks } from "./effects.tsx";
import { History } from "./trades.tsx";
import { StageLights } from "./art.tsx";
import styles from "./Leaderboard.module.css";

// The catalog reads its registry on the server. Keep loaders and the example
// owner inside the client boundary, just as the real screen does.
const loaders = {
  podium: async () => sample,
  pending: () => new Promise<SmartMoneyPage>(() => {}),
  empty: async () => ({ ...sample, wallets: [] }),
  retry: async () => {
    throw Error("Unavailable");
  },
};

export function ExampleBoard({ state }: { state: keyof typeof loaders }) {
  return <Leaderboard load={loaders[state]} />;
}

export function ExampleCard({ state }: { state: "owner" | "win" | "loss" }) {
  const account = state === "owner"
    ? { account_id: "example", wallets: [{ address: winner.wallet }] }
    : null;
  return (
    <TradeOwnerContext.Provider value={account}>
      <TradeCard p={winner} t={state === "loss" ? loss : sale} />
    </TradeOwnerContext.Provider>
  );
}

export function ExampleHistory() {
  return (
    <div className={styles.page}>
      <History p={{ ...players[1]!, wins: 0, losses: 0 }} checkpoint="1" />
    </div>
  );
}

export function ExampleCelebration() {
  return (
    <Effects>
      <div className={styles.stage + " " + styles.exampleStage}>
        <div className={styles.sky}>
          <StageLights />
          <Fireworks />
        </div>
      </div>
    </Effects>
  );
}
