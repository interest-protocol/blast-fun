"use client";

import clsx from "clsx";
import { useId, type ReactNode } from "react";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { CreateIssue } from "@blast/core/web/contracts/create.ts";
import { paymentAmounts } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import { PaymentLine, PaymentLines } from "#web/components/blast-ui/blocks/launch/PaymentLines.tsx";
import { AlertCircleIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";

import { useWalletCoinBalance } from "../coins/use-wallet-coin-balance";
import { HIDDEN_SHORTFALL, shortfallText } from "../launch/launch-funding";
import { PublishingWalletStatus } from "../PublishingWalletStatus";
import { authenticatedAction } from "../sign-in-gate";
import { useSocialViewer } from "../SignInGate";
import { useActiveWallet } from "../use-active-wallet";
import { review } from "./create-navigation";
import { createBlockedReason, presaleFeeText, publishOffLine } from "./create-review-model";
import { createStore, shownPresaleFee, type CreateState } from "./create-store";
import { cx } from "./cx";
import styles from "./create-panel.module.css";

// The button names the fee: on a phone it is pinned over the lines that do.
const publishText = (fee: bigint | null) => fee === null ? "Publish" : `Publish for ${presaleFeeText(fee)}`;

type Props = Readonly<{ state: CreateState; issues: readonly CreateIssue[]; onPublish?: () => void }>;

/** The creator's SUI, read once Publish would work, and how much of the fee it lacks. */
function useFeeBalance(state: CreateState, enabled: boolean) {
  const balance = useWalletCoinBalance(state.selfAddress, SUI_COIN_TYPE, enabled);
  const fee = shownPresaleFee(state);
  // A re-read keeps the last figure, so the button does not change back and forth.
  const held = balance.status === "loading" ? balance.lastAtoms ?? null : balance.status === "ready" ? balance.atoms : null;
  // One that could not be read stops nothing: the server checks it before any signature.
  return {
    held,
    checking: enabled && held === null && balance.status === "loading" && !balance.retrying,
    short: enabled && held !== null && fee !== null && held < fee ? fee - held : null,
  };
}

function Payment({ fee, held }: Readonly<{ fee: bigint | null; held: bigint | null | undefined }>) {
  const { amountsHidden } = useShellPrefs();
  const { number } = paymentAmounts(null);
  return (
    <PaymentLines aria-label="Presale payment">
      <PaymentLine label="Network fees">Paid by Blast</PaymentLine>
      <PaymentLine label="Presale fee" total>{number(fee)}</PaymentLine>
      {held === undefined ? null : <PaymentLine label="Available balance">{amountsHidden ? "Hidden" : number(held, 9, "SUI", true)}</PaymentLine>}
    </PaymentLines>
  );
}

/** Why Publish waits. A form with something left to fix opens it on press. The line keeps its place, so the button never moves. */
function Reason({ id, issues, short, children }: Readonly<{ id: string; issues: readonly CreateIssue[]; short: boolean; children: ReactNode }>) {
  return (
    <div className={styles.message} data-shortfall={short ? "" : undefined} id={id} role="status">
      {children && issues.length ? <KitButton icon={<AlertCircleIcon aria-hidden="true" />} onClick={() => review(issues)} variant="text" wrap>{children}</KitButton> : children}
    </div>
  );
}

/** What Publish waits for, and what the payment lines may show. */
function usePublishGate({ state, issues, onPublish }: Props) {
  const viewer = useSocialViewer();
  const off = state.publish.available ? null : publishOffLine(state.publish.reasons);
  const started = state.publishLocked;
  const blocked = !started && publishBlocked(state, issues, off, onPublish !== undefined);
  const paying = viewer.signedIn && off === null;
  const { held, checking, short } = useFeeBalance(state, paying && !started);
  return { off, started, blocked, paying, held, checking, short, addFunds: !blocked && short !== null };
}

type PublishGate = ReturnType<typeof usePublishGate>;

/** Publish, or the one step that comes before it: signing in, adding funds, or the publish already started. */
function PublishButton({ state, gate, walletPending, describedBy, onPublish }: Readonly<{
  state: CreateState; gate: PublishGate; walletPending: boolean; describedBy: string; onPublish?: () => void;
}>) {
  const run = useShellActions();
  const viewer = useSocialViewer();
  const { started, blocked, addFunds } = gate;
  const fee = shownPresaleFee(state);
  const paysNow = gate.paying && !started;
  const loading = viewer.sessionPending === true || (paysNow && !blocked && (gate.checking || walletPending));
  const action = authenticatedAction(viewer, publishLabel(fee, started, addFunds), "Sign in", blocked || (paysNow && !state.selfAddress));

  function press() {
    if (!viewer.signedIn) run("openSignIn");
    else if (started) createStore.set({ reviewOpen: true });
    else if (addFunds) run("openDeposit");
    else if (!blocked) onPublish?.();
  }

  return (
    <KitButton
      aria-describedby={describedBy}
      block
      disabled={action.disabled}
      loading={loading}
      loadingLabel={viewer.sessionPending ? "Restoring session…" : "Checking SUI balance…"}
      onClick={press}
      size="xl"
      variant="primary"
    >
      {viewer.sessionPending ? publishText(fee) : action.label}
    </KitButton>
  );
}

/**
 * Review's end: what the presale costs, the balance that pays it, and Publish.
 * With something left to fix, Publish stays disabled and names it; a wallet
 * short of the fee gets Add funds instead. Until the presale contract is on
 * mainnet Publish is off and says why (OA-13). A publish already started is
 * followed, and resumed, in its sheet.
 */
export function CreatePublish({ state, issues, onPublish }: Props) {
  const ids = useId();
  const { amountsHidden } = useShellPrefs();
  const wallet = useActiveWallet();
  const gate = usePublishGate({ state, issues, onPublish });
  const { off, started, blocked, paying, held, short, addFunds } = gate;
  const reason = publishReason(state, issues, off, blocked, short, amountsHidden);
  return (
    <section aria-label="Publishing" className={styles.publishing}>
      <div className={styles.finish}>
        <Payment fee={shownPresaleFee(state)} held={paying ? held : undefined} />
        <p className={styles.gas} id={`${ids}-cost`}>The fee is not refunded. Publishing locks these terms.</p>
      </div>
      <div className={clsx(cx("cr-sticky-action"), styles.action)}>
        <Reason id={`${ids}-reason`} issues={off ? [] : issues} short={addFunds}>
          {reason ?? (paying && !started ? <PublishingWalletStatus identity={wallet} /> : null)}
        </Reason>
        <PublishButton describedBy={`${ids}-reason ${ids}-cost`} gate={gate} onPublish={onPublish} state={state} walletPending={wallet.isPending} />
      </div>
    </section>
  );
}

function publishLabel(fee: bigint | null, started: boolean, addFunds: boolean): string {
  if (started) return "View progress";
  return addFunds ? "Add funds" : publishText(fee);
}

function publishReason(state: CreateState, issues: readonly CreateIssue[], off: string | null, blocked: boolean, short: bigint | null, hidden: boolean): string | null {
  if (off) return off;
  if (blocked) return createBlockedReason(state, issues);
  if (short === null) return null;
  return hidden ? HIDDEN_SHORTFALL : shortfallText(short, 9, "SUI");
}

function publishBlocked(state: CreateState, issues: readonly CreateIssue[], off: string | null, publish: boolean): boolean {
  const busy = state.logoPreview !== null || state.coverPreview !== null || state.allowlistUploading;
  return state.phase !== "ready" || issues.length > 0 || off !== null || !publish || busy;
}
