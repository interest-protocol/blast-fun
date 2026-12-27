import type { AppOrder, AppOrderStep } from "@blast/core/modules/social/contracts/app-orders.ts";

import { shownAmount, usdText } from "./amounts.ts";
import { currentSteps, orderStatus } from "./machine.ts";
import type { OrderRow, StepRow } from "./store.ts";

/** Longer than this is `slow` for a move, and any order is read less often: the app says that we are still looking. */
const SLOW_MS = 60_000;
const NEXT_READ_MS = 1_000;
const NEXT_READ_LATER_MS = 15_000;

export function orderView(order: OrderRow, now: number): AppOrder {
  const steps = currentSteps(order.steps);
  const status = orderStatus(order.side, steps);
  const last = steps.at(-1)!;
  const { fees } = last.accepted ?? order.terms.accepted;
  const { asset, multiplier } = order.terms;
  const current = steps.find((step) => step.state !== "done") ?? null;
  const done = status.final && current === null;
  const waiting = current?.state === "approve" ? current : null;

  return {
    order_id: order.orderId,
    side: order.side,
    state: status.state,
    final: status.final,
    reason: status.reason,
    can_retry: status.canRetry,
    asset,
    spend_usd: order.terms.spendUsd,
    accepted: order.terms.accepted,
    received: done && last.receivedAtoms !== null && order.side !== "withdraw"
      ? order.side === "sell"
        ? { asset_id: asset.asset_id, atoms: null, decimals: null, shown_amount: null, usd: usdText(last.receivedAtoms) }
        : { asset_id: asset.asset_id, atoms: last.receivedAtoms.toString(), decimals: asset.decimals, shown_amount: shownAmount(last.receivedAtoms, asset.decimals, multiplier), usd: null }
      : null,
    fees_paid: done ? { blast_usd: fees.blast.usd, moving_usd: usdText(movingFee(steps)), network_usd: fees.network.usd, launchpad_usd: fees.launchpad?.usd ?? null, creator_usd: fees.creator?.usd ?? null } : null,
    // Filled once the app's holdings keep what a coin cost.
    profit_usd: null,
    market_cap_usd: null,
    dollars_now: dollarsNow(order, current),
    steps: steps.map((step) => stepView(step, now)),
    to_approve: waiting && {
      ...waiting.built!.payload,
      step: waiting.step,
      attempt: waiting.attempt,
      approve_by_ms: waiting.approveByMs!,
      wallet_id: waiting.ask.walletId,
      amounts: {
        pay: { asset_id: waiting.built!.pay.assetId, atoms: waiting.built!.pay.atoms.toString() },
        receive: { asset_id: waiting.built!.receive.assetId, min_atoms: waiting.built!.receive.minAtoms.toString(), to: waiting.built!.receive.to, promised: waiting.built!.receive.promised },
      },
    },
    checking_until_ms: current?.state === "checking" ? current.built!.settledByMs ?? null : null,
    next_read_ms: current?.approvedAtMs != null && now - current.approvedAtMs > SLOW_MS ? NEXT_READ_LATER_MS : NEXT_READ_MS,
    created_at_ms: order.createdAtMs,
    updated_at_ms: order.updatedAtMs,
  };
}

function stepView(step: StepRow, now: number): AppOrderStep {
  const base = { step: step.step, attempt: step.attempt, state: step.state, transaction_id: step.transactionId };
  if (step.kind !== "move") return { ...base, kind: step.kind, chain: step.chain, accepted: step.accepted };
  return {
    ...base,
    kind: "move",
    from_chain: step.chain,
    to_chain: step.toChain!,
    usd: usdText(step.payAtoms),
    arrived_usd: step.state === "done" && step.receivedAtoms !== null ? usdText(step.receivedAtoms) : null,
    slow: step.state !== "done" && step.approvedAtMs !== null && now - step.approvedAtMs > SLOW_MS,
  };
}

/** What the moves really cost: what left the first chain less what arrived on the last. */
function movingFee(steps: readonly StepRow[]): bigint {
  const moves = steps.filter((step) => step.kind === "move");
  const arrived = moves.at(-1)?.receivedAtoms;
  return moves.length > 0 && arrived != null && arrived < moves[0]!.payAtoms ? moves[0]!.payAtoms - arrived : 0n;
}

/** Where a buy's dollars are. Null when they are on their way, spent or not known. */
function dollarsNow(order: OrderRow, current: StepRow | null): AppOrder["dollars_now"] {
  if (order.side !== "buy" || current === null) return null;
  if (current.state === "returned") return { chain: current.chain, usd: usdText(current.receivedAtoms!) };
  if (current.signed !== null && current.state !== "failed") return null;
  return { chain: current.chain, usd: usdText(current.payAtoms) };
}
