import { isPerpSide, isPerpStep, type AppOrderState, type AppSide, type AppStepKind, type AppStepState, type AppStopReason } from "@blast/core/modules/social/contracts/app-orders.ts";
import type { AppPerpSide, AppPerpStepKind } from "@blast/core/modules/social/contracts/app-perps.ts";

/** One attempt at one step. A new attempt is a new row, so an old one keeps its transaction for good. */
export type StepProgress = Readonly<{ step: number; attempt: number; kind: AppStepKind; state: AppStepState; reason: AppStopReason | null }>;

export type StepEvent =
  /** A transaction is ready to sign. Again, with new bytes, only while nobody signed the old ones. */
  | Readonly<{ type: "built" }>
  /** Nobody can use its bytes any more. The next look builds new ones. */
  | Readonly<{ type: "outdated" }>
  /** The server will not build it. */
  | Readonly<{ type: "refused"; reason: AppStopReason }>
  /** Nobody signed in time. */
  | Readonly<{ type: "unsigned" }>
  | Readonly<{ type: "cancelled" }>
  /** The person's approval is on record. From here on only the chain can end the step. */
  | Readonly<{ type: "approved" }>
  /** No chain can say yet whether it ran. */
  | Readonly<{ type: "unknown" }>
  /** `later`: somebody else finishes it, a bridge or a venue. */
  | Readonly<{ type: "landed"; later: boolean }>
  | Readonly<{ type: "arrived" }>
  | Readonly<{ type: "refunded" }>
  /** The venue filled the request, or ended it without a fill. */
  | Readonly<{ type: "filled" }>
  | Readonly<{ type: "unfilled"; reason: "venue_expired" | "taken_back" }>
  /** The chain ran and refused it, or it is proven that it never ran and never can. */
  | Readonly<{ type: "rejected"; reason: "failed_on_chain" | "expired" }>;

const FROM: Readonly<Record<StepEvent["type"], readonly AppStepState[]>> = {
  built: ["waiting", "approve"],
  outdated: ["approve"],
  refused: ["waiting", "approve"],
  unsigned: ["waiting", "approve"],
  cancelled: ["waiting", "approve"],
  approved: ["approve"],
  unknown: ["sent", "checking"],
  landed: ["sent", "checking"],
  // A bridge can report the arrival before we read the chain it left.
  arrived: ["sent", "checking", "moving"],
  refunded: ["sent", "checking", "moving"],
  filled: ["moving"],
  unfilled: ["moving"],
  rejected: ["sent", "checking"],
};

/** The step after `event`, or null when the event cannot happen in its state: a late or repeated one changes nothing. */
export function nextStep<Step extends StepProgress>(step: Step, event: StepEvent): Step | null {
  if (!FROM[event.type].includes(step.state)) return null;
  const isMove = step.kind === "move";
  switch (event.type) {
    case "built": return { ...step, state: "approve" };
    case "outdated": return { ...step, state: "waiting" };
    case "refused": return { ...step, state: "failed", reason: event.reason };
    case "unsigned": return { ...step, state: "failed", reason: "not_approved" };
    case "cancelled": return { ...step, state: "cancelled" };
    case "approved": return { ...step, state: "sent" };
    case "unknown": return { ...step, state: "checking" };
    case "landed": return { ...step, state: event.later ? "moving" : "done" };
    case "arrived": return isMove ? { ...step, state: "done" } : null;
    case "refunded": return isMove ? { ...step, state: "returned", reason: "bridge_refund" } : null;
    case "filled": return step.kind === "perp_trade" ? { ...step, state: "done" } : null;
    case "unfilled": return step.kind === "perp_trade" ? { ...step, state: "failed", reason: event.reason } : null;
    case "rejected": return { ...step, state: "failed", reason: event.reason };
  }
}

export type OrderStatus = Readonly<{ state: AppOrderState; final: boolean; reason: AppStopReason | null; canRetry: boolean }>;

