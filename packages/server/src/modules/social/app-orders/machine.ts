import type { AppOrderState, AppSide, AppStepKind, AppStepState, AppStopReason } from "@blast/core/modules/social/contracts/app-orders.ts";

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
  | Readonly<{ type: "landed" }>
  | Readonly<{ type: "arrived" }>
  | Readonly<{ type: "refunded" }>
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
    case "landed": return { ...step, state: isMove ? "moving" : "done" };
    case "arrived": return isMove ? { ...step, state: "done" } : null;
    case "refunded": return isMove ? { ...step, state: "returned", reason: "bridge_refund" } : null;
    case "rejected": return { ...step, state: "failed", reason: event.reason };
  }
}

export type OrderStatus = Readonly<{ state: AppOrderState; final: boolean; reason: AppStopReason | null; canRetry: boolean }>;

const RUNNING = { move: "bridging", buy: "buying", sell: "selling", send: "sending" } as const satisfies Record<AppStepKind, AppOrderState>;
const DONE = { buy: "bought", sell: "sold", withdraw: "sent" } as const satisfies Record<AppSide, AppOrderState>;
const STOPPED = { move: "not_bridged", buy: "not_bought", sell: "not_sold", send: "not_sent" } as const satisfies Record<AppStepKind, AppOrderState>;

/** Each step's newest attempt, in order. */
export function currentSteps<Step extends StepProgress>(steps: readonly Step[]): readonly Step[] {
  const newest = new Map<number, Step>();
  for (const step of steps) if ((newest.get(step.step)?.attempt ?? 0) < step.attempt) newest.set(step.step, step);
  return [...newest.values()].sort((a, b) => a.step - b.step);
}

/** What the app shows. Derived from the steps alone, so an order can never say something else than its steps. */
export function orderStatus(side: AppSide, steps: readonly StepProgress[]): OrderStatus {
  const current = currentSteps(steps);
  const at = current.findIndex((step) => step.state !== "done");
  const open = (state: AppOrderState): OrderStatus => ({ state, final: false, reason: null, canRetry: false });
  if (at === -1) return { state: DONE[side], final: true, reason: null, canRetry: false };
  const step = current[at]!;
  const moved = at > 0;
  switch (step.state) {
    // The money arrived and the next transaction is being built.
    case "waiting": return open(moved ? "bridging" : "approve");
    case "approve": return open("approve");
    case "checking": return open("checking");
    case "sent":
    case "moving": return open(RUNNING[step.kind]);
    case "returned": return { state: moved ? "stopped_halfway" : "returned", final: true, reason: step.reason, canRetry: false };
    case "failed":
    case "cancelled": {
      const reason = step.reason ?? (moved ? "not_approved" : null);
      if (!moved) return { state: step.state === "cancelled" ? "cancelled" : STOPPED[step.kind], final: true, reason, canRetry: false };
      return step.kind === "move"
        ? { state: "stopped_halfway", final: true, reason, canRetry: false }
        : { state: "bridged_not_bought", final: true, reason, canRetry: true };
    }
    case "done": throw new Error("unreachable");
  }
}
