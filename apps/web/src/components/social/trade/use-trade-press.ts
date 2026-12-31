import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { NO_PRESS, pressStep, type Press, type PressEvent, type PressState } from "./trade-press.ts";

/** The trade the form shows, and its last press. `step` is told what happens; what it answers holds at once, before the form is drawn again. `onLost`: the trade changed by itself under a press that still waited for its price. */
export function usePress(terms: string | null, onLost?: (press: Press) => void) {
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
  const show = useEffectEvent(() => {
    const before = latest.current.press;
    if (step({ type: "shown", terms }).press === null && before?.at === "pricing") onLost?.(before);
  });
  // react-doctor-disable-next-line react-doctor/no-derived-state-effect -- A trade that changes and changes back is another one: its yes must be gone, not derived again.
  useLayoutEffect(() => {
    show();
  }, [terms]);
  const { press } = state;
  // Drawn as dropped already, in the frame that shows the change.
  const shown = press !== null && press.at !== "sending" && press.terms !== terms ? null : press;
  /** The press whose exact price is asked for, or is being traded at. */
  const seal = shown !== null && shown.at !== "question" && shown.terms === terms ? shown : null;
  return { shown, seal, busy: press?.at === "sending", step, sends };
}
