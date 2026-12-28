import { useEffect, useSyncExternalStore } from "react";

import { hasOpenCurveTrade, lastMoment, lookAtTrade, onOpenTrade } from "#web/components/launchpad/trade/open-trade.ts";
import { useWalletBalanceRevision } from "#web/lib/query/use-wallet-balance-revision.ts";

import { hasSentSwap, onSentTrades } from "./sent-trades.ts";
import type { TradeLook, TradeSettlement } from "./trade-kit.ts";
import { followTrade } from "./trade-settlement.ts";

const LATE_SWAP = "An earlier swap may still go through. Check your activity before you swap again.";

type Late = Readonly<{ owner: string; /** The wallet's own record says whether it is still open (`sent-trades.ts`). */ recorded: boolean; look: () => Promise<TradeLook> }>;

/** The swaps somebody looks for, whichever form they came from. */
let late: readonly Late[] = [];
const listeners = new Set<() => void>();
const set = (next: readonly Late[]) => {
  late = next;
  for (const listener of listeners) listener();
};

/** Remembers a sent swap until Sui says how it ended, or its time is over, and returns the look at it. Without a `recheck` only its time tells. `forget`: drops the wallet's own record of it, which nobody else does once Sui does not know the swap. */
export function keepLateSwap(owner: string, sponsored: boolean, recheck?: () => Promise<TradeSettlement>, forget?: () => void): () => Promise<TradeLook> {
  const untilMs = lastMoment(Date.now(), sponsored);
  return followLateSwap(owner, async () => {
    const now = recheck ? await lookAtTrade(recheck, untilMs) : Date.now() > untilMs ? "gone" : "pending";
    if (now === "gone") forget?.();
    return now;
  }, forget !== undefined);
}

/** Has the wallet's forms warn of a sent swap until `ask` says how it ended, and returns the look at it. */
export function followLateSwap(owner: string, ask: () => Promise<TradeLook>, recorded = false): () => Promise<TradeLook> {
  const swap: Late = {
    owner, recorded,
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
  // The second one also hears what another window of the browser saved.
  const stops = [onSentTrades(listener), onOpenTrade(listener)];
  return () => { listeners.delete(listener); for (const stop of stops) stop(); };
};

/** Said from the moment it is sent, also before anything is loaded to look for it: the record says it by itself. */
const mayLand = (owner: string, launchId?: string) => hasSentSwap(owner) || hasOpenCurveTrade(owner, launchId) || late.some((swap) => swap.owner === owner && !swap.recorded);

/** What a form says beside anything else while a swap of this wallet may still land. The shell looks for it too, and the balances move when it finds it settled. `launchId`: the curve the form trades on, whose trade it follows by itself. */
export function useLateSwap(owner: string | null | undefined, launchId?: string): string | null {
  const revision = useWalletBalanceRevision();
  useEffect(() => {
    for (const swap of late) if (swap.owner === owner) swap.look().catch(() => "pending");
  }, [owner, revision]);
  return useSyncExternalStore(subscribe, () => owner && mayLand(owner, launchId) ? LATE_SWAP : null, () => null);
}
