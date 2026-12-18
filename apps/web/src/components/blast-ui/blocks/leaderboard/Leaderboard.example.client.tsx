"use client";

import type { HomeTradersPage } from "@blast/core/modules/social/contracts/home.ts";
import type { SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";
import { TradeOwnerContext } from "./card-session.ts";
import {
  sample,
  sale,
  loss,
  winner,
  players,
  board,
} from "./example-board.ts";
import type { BoardQuery } from "./feed.ts";
import { Leaderboard } from "./Leaderboard.tsx";
import { TradeCard } from "./TradeCard.tsx";
import { Effects, Fireworks } from "./effects.tsx";
import { History } from "./trades.tsx";
import { StageLights } from "./art.tsx";
import styles from "./Leaderboard.module.css";

// The catalog reads its registry on the server. Keep loaders and the example
// owner inside the client boundary, just as the real screen does.
const ranked = 1234;
async function pages({ search, page }: BoardQuery): Promise<HomeTradersPage> {
  const term = search.toLowerCase();
  const found = board.traders.filter(
    (t) =>
      !term ||
      (t.actor.type === "account" &&
        [t.actor.callsign, t.actor.display_name ?? ""].some((name) =>
          name.toLowerCase().includes(term),
        )),
  );
  const total = term ? found.length : ranked;
  const last = Math.max(1, Math.ceil(total / board.limit));
  const shown = Math.min(page, last);
  const offset = (shown - 1) * board.limit;
  return {
    ...board,
    search,
    page: shown,
    total,
    global_total: ranked,
    traders: term
      ? found
      : board.traders.map((t, i) => ({
          ...t,
          key: shown === 1 ? t.key : t.key + "-" + shown,
          rank: offset + i + 1,
        })),
  };
}
const loaders = {
  podium: pages,
  pending: () => new Promise<HomeTradersPage>(() => {}),
  empty: async () => ({
    ...board,
    total: 0,
    global_total: 0,
    traders: [],
  }),
  retry: async () => {
    throw Error("Unavailable");
  },
};

// Mira has two public wallets; the other accounts show their holdings.
async function wallets(callsign: string): Promise<SmartMoneyPage> {
  return {
    ...sample,
    trades: [],
    wallets:
      callsign === "mira"
        ? [
            { ...players[0]!, wins: 0, losses: 0 },
            { ...players[1]!, wins: 0, losses: 0, sells: 0 },
          ]
        : [{ ...players[2]!, wallet: null }],
  };
}

export function ExampleBoard({ state }: { state: keyof typeof loaders }) {
  return <Leaderboard load={loaders[state]} loadAccount={wallets} />;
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
      <History suiName="long-leaderboard-name.sui" p={{ ...players[1]!, wins: 0, losses: 0 }} checkpoint="1" />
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