const RUNNING = { move: "bridging", buy: "buying", sell: "selling", send: "sending" } as const satisfies Record<Exclude<AppStepKind, AppPerpStepKind>, AppOrderState>;
const DONE = { buy: "bought", sell: "sold", withdraw: "sent" } as const satisfies Record<Exclude<AppSide, AppPerpSide>, AppOrderState>;
const STOPPED = { move: "not_bridged", buy: "not_bought", sell: "not_sold", send: "not_sent" } as const satisfies Record<Exclude<AppStepKind, AppPerpStepKind>, AppOrderState>;
type PerpWords = Readonly<{ running: AppOrderState; done: AppOrderState; stopped: AppOrderState }>;
const CHANGED: PerpWords = { running: "filling", done: "changed", stopped: "not_changed" };
const PERPS: Readonly<Record<AppPerpSide, PerpWords>> = {
  perp_open: { running: "filling", done: "opened", stopped: "not_opened" }, perp_close: { running: "filling", done: "closed", stopped: "not_closed" },
  perp_flip: { running: "filling", done: "flipped", stopped: "not_flipped" }, perp_increase: CHANGED, perp_add_margin: CHANGED, perp_remove_margin: CHANGED, perp_stop: CHANGED, perp_leverage: CHANGED,
  perp_limit: { running: "placing", done: "placed", stopped: "not_placed" }, perp_unwait: { running: "removing", done: "removed", stopped: "not_removed" },
  perp_withdraw: { running: "sending", done: "sent", stopped: "not_sent" },
};
const ENDED: readonly AppStepState[] = ["done", "failed", "cancelled", "returned"];
export const hasEnded = ({ state }: Pick<StepProgress, "state">) => ENDED.includes(state);

/** Each step's newest attempt, in order. */
export function currentSteps<Step extends StepProgress>(steps: readonly Step[]): readonly Step[] {
  const newest = new Map<number, Step>();
  for (const step of steps) if ((newest.get(step.step)?.attempt ?? 0) < step.attempt) newest.set(step.step, step);
  return [...newest.values()].sort((a, b) => a.step - b.step);
}

/** The step that something can happen to now: the first that is not done. A person who takes a request back acts beside it. */
export function stepNow<Step extends StepProgress>(steps: readonly Step[]): Step | null {
  // A take-back that ended holds nothing up, however it ended.
  const current = currentSteps(steps).filter((step) => step.kind !== "perp_take_back" || !hasEnded(step));
  const step = current.find(({ state }) => state !== "done") ?? null;
  return step?.kind === "perp_trade" && step.state === "moving" ? current.find((other) => other.kind === "perp_take_back" && !hasEnded(other)) ?? step : step;
}

/** The trade decides. What the person does beside it or after it never turns a filled trade into a failed one. */
function perpStatus(side: AppPerpSide, [trade, ...others]: readonly StepProgress[]): OrderStatus {
  const words = PERPS[side];
  const as = (state: AppOrderState, final = false, reason: AppStopReason | null = null): OrderStatus => ({ state, final, reason, canRetry: false });
  switch (trade!.state) {
    case "waiting":
    case "approve": return as("approve");
    case "checking": return as("checking");
    case "sent":
    case "moving": return as(words.running);
    case "cancelled": return as("cancelled", true);
    case "failed":
    case "returned": return as(words.stopped, true, trade!.reason);
    case "done": {
      const back = others.find(({ kind }) => kind === "perp_return");
      if (!back || hasEnded(back)) return as(words.done, true);
      return as(back.state === "approve" || back.state === "checking" ? back.state : "returning");
    }
  }
}

/** The dollars left their first chain, and what should have come next didn't. */
const stoppedOnTheWay = ({ kind, reason }: StepProgress): OrderStatus =>
  ({ state: kind === "move" ? "stopped_halfway" : "bridged_not_bought", final: true, reason: reason ?? "not_approved", canRetry: kind !== "move" });

/** What the app shows. Derived from the steps alone, so an order can never say something else than its steps. */
export function orderStatus(side: AppSide, steps: readonly StepProgress[]): OrderStatus {
  const current = currentSteps(steps);
  if (isPerpSide(side)) return perpStatus(side, current);
  const at = current.findIndex((step) => step.state !== "done");
  const open = (state: AppOrderState): OrderStatus => ({ state, final: false, reason: null, canRetry: false });
  if (at === -1) return { state: DONE[side], final: true, reason: null, canRetry: false };
  const step = current[at]!;
  if (isPerpStep(step.kind)) throw new Error("A perps step belongs to a perps order.");
  const { kind } = step;
  const moved = at > 0;
  switch (step.state) {
    // The money arrived and the next transaction is being built.
    case "waiting": return open(moved ? "bridging" : "approve");
    case "approve": return open("approve");
    case "checking": return open("checking");
    case "sent":
    case "moving": return open(RUNNING[kind]);
    case "returned": return { state: moved ? "stopped_halfway" : "returned", final: true, reason: step.reason, canRetry: false };
    case "failed":
    case "cancelled": return moved ? stoppedOnTheWay(step) : { state: step.state === "cancelled" ? "cancelled" : STOPPED[kind], final: true, reason: step.reason, canRetry: false };
    case "done": throw new Error("unreachable");
  }
}
