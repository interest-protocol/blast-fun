import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { useWalletBalanceRevision } from "#web/lib/query/use-wallet-balance-revision.ts";

import { NO_PRESS, pressStep, type Press, type PressEvent, type PressState, type SentPress } from "./trade-press.ts";
import { LOST_ANSWER_MS } from "./trade-settlement.ts";

/** The trade the form shows, and its last press. `step` is told what happens; what it answers holds at once, before the form is drawn again. */
export function usePress(terms: string | null) {
  const [state, setState] = useState(NO_PRESS);
  const latest = useRef(state);
  const step = (event: PressEvent): PressState => {
    latest.current = pressStep(latest.current, event);
    setState(latest.current);
    return latest.current;
  };
  /** The press this starts to send, if it does: one press goes out once. */
  const sends = (event: Extract<PressEvent, { type: "press" | "send" }>): Press | null => {
    const before = latest.current.press;
    const { press } = step(event);
    return press !== before && press?.at === "sending" ? press : null;
  };
  const show = useEffectEvent(step);
  // react-doctor-disable-next-line react-doctor/no-derived-state-effect -- A trade that changes and changes back is another one: its yes must be gone, not derived again.
  useLayoutEffect(() => {
    show({ type: "shown", terms });
  }, [terms]);
  const { press } = state;
  // Drawn as dropped already, in the frame that shows the change.
  const shown = press !== null && press.at !== "sending" && press.terms !== terms ? { ...state, press: null } : state;
  /** The press whose exact price is asked for, or is being traded at. */
  const seal = shown.press !== null && shown.press.at !== "question" && shown.press.terms === terms ? shown.press : null;
  return { state: shown, seal, busy: press?.at === "sending", step, sends };
}

/** Follows the trades that may still go through. Finding one settled makes every balance read again (`tradeCheck`). */
export function useSentTrades(active: boolean, sent: readonly SentPress[], over: (one: SentPress, how: "confirmed" | "failed") => void, late: (id: number) => void) {
  const finish = useEffectEvent(over);
  const giveUp = useEffectEvent(late);
  // The shell can find the swap settled first. The balances move then, so an open form asks again and is told.
  const ownChanges = useWalletBalanceRevision();
  useEffect(() => {
    if (!active || sent.length === 0) return;
    let current = true;
    const checking = new Set<number>();
    async function check(one: SentPress) {
      if (checking.has(one.id)) return;
      checking.add(one.id);
      const status = await one.recheck().catch(() => "pending" as const);
      checking.delete(one.id);
      if (current && status !== "pending") finish(one, status);
    }
    const checkAll = () => {
      if (document.visibilityState !== "hidden") sent.forEach((one) => void check(one));
    };
    checkAll();
    window.addEventListener("focus", checkAll);
    document.addEventListener("visibilitychange", checkAll);
    return () => {
      current = false;
      window.removeEventListener("focus", checkAll);
      document.removeEventListener("visibilitychange", checkAll);
    };
  }, [active, sent, ownChanges]);
  // The form waits for one at a time: nothing new is sent meanwhile.
  const waited = sent.find((one) => !one.late)?.id;
  useEffect(() => {
    if (waited === undefined) return;
    const timer = setTimeout(() => giveUp(waited), LOST_ANSWER_MS);
    return () => clearTimeout(timer);
  }, [waited]);
}
