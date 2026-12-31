import type { TradeSettlement } from "./trade-kit.ts";

/**
 * One press of a trade form, from the button to its end. It holds all the trader agreed to, so an answer never
 * outlives the trade it was given for: until it runs, any change of the trade drops it whole.
 */
export type Press = Readonly<{
  id: number;
  /** The trade it is about, whole: wallet, coins, amount as typed, slippage and whatever else the form asks. */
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

/** A trade that may have gone through. Only its own result clears it. */
export type SentPress = Readonly<{
  id: number;
  trade: PressedTrade;
  /** The form waited long enough: it is free again, and asks before the same side of the same coin. */
  late: boolean;
  recheck: () => Promise<TradeSettlement>;
}>;

export type PressedTrade = Readonly<{ wallet: string | null; coin: string; side: "buy" | "sell" }>;

export type PressState = Readonly<{ presses: number; press: Press | null; sent: readonly SentPress[] }>;

export const NO_PRESS: PressState = { presses: 0, press: null, sent: [] };

export type PressEvent =
  /** `confirms`: the button shows the exact price, and this accepts it. */
  | Readonly<{ type: "press"; terms: string; trade: PressedTrade; minOut: bigint; warning: string | null; confirms: boolean }>
  /** What the form is about now; null while it is closed. */
  | Readonly<{ type: "shown"; terms: string | null }>
  /** An edit, or another order type. */
  | Readonly<{ type: "drop" }>
  | Readonly<{ type: "send"; id: number; terms: string }>
  /** Blast cannot pay, and nothing was sent. */
  | Readonly<{ type: "fee"; id: number; maxFeeMist: string }>
  /** It ended: filled, or nothing of it is on its way. */
  | Readonly<{ type: "end"; id: number }>
  /** Nobody can say yet how it ended. */
  | Readonly<{ type: "sent"; id: number; trade: PressedTrade; recheck: SentPress["recheck"] }>
  | Readonly<{ type: "late"; id: number }>
  | Readonly<{ type: "settled"; id: number }>;

/** A trade runs, or may still go through and the form waits for it: nothing new starts. */
export const isHeld = ({ press, sent }: PressState): boolean => press?.at === "sending" || sent.some(({ late }) => !late);

/** The trades of this wallet and coin that may still go through. */
export const openTrades = ({ sent }: PressState, { wallet, coin }: PressedTrade) => sent.filter(({ trade }) => trade.wallet === wallet && trade.coin === coin);

/** Another one of this side could be the second. */
export const mayBeSecond = (state: PressState, trade: PressedTrade): boolean => openTrades(state, trade).some(({ trade: { side } }) => side === trade.side);

export function pressStep(state: PressState, event: PressEvent): PressState {
  const { press, sent } = state;
  switch (event.type) {
    case "press": return isHeld(state) ? state : pressed(state, event);
    case "shown": return press === null || press.terms === event.terms ? state : dropped(state, press);
    case "drop": return press === null ? state : dropped(state, press);
    case "send": return press?.at === "pricing" && press.id === event.id && press.terms === event.terms && !isHeld(state) ? { ...state, press: { ...press, at: "sending" } } : state;
    case "late": return { ...state, sent: sent.map((one) => one.id === event.id ? { ...one, late: true } : one) };
    case "settled": return { ...state, sent: sent.filter(({ id }) => id !== event.id) };
    default: return press?.at === "sending" && press.id === event.id ? answered(state, press, event) : state;
  }
}

function pressed(state: PressState, { terms, trade, minOut, warning, confirms }: Extract<PressEvent, { type: "press" }>): PressState {
  const here = state.press?.terms === terms ? state.press : null;
  if (here?.at === "pricing") return confirms ? { ...state, press: { ...here, minOut, at: "sending" } } : state;
  const id = state.presses + 1;
  // The answer to a question keeps what the question was about: the fee, and never less than was agreed to.
  const least = here !== null && here.minOut > minOut ? here.minOut : minOut;
  const at = here === null && mayBeSecond(state, trade) ? "question" : "pricing";
  return { ...state, presses: id, press: { id, terms, warning, minOut: least, maxFeeMist: here?.maxFeeMist ?? null, at } };
}

/** What runs already cannot be taken back: it goes on, and has nobody to ask. */
function dropped(state: PressState, press: Press): PressState {
  if (press.at !== "sending") return { ...state, press: null };
  return press.left ? state : { ...state, press: { ...press, left: true } };
}

function answered(state: PressState, press: Press, event: Extract<PressEvent, { type: "fee" | "end" | "sent" }>): PressState {
  if (event.type === "sent") return { ...state, press: null, sent: [...state.sent, { id: event.id, trade: event.trade, late: false, recheck: event.recheck }] };
  if (event.type === "end" || press.left) return { ...state, press: null };
  return { ...state, press: { ...press, maxFeeMist: event.maxFeeMist, at: "question" } };
}
