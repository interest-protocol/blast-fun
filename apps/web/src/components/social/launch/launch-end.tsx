import type { ReactNode } from "react";

import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import type { ActionBlock, MainActionProps } from "#web/components/blast-ui/kit/MainAction.tsx";
import type { FormFact, TransactionFormProps } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import { launchBlocks, launchWait, paymentDetail } from "./launch-action";
import type { Form } from "./launch-form-model";
import type { LaunchPayment } from "./launch-payment";
import { launchStore, showLaunchNotices, type LaunchState } from "./launch-store";
import styles from "./launch-card.module.css";

export function launchVerb(state: LaunchState): string {
  if (state.stored?.payment_state === "waiting") return "Check payment";
  if (state.publishing) return "Resume launch";
  if (state.missingCreatorX) return "Retry launch";
  return state.draft.symbol ? `Launch $${state.draft.symbol}` : "Launch";
}

/** Launch stays in view while the page scrolls, above the bar at the bottom, also while the form loads. */
export function launchPageDock(end: ReactNode): ReactNode {
  return <div className={styles.dock} data-toast-clear="">{end}</div>;
}

type LaunchEnd = Pick<TransactionFormProps, "facts" | "error"> & Readonly<{ action: Omit<MainActionProps, "onPress"> & Partial<Pick<MainActionProps, "onPress">> }>;

/** A launch past its payment: refunded, live, or waiting for the wallet that began it. Null while it can still be paid. */
function settledLaunch(state: LaunchState, payment: LaunchPayment): LaunchEnd | null {
  const stage = state.stored?.payment_state;
  if (stage === "refunding" || stage === "refunded") {
    const back = stage === "refunded";
    return {
      facts: [{ label: "Publishing", value: "Failed", tone: "down" }, { label: "Publishing fee", value: back ? "Refunded" : "Refund on its way" }],
      action: { verb: "Launch", block: back ? { reason: "Start a new draft to launch", goTo: showLaunchNotices } : { reason: "Refund on its way" } },
    };
  }
  if (payment.wrongWallet) return { facts: [], action: { verb: "Resume launch", block: { reason: "Switch to the original launching wallet", tone: "wrong" } } };
  if (state.receiptError && state.publishing) return { facts: [], error: state.receiptError, action: { verb: "Retry progress", onPress: () => launchStore.set({ receiptError: null }) } };
  if (payment.finish) return { facts: [{ label: "Your coin", value: "Live" }, { label: "Left to save", value: "Banner and links" }], action: { verb: "Finish saving" } };
  return null;
}

/** On the page nothing is in the way. */
function runNow(then: () => void): void {
  then();
}

/** What stands under the form, on the page and in its review: the facts, whether it can go, and why not. `leave` closes the sheet that is in the way first. */
export function useLaunchEnd({ state, issues }: Pick<Form, "state" | "issues">, payment: LaunchPayment, facts: readonly FormFact[], verb: string, leave: (then: () => void) => void = runNow): LaunchEnd {
  const run = useShellActions();
  const { amountsHidden } = useShellPrefs();
  const settled = settledLaunch(state, payment);
  if (settled) return settled;
  const { block, next } = launchBlocks(state, payment, issues, { deposit: () => leave(() => run("openDeposit")), amountsHidden });
  const ready = payment.eligible && !state.sheetOpen;
  return {
    facts: [
      ...facts,
      ...(state.receipt?.unconfirmed && !state.sheetOpen ? [{ label: "Last press", value: <KitButton size="sm" variant="text" onClick={() => launchStore.set({ receipt: undefined })}>Check launch progress</KitButton> }] : []),
      ...(next ? [{ label: "Then", value: <NextBlock block={next} />, tone: "warn" as const }] : []),
    ],
    error: paymentDetail(payment, amountsHidden),
    action: { verb, block, waiting: !ready && launchWait(state, payment, issues), working: payment.busy ? "Launching…" : null },
  };
}

/** The second thing a launch still needs, once the button's own is done. */
function NextBlock({ block: { reason, goTo } }: Readonly<{ block: ActionBlock }>) {
  return goTo ? <KitButton onClick={goTo} size="sm" variant="text" wrap>{reason}</KitButton> : <>{reason}</>;
}
