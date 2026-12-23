import { launchFigures, pct, sumBps } from "@blast/core/modules/social/launch/model.ts";
import { groupedExact } from "@blast/core/lib/exact-amount.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { LAUNCH_PUBLISH_STEPS } from "@blast/core/web/contracts/launch.ts";

import { paymentAmounts, paymentNumber, requiredBalance } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import { LaunchUnit } from "#web/components/blast-ui/blocks/launch/LaunchUnit.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import { poolOpensAtGraduation, poolPriceDifference } from "./launch-format";
import { legTitle, routedLegText } from "./launch-pay-plan";
import type { LaunchPayment } from "./launch-payment";
import { selectedPostQuantum, type LaunchState } from "./launch-store";

const STAYS = "Stays in your wallet";

/** How the price moves when trading leaves the curve for the pool. Lower means the last curve buyers paid more. */
function poolPrice({ draft, rules }: LaunchState): FormFact {
  const figures = rules && launchFigures(draft, rules);
  if (!figures) return { label: "Pool price", value: NO_VALUE };
  const { poolAtCurveSupply: pool, terminal } = figures;
  const lower = pool < terminal && !poolOpensAtGraduation(pool, terminal);
  return { label: "Pool price", value: poolPriceDifference(pool, terminal), ...(lower && { tone: "warn" as const }) };
}

/** What the pool opens at, what the wallet needs for this launch, and what it holds. The review sheet has the rest. */
export function launchBalanceFacts(state: LaunchState, payment: LaunchPayment, amountsHidden: boolean): FormFact[] {
  return [
    poolPrice(state),
    { label: "Required balance", value: requiredBalance(payment), total: true },
    { label: "Available", value: available(payment, amountsHidden) },
  ];
}

/** What a launch costs and gives away, before anything is signed. */
export function launchTerms(state: LaunchState, payment: LaunchPayment): FormFact[] {
  const { costs } = payment;
  const { number, hasBuy } = paymentAmounts(costs);
  const quantum = selectedPostQuantum(state);
  const team = sumBps(state.draft.recipients);
  const atSigning = Boolean(quantum || costs?.minimum);
  const paid = state.stored?.payment_state === "paid";
  const swaps = payment.routed?.routes ?? [];
  const gas = payment.restoring ? null : costs?.gas;
  return [
    poolPrice(state),
    { label: "First buy", value: costs && hasBuy ? <>{groupedExact({ n: costs.buy, scale: costs.quote.decimals }, costs.quote.decimals)} <LaunchUnit symbol={costs.quote.symbol} /></> : "None" },
    ...(team > 0 ? [{ label: "Team wallets", value: `${state.draft.recipients.length} · ${pct(team)}` }] : []),
    { label: quantum && !paid ? "Launch fee" : "Creation fee", value: number(costs?.fee) },
    ...upfrontFee(state),
    { label: atSigning ? "Network gas" : "Gas reserve", value: atSigning ? "At signing" : number(gas) },
    ...swaps.map((route) => ({ label: `${legTitle(route.leg)} swap`, value: routedLegText(route) })),
    { label: "Required balance", value: requiredBalance(payment), total: true },
    // Right above the button that does it.
    { label: "After launch", value: "Curve and pool locked" },
  ];
}

/** Few need these: what is only held back, and who signs. */
export function launchFinePrint(state: LaunchState, payment: LaunchPayment, amountsHidden: boolean): FormFact[] {
  const atSigning = Boolean(selectedPostQuantum(state) || payment.costs?.minimum);
  // The post-quantum path pays in place of publishing, and signs nothing for it once that is paid.
  const signatures = LAUNCH_PUBLISH_STEPS.length - (selectedPostQuantum(state) && state.stored?.payment_state === "paid" ? 1 : 0);
  return [
    { label: "Available", value: available(payment, amountsHidden) },
    ...(atSigning ? [] : [{ label: "Unused gas", value: STAYS }]),
    ...(payment.routed?.routes.length ? [{ label: "Swap change", value: STAYS }] : []),
    { label: "You sign", value: `Up to ${signatures} times` },
    ...(state.selfAddress ? [{ label: "Publishing wallet", value: <CopyAddress copyLabel="Copy publishing wallet address" inline value={state.selfAddress} /> }] : []),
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
