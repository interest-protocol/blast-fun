"use client";

import type { HomeTradersPage } from "@blast/core/modules/social/contracts/home.ts";
import { SaleStoryContext, TradeOwnerContext } from "./card-session.ts";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton";
import type { BoardViewer } from "./OwnPlace.tsx";
import {
  account,
  mira,
  sale,
  winner,
  board,
  accountSale,
  accountResults,
} from "./example-board.ts";
import { saleExamples } from "./example-story.ts";
import type { BoardQuery } from "./feed.ts";
import { Leaderboard } from "./Leaderboard.tsx";
import { TradeCard } from "./TradeCard.tsx";
import { Effects, Fireworks } from "./effects.tsx";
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
/** The podium over the bar. The list under a podium is `leaderboard-podium`'s to show. */
const leaders = async (query: BoardQuery): Promise<HomeTradersPage> => {
  const page = await pages(query);
  return { ...page, traders: page.traders.slice(0, 3) };
};
/** Far down, so the reader's place waits in the bar. */
const reader = account(816, "rocket_otter", "-0.61", { name: "Rocket Otter", holdings_total: 2 });
const loaders = {
  podium: pages,
  own: async (query: BoardQuery) => query.search === "@rocket_otter" ? { ...board, search: query.search, total: 1, traders: [reader] } : leaders(query),
  guest: leaders,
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

const readers: { [state in keyof typeof loaders]?: BoardViewer } = {
  own: { callsign: "rocket_otter" },
  guest: { signIn: <KitButtonLink href="/sign-in" variant="primary">Sign in</KitButtonLink> },
};

export function ExampleBoard({ state }: { state: keyof typeof loaders }) {
  return (
    <Leaderboard
      load={loaders[state]}
      loadAccount={async (callsign) => accountResults(callsign)}
      viewer={readers[state]}
      figure={async () => "0.00"}
    />
  );
}

const viewers = {
  owner: { account_id: "example", wallets: [{ address: winner.wallet }] },
  "account-owner": { account_id: "example", callsign: "mira", wallets: [] },
};
const stories = Object.values(saleExamples);

export function ExampleCard({ state }: { state: keyof typeof viewers | keyof typeof saleExamples | "account" | "unknown" }) {
  const example = state in saleExamples ? saleExamples[state as keyof typeof saleExamples] : null;
  const wallet = state === "owner";
  return (
    <TradeOwnerContext.Provider value={state in viewers ? viewers[state as keyof typeof viewers] : null}>
      <SaleStoryContext.Provider value={async (t) => stories.find(({ story }) => story.sale === t.position)?.story ?? null}>
        <TradeCard p={wallet ? winner : mira} t={example?.t ?? (wallet ? sale : accountSale)} />
      </SaleStoryContext.Provider>
    </TradeOwnerContext.Provider>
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
