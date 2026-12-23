import { launchCreatorFeeRecipient } from "@blast/core/modules/social/launch/model.ts";

import { paymentAmounts, paymentNumber, requiredBalance } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import { legTitle, routedLegText } from "./launch-pay-plan";
import type { LaunchPayment } from "./launch-payment";
import { selectedPostQuantum, type LaunchState } from "./launch-store";

const STAYS = "Stays in your wallet";

/** What a launch costs, what comes back, and what the creator has to know before the press. */
export function launchFacts(state: LaunchState, payment: LaunchPayment, amountsHidden: boolean): FormFact[] {
  const { costs } = payment;
  const { number, buyAmount, hasBuy } = paymentAmounts(costs);
  const quantum = selectedPostQuantum(state);
  const atSigning = Boolean(quantum || costs?.minimum);
  const paid = state.stored?.payment_state === "paid";
  const swaps = payment.routed?.routes ?? [];
  const gas = payment.restoring ? null : costs?.gas;
  return [
    { label: quantum && !paid ? "Launch fee" : "Creation fee", value: number(costs?.fee) },
    ...upfrontFee(state),
    { label: atSigning ? "Network gas" : "Gas reserve", value: atSigning ? "At signing" : number(gas) },
    ...(atSigning ? [] : [{ label: "Unused gas", value: STAYS }]),
    ...(costs && hasBuy ? [{ label: "First buy", value: buyAmount(costs.buy) }] : []),
    ...swaps.map((route) => ({ label: `${legTitle(route.leg)} swap`, value: routedLegText(route) })),
    ...(swaps.length > 0 ? [{ label: "Swap change", value: STAYS }] : []),
    { label: "Required balance", value: requiredBalance(payment), total: true },
    { label: "Available", value: available(payment, amountsHidden) },
    // Nobody else can claim them: signed in another way, the creator has another wallet.
    ...(launchCreatorFeeRecipient(state.draft).kind === "publishing_wallet" ? [{ label: "Claim fees with", value: "This wallet" }] : []),
  ];
}

function available({ costs, available: held, other }: LaunchPayment, amountsHidden: boolean) {
  if (amountsHidden) return "Hidden";
  const { number, buyAmount } = paymentAmounts(costs);
  return <>{number(held, 9, "SUI", true)}{costs?.separate && <> + {buyAmount(other, true)}</>}</>;
}

/** The post-quantum path's fee, paid before publishing and refunded if publishing fails. */
function upfrontFee(state: LaunchState): FormFact[] {
  const quantum = selectedPostQuantum(state);
  const stage = state.stored?.payment_state;
  if (!quantum || stage === "legacy") return [];
  if (stage === "paid") return [{ label: "Publishing fee", value: "Already paid" }];
  return [
    { label: "Paid first", value: `${paymentNumber(BigInt(quantum.fee_mist), 9)}\u00a0SUI` },
    { label: "If publishing fails", value: "Refunded" },
  ];
}
