"use client";

import clsx from "clsx";
import { useId } from "react";

import { groupedExact } from "@blast/core/web/exact-amount.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { PRESALE_FEE_MIST, type CreateIssue } from "@blast/core/web/contracts/create.ts";
import { paymentAmounts } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import { PaymentLine, PaymentLines } from "#web/components/blast-ui/blocks/launch/PaymentLines.tsx";
import { AlertCircleIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";

import { useWalletCoinBalance } from "../coins/use-wallet-coin-balance";
import { shortfallText } from "../launch/launch-funding";
import { authenticatedAction } from "../sign-in-gate";
import { useSocialViewer } from "../SignInGate";
import { review } from "./create-navigation";
import { createBlockedReason, publishOffLine } from "./create-review-model";
import type { CreateState } from "./create-store";
import { cx } from "./cx";
import styles from "./create-panel.module.css";

// The button names the fee: on a phone it is pinned over the lines that do.
const PUBLISH = `Publish for ${groupedExact({ n: PRESALE_FEE_MIST, scale: 9 }, 2)} SUI`;

type Props = Readonly<{ state: CreateState; issues: readonly CreateIssue[]; onPublish?: () => void }>;

/** The creator's SUI, read once Publish would work, and how much of the fee it lacks. */
function useFeeBalance(state: CreateState, enabled: boolean) {
  const balance = useWalletCoinBalance(state.selfAddress, SUI_COIN_TYPE, enabled);
  // A re-read keeps the last figure, so the button does not change back and forth.
  const held = balance.status === "loading" ? balance.lastAtoms ?? null : balance.status === "ready" ? balance.atoms : null;
  // One that could not be read stops nothing: the server checks it before any signature.
  return { held, short: enabled && held !== null && held < PRESALE_FEE_MIST ? PRESALE_FEE_MIST - held : null };
}

function Payment({ held }: Readonly<{ held: bigint | null | undefined }>) {
  const { amountsHidden } = useShellPrefs();
  const { number } = paymentAmounts(null);
  return (
    <PaymentLines aria-label="Presale payment">
      <PaymentLine label="Network fees">Paid by Blast</PaymentLine>
      <PaymentLine label="Presale fee" total>{number(PRESALE_FEE_MIST)}</PaymentLine>
      {held === undefined ? null : <PaymentLine label="Available balance">{amountsHidden ? "Hidden" : number(held, 9, "SUI", true)}</PaymentLine>}
    </PaymentLines>
  );
}

/** Why Publish waits. A form with something left to fix opens it on press. */
function Reason({ id, issues, short, children }: Readonly<{ id: string; issues: readonly CreateIssue[]; short: boolean; children: string }>) {
  return (
    <div className={styles.message} data-shortfall={short ? "" : undefined} id={id} role="status">
      {issues.length ? <KitButton icon={<AlertCircleIcon aria-hidden="true" />} onClick={() => review(issues)} variant="text" wrap>{children}</KitButton> : children}
    </div>
  );
}

/**
 * Review's end: what the presale costs, the balance that pays it, and Publish.
 * With something left to fix, Publish stays disabled and names it; a wallet
 * short of the fee gets Add funds instead. Until the presale contract is on
 * mainnet Publish is off and says why (OA-13).
 */
export function CreatePublish({ state, issues, onPublish }: Props) {
  const ids = useId();
  const run = useShellActions();
  const viewer = useSocialViewer();
  const off = state.publish.available ? null : publishOffLine(state.publish.reasons);
  const blocked = publishBlocked(state, issues, off, onPublish !== undefined);
  const paying = viewer.signedIn && off === null;
  const { held, short } = useFeeBalance(state, paying);
  const addFunds = !blocked && short !== null;
  const action = authenticatedAction(viewer, addFunds ? "Add funds" : PUBLISH, "Sign in", blocked);
  const reason = publishReason(state, issues, off, blocked, short);

  function press() {
    if (!viewer.signedIn) run("openSignIn");
    else if (addFunds) run("openDeposit");
    else if (!blocked) onPublish?.();
  }

  return (
    <section aria-label="Publishing" className={styles.publishing}>
      <div className={styles.finish}>
        <Payment held={paying ? held : undefined} />
        <p className={styles.gas} id={`${ids}-cost`}>The fee is not refunded. Publishing locks these terms.</p>
      </div>
      <div className={clsx(cx("cr-sticky-action"), styles.action)}>
        {reason ? <Reason id={`${ids}-reason`} issues={off ? [] : issues} short={addFunds}>{reason}</Reason> : null}
        <KitButton
          aria-describedby={clsx(reason && `${ids}-reason`, `${ids}-cost`)}
          block
          disabled={action.disabled}
          loading={viewer.sessionPending === true}
          loadingLabel="Restoring session…"
          onClick={press}
          size="xl"
          variant="primary"
        >
          {viewer.sessionPending ? PUBLISH : action.label}
        </KitButton>
      </div>
    </section>
  );
}

function publishReason(state: CreateState, issues: readonly CreateIssue[], off: string | null, blocked: boolean, short: bigint | null): string | null {
  if (off) return off;
  if (blocked) return createBlockedReason(state, issues);
  return short === null ? null : shortfallText(short, 9, "SUI");
}

function publishBlocked(state: CreateState, issues: readonly CreateIssue[], off: string | null, publish: boolean): boolean {
  const busy = state.logoPreview !== null || state.coverPreview !== null || state.allowlistUploading || state.publishLocked;
  return state.phase !== "ready" || issues.length > 0 || off !== null || !publish || busy;
}
