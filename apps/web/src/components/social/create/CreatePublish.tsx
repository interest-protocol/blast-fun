"use client";

import clsx from "clsx";
import { useId } from "react";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { CreateIssue } from "@blast/core/web/contracts/create.ts";
import { paymentAmounts } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import { PaymentLine, PaymentLines } from "#web/components/blast-ui/blocks/launch/PaymentLines.tsx";
import { MainAction, type ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";

import { useWalletCoinBalance } from "../coins/use-wallet-coin-balance";
import { roundedShortfall } from "../launch/launch-funding";
import { useSocialViewer } from "../SignInGate";
import { useActiveWallet } from "../use-active-wallet";
import { review } from "./create-navigation";
import { fixLabel, presaleFeeText } from "./create-review-model";
import { createStore, shownPresaleFee, type CreateState } from "./create-store";
import { cx } from "./cx";
import styles from "./create-panel.module.css";

type Props = Readonly<{ state: CreateState; issues: readonly CreateIssue[]; onPublish?: () => void }>;
type PublishAction = Readonly<{ verb: string; onPress: () => void; block?: ActionBlock; waiting?: boolean; working?: string }>;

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

/** What the draft itself still waits for, first thing first; null once it can publish. */
function draftWait(state: CreateState, issues: readonly CreateIssue[]): Pick<PublishAction, "block" | "waiting" | "working"> | null {
  // The empty draft that stands in while the saved one loads has nothing to fix yet.
  if (state.phase !== "ready") return { waiting: true };
  // Before anything that reloads the page or leaves this step.
  if (state.logoPreview !== null || state.coverPreview !== null || state.allowlistUploading) return { working: "Uploading…" };
  if (!state.publish.available) return { block: { reason: "Publishing is off. Check again", tone: "wrong", fix: () => location.reload() } };
  const [first] = issues;
  return first ? { block: { reason: fixLabel(state.draft, first), goTo: () => review(issues) } } : null;
}

/**
 * What the one button says and does: the first thing Publish waits for, the
 * step that comes before it (signing in, adding funds), or the publish
 * already started. An amount of SUI to add would give a hidden balance away.
 */
function usePublishAction({ state, issues, onPublish }: Props, funds: ReturnType<typeof useFeeBalance>): PublishAction {
  const run = useShellActions();
  const viewer = useSocialViewer();
  const wallet = useActiveWallet();
  const { amountsHidden } = useShellPrefs();
  const fee = shownPresaleFee(state);
  // The button names the fee: on a phone it is pinned over the lines that do.
  const publish = { verb: fee === null ? "Publish" : `Publish for ${presaleFeeText(fee)}`, onPress: onPublish ?? (() => undefined) };
  const wait = draftWait(state, issues);

  if (viewer.sessionPending) return { ...publish, waiting: true };
  if (!viewer.signedIn) return { verb: "Sign in", onPress: () => run("openSignIn") };
  if (state.publishLocked) return { verb: "View progress", onPress: () => createStore.set({ reviewOpen: true }) };
  if (!onPublish) return { ...publish, waiting: true };
  if (wait) return { ...publish, ...wait };
  if (wallet.isPending || funds.checking) return { ...publish, waiting: true };
  if (wallet.isError || !state.selfAddress) return { ...publish, block: { reason: "Your wallet didn’t load. Try again", tone: "wrong", fix: () => void wallet.refetch() } };
  if (funds.short !== null) {
    const amount = amountsHidden ? "SUI" : `${roundedShortfall(funds.short, 9)} SUI`;
    return { ...publish, block: { reason: `Add ${amount} for the presale fee`, tone: "wrong", fix: () => run("openDeposit") } };
  }
  return publish;
}

/** Review's end: what the presale costs, the balance that pays it, and Publish. */
export function CreatePublish({ state, issues, onPublish }: Props) {
  const costId = useId();
  const viewer = useSocialViewer();
  const paying = viewer.signedIn && state.publish.available;
  const funds = useFeeBalance(state, paying && !state.publishLocked);
  const action = usePublishAction({ state, issues, onPublish }, funds);
  return (
    <section aria-label="Publishing" className={styles.publishing}>
      <div className={styles.finish}>
        <Payment fee={shownPresaleFee(state)} held={paying ? funds.held : undefined} />
        <p className={styles.gas} id={costId}>The fee is not refunded. Publishing locks these terms.</p>
      </div>
      <div className={clsx(cx("cr-sticky-action"), styles.action)}>
        <MainAction aria-describedby={costId} {...action} />
      </div>
    </section>
  );
}
