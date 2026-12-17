import { useId, type MouseEvent } from "react";

import { Button, ButtonLink } from "#web/components/blast-ui/Button.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { uiSlots } from "#web/components/blast-ui/control-classes.ts";

import styles from "./AgentSignView.module.css";

/** What the agent asks Main to sign: the SUI amount as text, or the strategy as `module::Name`. */
export type AgentSignAction =
  | Readonly<{ kind: "withdraw"; amountText: string }>
  | Readonly<{ kind: "revoke"; venue: string; quote: string }>;

/** Where the page stands; `reason` names the one thing that blocks the press. */
export type AgentSignState =
  | Readonly<{ kind: "signed-out" | "session" }>
  | Readonly<{ kind: "review"; reason: string | null; retry?: () => void }>
  | Readonly<{ kind: "signing" }>
  | Readonly<{ kind: "error"; message: string }>
  | Readonly<{ kind: "done"; executed: "success" | "failure" | "unknown"; explorer: string }>;

const DONE_TITLE = {
  success: "Successful",
  failure: "Sui ran it and it failed",
  unknown: "Sui hasn’t shown it yet",
} as const;

/** Why the press is blocked, one line each; shared by the page and its examples. */
export const AGENT_SIGN_REASONS = {
  checking: "Checking Sui.",
  wallet: "Waiting for your wallet.",
  noWallet: "No active wallet. Pick one in the account menu.",
  privy: "Use your Blast wallet here. Other wallets can’t sign for the AI wallet yet.",
  read: "Couldn’t check your wallet and Sui.",
  aiRead: "Couldn’t check your AI wallet.",
  noAi: "This account has no AI wallet.",
  account: "This link is for another Blast account.",
  stale: "This link has expired. Ask the agent again.",
  vault: "This vault isn’t owned by the AI wallet.",
  alias: "Your active wallet can’t sign for this AI wallet.",
} as const;

/**
 * The Blast agent's vault action for the owner's Main wallet to sign: what
 * moves, from which AI wallet, at what gas, and one primary action whose
 * reason line names what blocks it.
 */
export function AgentSignView({
  action,
  sender,
  gasText,
  state,
  signInHref,
  onSignIn,
  onApprove,
}: Readonly<{
  action: AgentSignAction;
  sender: string;
  gasText: string;
  state: AgentSignState;
  signInHref: string;
  onSignIn?: (event: MouseEvent) => void;
  onApprove?: () => void;
}>) {
  const title = action.kind === "withdraw" ? "Withdraw from your sniper" : "Revoke a sniper strategy";
  const reasonId = useId();
  const verb = action.kind === "withdraw" ? `Withdraw ${action.amountText}\u00a0SUI` : "Revoke strategy";
  return <>
    <PageHeader title={title} />
    <section className={uiSlots.card} aria-label="What you’re signing">
      <dl className={styles.facts}>
        {action.kind === "withdraw"
          ? <><dt>Amount</dt><dd className={styles.hero}>{action.amountText}{"\u00a0"}SUI</dd></>
          : <><dt>Strategy</dt><dd className={styles.hero}>{action.venue}</dd><dt>Buys with</dt><dd>{action.quote}</dd></>}
        <dt>{action.kind === "withdraw" ? "To" : "Vault owner"}</dt>
        <dd><CopyAddress label="AI wallet" copyLabel="Copy AI wallet address" value={sender} /></dd>
        <dt>Gas</dt>
        <dd>Up to {gasText}{"\u00a0"}SUI, from the AI wallet</dd>
      </dl>
    </section>
    {state.kind === "done" ? (
      <EmptyState
        title={DONE_TITLE[state.executed]}
        role={state.executed === "success" ? undefined : "alert"}
        action={<ButtonLink href={state.explorer} target="_blank" rel="noreferrer" variant="secondary">View transaction</ButtonLink>}
      />
    ) : (
      <div className={styles.action}>
        {state.kind === "signed-out" ? (
          <ButtonLink href={signInHref} onClick={onSignIn} variant="primary">Sign in</ButtonLink>
        ) : (
          <Button
            variant="primary"
            disabled={state.kind === "session" || (state.kind === "review" && state.reason !== null)}
            aria-busy={state.kind === "session" || undefined}
            loading={state.kind === "signing"}
            loadingLabel="Waiting for your wallet"
            aria-describedby={state.kind === "review" && state.reason ? reasonId : undefined}
            onClick={onApprove}
          >
            {verb}
          </Button>
        )}
        {state.kind === "review" && state.reason ? <p id={reasonId} className={styles.reason}>{state.reason}</p> : null}
        {state.kind === "review" && state.retry ? <Button variant="ghost" onClick={state.retry}>Try again</Button> : null}
        {state.kind === "error" ? <p role="alert" className={styles.error}><DiagnosticText message={state.message} /></p> : null}
      </div>
    )}
  </>;
}
