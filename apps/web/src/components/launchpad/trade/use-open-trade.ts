import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";

import { repeatQuestion } from "#web/components/social/trade/trade-settlement.ts";

import type { TradeDirection } from "./curve-adapter";
import { leftOpen, lookIsUnsure, mayRepeat, onOpenTrade, type OpenTrade } from "./open-trade";

/** The wallet's last trade of this coin, while its end is not known. `checking`: Sui is asked, and the form waits. `unsure`: it may still go through. `both`: a buy and a sell may. `digests`: every open one. */
export type LastTrade = Readonly<{ side: TradeDirection; now: "checking" | "unsure"; both?: true; digests?: readonly string[] }>;

/** What a press agreed to: the exact trade, and the least it was to bring. `asks`: it only brought up the question. */
type Asked = Readonly<{ trade: string; minimumOut: bigint | undefined; asks: boolean }>;

/**
 * What a form asks before it trades. While the last buy may still go through, a second one could pay twice; and when
 * Blast cannot pay the network fee, the wallet pays only after a yes to `fee`, the most it can cost. A yes is for the
 * one trade on screen: `terms`, its side and the open trades. Any change forgets it, also when the trader comes back to
 * the first. A price moves by itself, so it forgets nothing: the trade then brings no less than what was agreed to,
 * unless the form shows the change.
 * One press answers both questions.
 */
export function useTradeQuestions({ last, side, terms, fee, forgetFee, changed = false }: Readonly<{
  last: LastTrade | null;
  side: TradeDirection;
  /** All that makes this trade another one: wallet, order type, coins, amount, slippage. */
  terms: readonly (string | null | undefined)[];
  /** What the last press stopped at (`askedMaxFee`). */
  fee: bigint | undefined;
  /** Takes that question back, once it is about another trade. */
  forgetFee: () => void;
  /** The last press stopped because the trade changed, and the form shows how. */
  changed?: boolean;
}>) {
  const [asked, setAsked] = useState<Asked | null>(null);
  const trade = JSON.stringify([side, terms, last?.digests]);
  const here = asked?.trade === trade ? asked : null;
  if (asked !== null && here === null) setAsked(null);
  const maxFeeMist = here ? fee : undefined;
  const open = mayRepeat(last, side);
  const asking = open && here !== null && (here.asks || changed || maxFeeMist !== undefined);
  const stale = fee !== undefined && here === null;
  const forget = useEffectEvent(forgetFee);
  useEffect(() => {
    if (stale) forget();
  }, [stale]);
  return {
    /** Another form took this one's place: every question is asked anew. */
    forget: () => setAsked(null),
    /** What the button asks, or null. */
    question: asking ? repeatQuestion(side) : null,
    /** What this press agrees to, or null when it only asks. */
    press: (minimumOut: bigint | undefined) => {
      const agreed = !changed && (asking || maxFeeMist !== undefined) ? here?.minimumOut : undefined;
      const least = minimumOut !== undefined && agreed !== undefined && agreed > minimumOut ? agreed : minimumOut;
      const asks = open && !asking;
      setAsked({ trade, minimumOut: least, asks });
      return asks ? null : { minimumOut: least, maxFeeMist };
    },
  };
}

const NONE = "[]";

/**
 * A trade whose form is gone or no longer waits: before a reload, in another tab, or in this one. It is looked for on
 * Sui, so nobody pays twice for one that landed. `look` starts that, or joins it; `onOver`: one is open no more.
 */
export function useOpenTrade({ launchId, wallet, here, look, onOver }: Readonly<{
  launchId: string;
  wallet: Readonly<{ address: string | null }> | null;
  /** Whether a form of the coin is here to say it. */
  here: boolean;
  look: (address: string) => void;
  onOver: () => void;
}>): LastTrade | null {
  const address = here && wallet ? wallet.address : null;
  const text = useSyncExternalStore(onOpenTrade, () => address === null ? NONE : JSON.stringify(leftOpen({ launchId, address })), () => NONE);
  const trades = JSON.parse(text) as readonly OpenTrade[];
  const digests = trades.map(({ digest }) => digest).join(" ");
  // The one that is still looked for holds the button, whatever older one is open.
  const checking = useSyncExternalStore(onOpenTrade, () => trades.find(({ digest }) => !lookIsUnsure(digest))?.side ?? null, () => null);
  const start = useEffectEvent(look);
  const over = useEffectEvent(onOver);
  useEffect(() => {
    if (digests === "" || address === null) return undefined;
    start(address);
    return () => over();
  }, [digests, address]);
  if (checking) return { side: checking, now: "checking" };
  if (!trades[0]) return null;
  const { side } = trades[0];
  return { side, now: "unsure", digests: trades.map(({ digest }) => digest), ...(trades.some((trade) => trade.side !== side) ? { both: true } : {}) };
}
