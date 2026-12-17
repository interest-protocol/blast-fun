"use client";

import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { Button, ButtonLink } from "#web/components/blast-ui/Button.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { PrivyCoinSignerBridge, type PrivyCoinSigner } from "#web/components/social/coins/signers.tsx";
import { blastWalletSigner } from "#web/components/social/commit/commit-signers.ts";
import { createMainnetClient, executeOnFullnode, signExactly } from "#web/components/social/sponsored-transaction.ts";
import { useSignInGate } from "#web/components/social/SignInGate.tsx";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { uiSlots } from "#web/components/blast-ui/control-classes.ts";

import styles from "./AgentSign.module.css";
import { checkOwnerAction, fragmentBytes, readChain, readiness, suiText, typeName, type CheckedAction } from "./owner-action.ts";

/** Keeps the link's bytes across a sign-in round trip, which drops the fragment. */
const STORED = "blast.agent.sign";

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function currentHash() {
  const hash = window.location.hash;
  if (hash) {
    sessionStorage.setItem(STORED, hash);
    return hash;
  }
  return sessionStorage.getItem(STORED) ?? "";
}

/**
 * `/agent/sign#tx=…`: the Blast agent's withdraw or revoke for a retardio.fun
 * vault, signed by the signed-in Main wallet as the AI wallet that owns the
 * vault. The page decodes and checks the bytes itself and signs only after a
 * press, once Main is in the AI wallet's alias set on chain.
 */
export function AgentSign() {
  const hash = useSyncExternalStore(subscribe, currentHash, () => "");
  const bytes = hash ? fragmentBytes(hash) : null;
  const checked = bytes ? checkOwnerAction(bytes) : null;
  if (!hash) return <PendingPanel label="Reading the link" />;
  if (!bytes || !checked) {
    return <EmptyState page title="This link isn’t a Blast agent action">Ask the agent again for a fresh link.</EmptyState>;
  }
  return <Review key={checked.digest} bytes={bytes} checked={checked} />;
}

type Outcome =
  | Readonly<{ kind: "idle" | "signing" }>
  | Readonly<{ kind: "done"; executed: "success" | "failure" | "unknown" }>
  | Readonly<{ kind: "error"; message: string }>;

function Review({ bytes, checked }: Readonly<{ bytes: Uint8Array; checked: CheckedAction }>) {
  const gate = useSignInGate();
  const wallet = useActiveWallet();
  const queries = useAppQueryClient();
  const privyMounted = usePrivySessionMounted();
  const privy = useRef<PrivyCoinSigner | null>(null);
  const onPrivy = useCallback((signer: PrivyCoinSigner | null) => {
    privy.current = signer;
  }, []);
  const [outcome, setOutcome] = useState<Outcome>({ kind: "idle" });
  const chain = useQuery({
    queryKey: ["agent-sign", checked.digest],
    queryFn: () => readChain(createMainnetClient(), checked),
    staleTime: 15_000,
  }, queries);

  const { action } = checked;
  const title = action.kind === "withdraw" ? "Withdraw from your sniper" : "Revoke a sniper strategy";
  const verb = action.kind === "withdraw" ? `Withdraw ${suiText(action.amount)}\u00a0SUI` : "Revoke strategy";
  const main = wallet.wallet?.address ? normalizeSuiAddress(wallet.wallet.address) : null;
  const ready = chain.data && main ? readiness(checked, chain.data, main) : null;
  const reason = !gate.signedIn ? null
    : !main ? "Waiting for your wallet."
    : !chain.data ? (chain.isError ? "Couldn’t read Sui. Try again." : "Checking Sui.")
    : ready?.kind === "stale" ? "This link has expired. Ask the agent again."
    : ready?.kind === "vault" ? "This vault isn’t owned by the AI wallet."
    : ready?.kind === "alias" ? "Your active wallet can’t sign for this AI wallet."
    : null;

  async function approve() {
    if (!main || ready?.kind !== "ready" || outcome.kind === "signing") return;
    setOutcome({ kind: "signing" });
    // The reviewed address again, as the signer sees it at the press.
    const signer = blastWalletSigner(wallet.wallet, (address) => privy.current?.signer(address) ?? null);
    if (!signer || normalizeSuiAddress(signer.address) !== main) {
      setOutcome({ kind: "error", message: "Your wallet changed. Nothing was sent." });
      return;
    }
    const signed = await signExactly(signer, bytes);
    if (signed.status !== "signed") {
      setOutcome({ kind: "error", message: signed.reason === "rejected" ? "You cancelled. Nothing was sent." : "Your wallet didn’t sign. Nothing was sent." });
      return;
    }
    const sent = await executeOnFullnode(createMainnetClient(), bytes, signed.signature);
    setOutcome({ kind: "done", executed: sent.executed });
  }

  const explorer = `https://suiscan.xyz/mainnet/tx/${checked.digest}`;
  return <>
    <PageHeader title={title} />
    <section className={uiSlots.card} aria-label="What you’re signing">
      <dl className={styles.facts}>
        {action.kind === "withdraw"
          ? <><dt>Amount</dt><dd className={styles.hero}>{suiText(action.amount)}{"\u00a0"}SUI</dd></>
          : <><dt>Strategy</dt><dd className={styles.hero}>{typeName(action.venueType)} · buys with ${typeName(action.quoteType)}</dd></>}
        <dt>{action.kind === "withdraw" ? "To" : "Vault owner"}</dt>
        <dd><CopyAddress label="AI wallet" copyLabel="Copy AI wallet address" value={checked.sender} /></dd>
        <dt>Gas</dt>
        <dd>Up to {suiText(checked.gasBudget)}{"\u00a0"}SUI, from the AI wallet</dd>
      </dl>
    </section>
    {outcome.kind === "done" ? (
      <EmptyState
        title={outcome.executed === "success" ? "Successful" : outcome.executed === "failure" ? "Sui refused it" : "Sent. Status unknown"}
        action={<ButtonLink href={explorer} target="_blank" rel="noreferrer" variant="secondary">View transaction</ButtonLink>}
        role={outcome.executed === "success" ? undefined : "alert"}
      />
    ) : !gate.signedIn ? (
      <ButtonLink href={gate.signInHref} onClick={gate.openSignIn} variant="primary">Sign in</ButtonLink>
    ) : (
      <div className={styles.action}>
        <Button
          variant="primary"
          disabled={reason !== null}
          loading={outcome.kind === "signing"}
          loadingLabel="Waiting for your wallet"
          aria-describedby={reason ? "agent-sign-reason" : undefined}
          onClick={() => void approve()}
        >
          {verb}
        </Button>
        {reason ? <p id="agent-sign-reason" className={styles.reason}>{reason}</p> : null}
        {chain.isError ? <Button variant="ghost" onClick={() => void chain.refetch()}>Try again</Button> : null}
        {outcome.kind === "error" ? <p role="alert" className={styles.reason}><DiagnosticText message={outcome.message} /></p> : null}
      </div>
    )}
    {privyMounted ? <PrivyCoinSignerBridge onChange={onPrivy} /> : null}
  </>;
}
