"use client";

import type { SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";
import { TradeOwnerContext } from "./card-session.ts";
import { sample, sale, winner } from "./example-board.ts";
import { Leaderboard } from "./Leaderboard.tsx";
import { TradeCard } from "./TradeCard.tsx";

export { TradeCard };
export { Effects, Fireworks } from "./effects.tsx";
export { History } from "./trades.tsx";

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

export function ExampleOwnerCard() {
  return (
    <TradeOwnerContext.Provider
      value={{ account_id: "example", wallets: [{ address: winner.wallet }] }}
    >
      <TradeCard p={winner} t={sale} />
    </TradeOwnerContext.Provider>
  );
}
