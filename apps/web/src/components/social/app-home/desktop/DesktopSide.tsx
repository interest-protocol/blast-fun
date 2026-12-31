"use client";

import { useCallback, useContext, useState, useSyncExternalStore } from "react";

import { SidePanels } from "#web/components/blast-ui/blocks/home/desktop/SidePanels.tsx";

import type { Board } from "../app-home-live.ts";
import { useSocialViewer } from "../../SignInGate";
import { SocialAccountContext } from "../../use-social-account";
import { heldTrades, nameLapses, sideTrade, type LiveTrade } from "../live-trades-model.ts";
import type { Portfolio } from "../portfolio/use-portfolio.tsx";
import type { HomeTickerTrade } from "../use-home-board.ts";
import { useLiveTrades } from "../use-live-trades.ts";
import { useHidesOwn } from "../use-own-wallets.ts";
import { yourCoins } from "./your-coins.ts";

/** When a name last lapsed on these trades. It is read as the panel draws, and the next one to lapse draws it again. */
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

const NO_TRADES: readonly LiveTrade[] = [];

/** Who is looking: null while nobody is signed in, or the account is not known yet. */
function useViewerId(): string | null {
  const { signedIn } = useSocialViewer();
  const account = useContext(SocialAccountContext)?.account;
  return signedIn ? account?.account_id ?? null : null;
}

/** What one viewer chose or holds on the panel. It is gone the moment somebody else, or nobody, is looking. */
function useViewers<T>(none: T) {
  const viewer = useViewerId();
  const [mine, setMine] = useState<Readonly<{ viewer: string | null; value: T }>>({ viewer, value: none });
  return [mine.viewer === viewer ? mine.value : none, (value: T) => setMine({ viewer, value })] as const;
}

/** Home's right side on a wide screen: what you hold, above everyone's trades as they land. */
export function DesktopSide({ portfolio, guest, board, latest, nowMs, on, onHide, signIn }: Readonly<{
  portfolio: Portfolio;
  guest: boolean;
  board: Board | null;
  latest: HomeTickerTrade | null;
  nowMs: number;
  /** The panels are on screen, so their trades are read. */
  on: boolean;
  onHide: () => void;
  signIn: () => void;
}>) {
  const [wanted, setFollowing] = useViewers(false);
  const following = wanted && !guest;
  const { trades, known, names, onRetry } = useLiveTrades({ board, latest, on, following });
  const hides = useHidesOwn();
  // The trades under the reader's pointer stay where they are. New ones wait above until it leaves.
  const [held, setHeld] = useViewers<readonly LiveTrade[] | null>(null);
  const shown = held ? heldTrades(held, known) : trades;
  // What a held row became stays, also once the page knows nothing of that trade any more.
  if (held && shown !== held) setHeld(shown);
  const namedAtMs = useNamedAt(shown ?? NO_TRADES);
  return <SidePanels
    coins={yourCoins(portfolio, guest)}
    onHide={onHide}
    trades={{
      rows: shown && shown.map((trade) => sideTrade(trade, names, { nowMs, namedAtMs }, hides)),
      following, onRetry,
      onFollowing: (next) => {
        setHeld(null);
        if (next && guest) signIn();
        else setFollowing(next);
      },
      onHold: (on) => setHeld(on ? held ?? trades : null),
    }}
  />;
}
