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
  accountSale,
  accountSample,
} from "./example-board.ts";
import { accountPlayer, type AccountPlayer } from "./scores.ts";
import type { BoardQuery } from "./feed.ts";
import { Leaderboard } from "./Leaderboard.tsx";
import { TradeCard } from "./TradeCard.tsx";
import { Effects, Fireworks } from "./effects.tsx";
import { History, HistorySkeleton } from "./trades.tsx";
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

// Mira's closed trades open with her first page of wins; the other accounts
// share no wallet, so they show their holdings.
async function accountTrades(callsign: string): Promise<SmartMoneyPage> {
  return callsign === "mira"
    ? accountSample("mira")
    : { ...sample, wallets: [], trades: [] };
}

export function ExampleBoard({ state }: { state: keyof typeof loaders }) {
  return <Leaderboard load={loaders[state]} loadAccount={accountTrades} />;
}

const mira: AccountPlayer = accountPlayer(
  board.traders[0]!,
  accountSample("mira").wallets,
  board.clock_ms,
)!;

export function ExampleCard({
  state,
}: {
  state: "owner" | "win" | "loss" | "account" | "account-owner";
}) {
  const account =
    state === "owner"
      ? { account_id: "example", wallets: [{ address: winner.wallet }] }
      : state === "account-owner"
        ? { account_id: "example", callsign: "mira", wallets: [] }
        : null;
  return (
    <TradeOwnerContext.Provider value={account}>
      {state === "account" || state === "account-owner" ? (
        <TradeCard p={mira} t={accountSale} />
      ) : (
        <TradeCard p={winner} t={state === "loss" ? loss : sale} />
      )}
    </TradeOwnerContext.Provider>
  );
}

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
