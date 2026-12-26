import clsx from "clsx";
import { useId, type MouseEvent } from "react";

import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { CheckIcon } from "#web/components/blast-ui/Icons.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { uiSlots } from "#web/components/blast-ui/control-classes.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";

import styles from "./AgentSignView.module.css";

/** What the agent asks Main to sign: the SUI amount as text, or the strategy as `module::Name`. */
export type AgentSignAction =
  | Readonly<{ op: "withdraw"; amountText: string }>
  | Readonly<{ op: "revoke"; venue: string; quote: string }>;

/** Where the page stands; `reason` names the one thing that blocks the press. */
export type AgentSignStep =
  | Readonly<{ phase: "signed-out" | "session" | "signing" }>
  | Readonly<{ phase: "review"; reason: string | null; retry?: () => void }>
  | Readonly<{ phase: "error"; message: string }>
  | Readonly<{ phase: "done"; executed: "success" | "failure" | "unknown"; explorer: string | null }>;

const DONE_TITLE = {
  success: "Successful",
  failure: "It failed on Sui",
  unknown: "Sui hasn’t shown it yet",
} as const;

type Props = Readonly<{
  action: AgentSignAction;
  sender: string;
  gasText: string;
  step: AgentSignStep;
  signInHref: string;
  onSignIn?: (event: MouseEvent) => void;
  onApprove?: () => void;
}>;

/**
 * The Blast agent's vault action for the owner's Main wallet to sign: what
 * moves, from which AI wallet, at what gas, and one primary action whose
 * reason line names what blocks it.
 */
export function AgentSignView(props: Props) {
  const { action, step } = props;
  return <div className={styles.page}>
    <PageHeader title={action.op === "withdraw" ? "Withdraw from your sniper" : "Revoke a sniper strategy"} />
    <section className={clsx(uiSlots.card, styles.card)} aria-label="What you’re signing">
      <AgentSignFacts action={action} sender={props.sender} gasText={props.gasText} />
      {step.phase === "done" ? <AgentSignDone step={step} /> : <AgentSignAct {...props} />}
    </section>
  </div>;
}

function AgentSignFacts({ action, sender, gasText }: Pick<Props, "action" | "sender" | "gasText">) {
  return <dl className={styles.facts}>
    {action.op === "withdraw"
      ? <div className={styles.hero}><dt>Amount</dt><dd>{action.amountText}{"\u00a0"}SUI</dd></div>
      : <><div className={styles.hero}><dt>Strategy</dt><dd>{action.venue}</dd></div><div><dt>Buys with</dt><dd>{action.quote}</dd></div></>}
    <div>
      <dt>{action.op === "withdraw" ? "To" : "Vault owner"}</dt>
      <dd><CopyAddress label="AI wallet" copyLabel="Copy AI wallet address" value={sender} /></dd>
    </div>
    <div><dt>Network fee, from the AI wallet</dt><dd>Up to {gasText}{"\u00a0"}SUI</dd></div>
  </dl>;
}

function AgentSignDone({ step }: Readonly<{ step: Extract<AgentSignStep, { phase: "done" }> }>) {
  return <EmptyState
    icon={step.executed === "success" ? <CheckIcon size={20} /> : undefined}
    title={DONE_TITLE[step.executed]}
    role={step.executed === "success" ? undefined : "alert"}
    action={step.explorer ? <KitButtonLink href={step.explorer} target="_blank" rel="noreferrer">View transaction</KitButtonLink> : undefined}
  >{step.executed === "failure" ? "The network fee was spent." : null}</EmptyState>;
}

function AgentSignAct({ action, step, signInHref, onSignIn, onApprove }: Props) {
  const reasonId = useId();
  const reason = step.phase === "review" ? step.reason : null;
  const retry = step.phase === "review" ? step.retry : undefined;
  if (step.phase === "signed-out") {
    return <div className={styles.action}><KitButtonLink href={signInHref} onClick={onSignIn} variant="primary">Sign in</KitButtonLink></div>;
  }
  return <div className={styles.action}>
    <KitButton
      variant="primary"
      disabled={step.phase === "session" || reason !== null}
      loading={step.phase === "signing" || step.phase === "session"}
      loadingLabel={step.phase === "session" ? "Starting your session" : "Waiting for your wallet"}
      aria-describedby={reason ? reasonId : undefined}
      onClick={onApprove}
    >
      {action.op === "withdraw" ? `Withdraw ${action.amountText}\u00a0SUI` : "Revoke strategy"}
    </KitButton>
    {reason ? <p id={reasonId} className={styles.reason}>{reason}</p> : null}
    {retry ? <KitButton size="sm" onClick={retry}>Try again</KitButton> : null}
    {step.phase === "error" ? <p role="alert" className={styles.error}><DiagnosticText message={step.message} /></p> : null}
  </div>;
}
