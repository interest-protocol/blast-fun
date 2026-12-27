import { useEffect, useSyncExternalStore } from "react";

import { lastMoment, lookAtTrade } from "#web/components/launchpad/trade/open-trade.ts";
import { useWalletBalanceRevision } from "#web/lib/query/use-wallet-balance-revision.ts";

import type { TradeLook, TradeSettlement } from "./trade-kit.ts";
import { followTrade } from "./trade-settlement.ts";

const LATE_SWAP = "An earlier swap may still go through. Check your activity before you swap again.";

type Late = Readonly<{ owner: string; look: () => Promise<TradeLook> }>;

/** The swaps that were sent and that nobody has said the end of yet, whichever form they came from. */
let late: readonly Late[] = [];
const listeners = new Set<() => void>();
const set = (next: readonly Late[]) => {
  late = next;
  for (const listener of listeners) listener();
};

/** Remembers a sent swap until Sui says how it ended, or its time is over, and returns the look at it. Without a `recheck` only its time tells. */
export function keepLateSwap(owner: string, sponsored: boolean, recheck?: () => Promise<TradeSettlement>): () => Promise<TradeLook> {
  const untilMs = lastMoment(Date.now(), sponsored);
  return followLateSwap(owner, async () => recheck ? lookAtTrade(recheck, untilMs) : Date.now() > untilMs ? "gone" : "pending");
}

/** Has the wallet's forms warn of a sent swap until `ask` says how it ended, and returns the look at it. */
export function followLateSwap(owner: string, ask: () => Promise<TradeLook>): () => Promise<TradeLook> {
  const swap: Late = {
    owner,
    look: async () => {
      const now = await ask();
      if (now !== "pending") set(late.filter((each) => each !== swap));
      return now;
    },
  };
  set([...late, swap]);
  void followTrade(swap.look, () => late.includes(swap));
  return swap.look;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** What a form says beside anything else while a swap of this wallet may still land. The shell looks for it too, and the balances move when it finds it settled. */
export function useLateSwap(owner: string | null | undefined): string | null {
  const revision = useWalletBalanceRevision();
  useEffect(() => {
    for (const swap of late) if (swap.owner === owner) swap.look().catch(() => "pending");
  }, [owner, revision]);
  return useSyncExternalStore(subscribe, () => late.some((swap) => swap.owner === owner) ? LATE_SWAP : null, () => null);
}
