/**
 * One press of a trade form, from the button to its end: the pool, curve, Limit and DCA forms all keep to it. It holds
 * all the trader agreed to, so an answer never outlives the trade it was given for: until it runs, any change of the
 * trade drops it whole. A trade that was sent is kept apart from its form (`open-trade.ts`).
 */
export type Press = Readonly<{
  id: number;
  /** The trade it is about, whole: wallet, coins, amount as typed, slippage, the open trades the form tells of, and whatever else it asks. */
  terms: string;
  /** The least the trader agreed to get. */
  minOut: bigint;
  /** The payout warning that was on screen. */
  warning: string | null;
  /** The most the wallet pays for the network fee. At a question, what the next press agrees to. */
  maxFeeMist: string | null;
  /** `question`: nothing is on its way, the next press answers. `pricing`: its exact price is asked. `sending`: the trade runs. */
  at: "question" | "pricing" | "sending";
  /** The trade changed or the form closed while it ran, so it asks nothing more. */
  left?: true;
}>;

export type PressState = Readonly<{ presses: number; press: Press | null }>;

export const NO_PRESS: PressState = { presses: 0, press: null };

export type PressEvent =
  /**
   * `second`: one like it may still go through (`mayRepeat`), so it only asks. `confirms`: the button shows the exact
   * price, and this accepts it. `direct`: the form asks for no exact price, so the trade runs at once.
   */
  | Readonly<{ type: "press"; terms: string; second: boolean; minOut: bigint; warning?: string | null; confirms?: boolean; direct?: true }>
  /** What the form is about now; null while it is closed. */
  | Readonly<{ type: "shown"; terms: string | null }>
  /** An edit, or another order type. */
  | Readonly<{ type: "drop" }>
  | Readonly<{ type: "send"; id: number; terms: string }>
  /** Blast cannot pay, and nothing was sent. */
  | Readonly<{ type: "fee"; id: number; maxFeeMist: string }>
  /** It got worse, nothing was sent, and the form shows how: the next press agrees to what is on screen then. */
  | Readonly<{ type: "worse"; id: number }>
  /** It ended, or it was sent and the browser's record has it now. */
  | Readonly<{ type: "end"; id: number }>;

export function pressStep(state: PressState, event: PressEvent): PressState {
  const { press } = state;
  switch (event.type) {
    case "press": return press?.at === "sending" ? state : pressed(state, event);
    case "shown": return press === null || press.terms === event.terms ? state : dropped(state, press);
    case "drop": return press === null ? state : dropped(state, press);
    case "send": return press?.at === "pricing" && press.id === event.id && press.terms === event.terms ? { ...state, press: { ...press, at: "sending" } } : state;
    default: return press?.at === "sending" && press.id === event.id ? { ...state, press: answered(press, event) } : state;
  }
}

function pressed(state: PressState, { terms, second, minOut, warning = null, confirms, direct }: Extract<PressEvent, { type: "press" }>): PressState {
  const here = state.press?.terms === terms ? state.press : null;
  if (here?.at === "pricing") return confirms ? { ...state, press: { ...here, minOut, at: "sending" } } : state;
  const id = state.presses + 1;
  // The answer to a question keeps what the question was about: the fee, and never less than was agreed to.
  const least = here !== null && here.minOut > minOut ? here.minOut : minOut;
  const goes = direct ? "sending" : "pricing";
  return { presses: id, press: { id, terms, warning, minOut: least, maxFeeMist: here?.maxFeeMist ?? null, at: here === null && second ? "question" : goes } };
}

/** What runs already cannot be taken back: it goes on, and has nobody to ask. */
function dropped(state: PressState, press: Press): PressState {
  if (press.at !== "sending") return { ...state, press: null };
  return press.left ? state : { ...state, press: { ...press, left: true } };
}

function answered(press: Press, event: Extract<PressEvent, { type: "fee" | "worse" | "end" }>): Press | null {
  if (event.type === "end" || press.left) return null;
  if (event.type === "worse") return { ...press, minOut: 0n, maxFeeMist: null, at: "question" };
  return { ...press, maxFeeMist: event.maxFeeMist, at: "question" };
}
