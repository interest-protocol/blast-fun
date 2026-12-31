"use client";

import { useCallback, useContext, useState, useSyncExternalStore } from "react";

import type { TradeLineModel } from "#web/components/blast-ui/blocks/home/TradeLine.tsx";

import { useSocialViewer } from "../SignInGate";
import { SocialAccountContext } from "../use-social-account";
import { heldTrades, nameLapses, tradeLine, type LiveTrade } from "./live-trades-model.ts";
import { useLiveTrades } from "./use-live-trades.ts";
import { useHidesOwn } from "./use-own-wallets.ts";

/** When a name last lapsed on these trades. It is read as the list draws, and the next one to lapse draws it again. */
function useNamedAt(trades: readonly LiveTrade[]): number {
  const subscribe = useCallback((notify: () => void) => {
    let timer: number | undefined;
    const wait = () => {
      const now = Date.now();
      const next = nameLapses(trades, now).next;
      timer = next === null ? undefined : window.setTimeout(() => { notify(); wait(); }, next - now);
    };
    wait();
    return () => window.clearTimeout(timer);
  }, [trades]);
  return useSyncExternalStore(subscribe, () => nameLapses(trades, Date.now()).last, () => 0);
}

/** Who is looking: null while nobody is signed in, or the account is not known yet. */
function useViewerId(): string | null {
  const { signedIn } = useSocialViewer();
  const account = useContext(SocialAccountContext)?.account;
  return signedIn ? account?.account_id ?? null : null;
}

/** What one viewer chose or holds on a list. It is gone the moment somebody else, or nobody, is looking. */
export function useViewers<T>(none: T) {
  const viewer = useViewerId();
  const [mine, setMine] = useState<Readonly<{ viewer: string | null; value: T }>>({ viewer, value: none });
  return [mine.viewer === viewer ? mine.value : none, (value: T) => setMine({ viewer, value })] as const;
}

const NO_TRADES: readonly LiveTrade[] = [];

/**
 * The Live trades as a list shows them. While `still`, they stay where they are under the reader, each as the page knows
 * it now, and the newer ones wait in `now`, for `showNew` or for the reader to leave.
 */
export function useShownTrades({ still, nowMs, ...input }: Parameters<typeof useLiveTrades>[0] & Readonly<{ still: boolean; nowMs: number }>) {
  const { trades: now, known, names, answered, listed, failed, onRetry } = useLiveTrades(input);
  const { following } = input;
  const hides = useHidesOwn();
  const [held, setHeld] = useViewers<Readonly<{ following: boolean; trades: readonly LiveTrade[] }> | null>(null);
  const kept = still && held?.following === following ? held.trades : null;
  const trades = kept ? heldTrades(kept, known) : now;
  if (!still) {
    if (held) setHeld(null);
  } else if (trades && answered && trades !== kept) {
    // What a held row became stays, also once the page knows nothing of that trade any more.
    setHeld({ following, trades });
  }
  const namedAtMs = useNamedAt(trades ?? NO_TRADES);
  return {
    /** Null until the first answer. */
    trades,
    now,
    line: (trade: LiveTrade): TradeLineModel => tradeLine(trade, names, { nowMs, namedAtMs }, hides),
    showNew: () => { if (now) setHeld({ following, trades: now }); },
    listed,
    failed,
    onRetry,
  };
}
