"use client";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { CreateIssue } from "@blast/core/web/contracts/create.ts";
import { paymentAmounts } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import type { ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import { TransactionForm, type FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { Ticker } from "#web/components/blast-ui/Ticker.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";

import { useWalletCoinBalance } from "../coins/use-wallet-coin-balance";
import { roundedShortfall } from "../launch/launch-funding";
import { useSocialViewer } from "../SignInGate";
import { useActiveWallet } from "../use-active-wallet";
import { review } from "./create-navigation";
import { fixLabel, presaleFeeText } from "./create-review-model";
import { presaleFeeRow, presaleReviewGroups } from "./create-review-rows.tsx";
import { allowlistForChecks, createStore, shownPresaleFee, type CreateState } from "./create-store";
import { cx } from "./cx";
import { PresaleMarketCaps } from "./PresaleMarketCaps.tsx";
import { ReviewGroups, ReviewHead } from "./ReviewParts.tsx";
import parts from "./review-parts.module.css";

type Props = Readonly<{ state: CreateState; issues: readonly CreateIssue[]; onPublish?: () => void }>;
type PublishAction = Readonly<{ verb: string; onPress: () => void; terms?: string; block?: ActionBlock; waiting?: boolean; working?: string }>;

/** The creator's SUI, read once Publish would work, and how much of the fee it lacks. */
function useFeeBalance(state: CreateState, enabled: boolean) {
  const balance = useWalletCoinBalance(state.selfAddress, SUI_COIN_TYPE, enabled);
  const fee = shownPresaleFee(state);
  // A re-read keeps the last figure, so the button does not change back and forth.
  const held = balance.status === "loading" ? balance.lastAtoms ?? null : balance.status === "ready" ? balance.atoms : null;
  // One that could not be read stops nothing: the server checks it before any signature.
  return {
    asked: enabled,
    held,
    checking: enabled && held === null && balance.status === "loading" && !balance.retrying,
    short: enabled && held !== null && fee !== null && held < fee ? fee - held : null,
  };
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
  // The button names the fee: on a phone it is pinned over the row that does.
  const publish = { verb: fee === null ? "Publish" : `Publish for ${presaleFeeText(fee)}`, terms: `${state.selfAddress} ${fee}`, onPress: onPublish ?? (() => undefined) };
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

/** What publishing costs and fixes, right above the button that does it. */
function presaleTerms(fee: bigint | null): readonly FormFact[] {
  return [
    presaleFeeRow(fee),
    { label: "Fee refund", value: "None" },
    { label: "After publishing", value: "You can’t edit it" },
  ];
}

/** Few need these: what is held, once there is a fee to pay from it, and who pays the network. */
function finePrint({ asked, held, checking }: ReturnType<typeof useFeeBalance>, amountsHidden: boolean): readonly FormFact[] {
  const network = { label: "Network fees", value: "Paid by Blast" };
  if (!asked) return [network];
  if (amountsHidden) return [{ label: "Available", value: "Hidden" }, network];
  return [{ label: "Available", value: checking ? null : paymentAmounts(null).number(held, 9, "SUI", true) }, network];
}

/** The last step: the coin, its market caps, every term the presale locks, what it costs, and Publish. */
export function CreateReviewForm({ state, issues, onPublish }: Props) {
  const { draft, fees } = state;
  const { amountsHidden } = useShellPrefs();
  const viewer = useSocialViewer();
  const funds = useFeeBalance(state, viewer.signedIn && state.publish.available && !state.publishLocked);
  const action = usePublishAction({ state, issues, onPublish }, funds);
  const groups = presaleReviewGroups({ ...state, allowlistWallets: allowlistForChecks(state)?.leaf_count ?? null }, issues);
  return (
    <div aria-label="Presale terms to review" className={parts.review} id="cr-review" role="region" tabIndex={-1}>
      <ReviewHead banner={state.coverPreview ?? state.cover?.url} draft={draft} logo={state.logoPreview ?? state.logoUrl}
        sub={draft.symbol ? <><Ticker symbol={draft.symbol} /> · Presale on Blast</> : "Presale on Blast"} />
      <div className={parts.caps}><PresaleMarketCaps draft={draft} fees={fees} /></div>
      <TransactionForm aria-label="Publish presale" action={action} details={finePrint(funds, amountsHidden)} facts={presaleTerms(shownPresaleFee(state))} locked={false}
        dock={(end) => <div className={cx("cr-sticky-action")} data-toast-clear="">{end}</div>}
        settings={<ReviewGroups groups={groups} />} />
    </div>
  );
}
