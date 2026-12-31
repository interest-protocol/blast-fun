import { useEffect, useEffectEvent, useSyncExternalStore } from "react";

import type { PressEvent } from "#web/components/social/trade/trade-press.ts";
import { repeatQuestion } from "#web/components/social/trade/trade-settlement.ts";
import { usePress } from "#web/components/social/trade/use-trade-press.ts";

import type { TradeDirection } from "./curve-adapter";
import { leftOpen, lookIsUnsure, mayRepeat, onOpenTrade, unattended, type OpenTrade } from "./open-trade";

/** The wallet's last trade of this coin, while its end is not known. `checking`: Sui is asked, and the form waits. `unsure`: it may still go through. `both`: a buy and a sell may. `digests`: every one the form tells of. */
export type LastTrade = Readonly<{ side: TradeDirection; now: "checking" | "unsure"; both?: true; digests?: readonly string[] }>;

/**
 * What a form asks before it trades, by the one rule of a press (`trade-press.ts`). While the last buy may still go
 * through, a second one could pay twice; and when Blast cannot pay the network fee, the wallet pays only after a yes to
 * `fee`, the most it can cost. A yes is for the one trade on screen: `terms`, its side and the open trades. A price moves
 * by itself, so it forgets nothing: the trade then brings no less than what was agreed to, unless the form shows the
 * change. One press answers both questions.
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
  const trade = JSON.stringify([side, terms, last]);
  const { shown, step, sends } = usePress(trade);
  const here = shown !== null && shown.terms === trade && !shown.left ? shown : null;
  const second = mayRepeat(last, side);
  const asks = here !== null && (here.at === "question" || changed || fee !== undefined);
  const stale = fee !== undefined && here === null;
  const forget = useEffectEvent(forgetFee);
  useEffect(() => {
    if (stale) forget();
  }, [stale]);
  return {
    /** Another form took this one's place: every question is asked anew. */
    forget: () => void step({ type: "drop" }),
    /** The last press stopped because the trade changed, and it is still the trade on screen. */
    stopped: changed && here !== null,
    /** What the button asks, or null. */
    question: second && asks ? repeatQuestion(side) : null,
    /** What this press agrees to, or null when it only asks. The form can be pressed, so its last trade is over. */
    press: (minimumOut: bigint | undefined): Agreed | null => {
      if (shown?.at === "sending") step(howItStopped(shown.id, changed, fee));
      const sending = sends({ type: "press", terms: trade, second, minOut: minimumOut ?? NO_MINIMUM, direct: true });
      return sending && {
        minimumOut: sending.minOut || undefined,
        maxFeeMist: sending.maxFeeMist === null ? undefined : BigInt(sending.maxFeeMist),
        beside: last?.digests,
      };
    },
  };
}

/** What a press agreed to: the least it is to bring, the most for the network fee, and the open trades it was asked about. */
export type Agreed = Readonly<{ minimumOut: bigint | undefined; maxFeeMist: bigint | undefined; beside: readonly string[] | undefined }>;

const NO_MINIMUM = 0n;

function howItStopped(id: number, changed: boolean, fee: bigint | undefined): PressEvent {
  if (changed) return { type: "worse", id };
  return fee === undefined ? { type: "end", id } : { type: "fee", id, maxFeeMist: fee.toString() };
}

const NONE = "[]";

/**
 * A trade whose form is gone or no longer waits: before a reload, in another tab, or in this one. It is looked for on
 * Sui, so nobody pays twice for one that landed. `look` starts that, or joins it; `onOver`: one is open no more.
 */
export function useOpenTrade({ coin, wallet, here, look, onOver }: Readonly<{
  /** The launch, or the coin type on a pool (`Place`). */
  coin: string;
  wallet: Readonly<{ address: string | null }> | null;
  /** Whether a form of the coin is here to say it. */
  here: boolean;
  look: (address: string) => void;
  onOver: () => void;
}>): LastTrade | null {
  const address = here && wallet ? wallet.address : null;
  const text = useSyncExternalStore(onOpenTrade, () => address === null ? NONE : JSON.stringify(leftOpen({ coin, address })), () => NONE);
  const trades = JSON.parse(text) as readonly OpenTrade[];
  const wanted = useSyncExternalStore(onOpenTrade, () => address === null ? "" : unattended({ coin, address }).map(({ digest }) => digest).join(" "), () => "");
  // The one that is still looked for holds the button, whatever older one is open.
  const checking = useSyncExternalStore(onOpenTrade, () => trades.find(({ digest }) => !lookIsUnsure(digest))?.side ?? null, () => null);
  const start = useEffectEvent(look);
  const over = useEffectEvent(onOver);
  useEffect(() => {
    if (wanted === "" || address === null) return undefined;
    start(address);
    return () => over();
  }, [wanted, address]);
  if (checking) return { side: checking, now: "checking" };
  if (!trades[0]) return null;
  const { side } = trades[0];
  return { side, now: "unsure", digests: trades.map(({ digest }) => digest), ...(trades.some((trade) => trade.side !== side) ? { both: true } : {}) };
}
