"use client";

import clsx from "clsx";
import { Suspense, use, useCallback, useEffect, useMemo, useRef, useLayoutEffect, useState, type ReactNode } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { diagnosticMessage, PublicError, publicErrorMessage } from "#web/lib/errors.ts";
import { coinName, coinTickers, publishingNote } from "./launch-review-model";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { launchAmountDecimals } from "@blast/core/modules/social/launch/model.ts";
import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import type { LaunchPageContext } from "@blast/core/web/contracts/launch.ts";

import { PrivyCoinSignerBridge, type PrivyCoinSigner } from "../coins/signers.tsx";
import { TickerText } from "#web/components/blast-ui/Ticker.tsx";
import { PublishingWalletStatus } from "../PublishingWalletStatus";
import { useActiveWallet } from "../use-active-wallet";
import { cx } from "../create/cx";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useQuoteUsdMedian } from "../prices/use-quote-usd";
import { SignInLink, useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";
import { LaunchCard } from "./LaunchCard";
import { LaunchLoading, LaunchLoadingFields } from "./LaunchLoading";
import { LaunchSheet } from "./LaunchReview";
import { amountsOpen, canRequestLaunchEdit, canRestartLaunchDraft, canStartAnotherLaunchDraft, fillLaunchAmounts, initialLaunchState, issuesOf, launchCannotProceed, launchDraftStarted, launchPublishAction, launchStore, minimumQuoteTarget, restoreLaunchDraft, startLaunchAgain, useLaunchState, useLaunchStepLocation, type LaunchState } from "./launch-store";
import { lcx, launchSlots } from "./lcx";
import { NOT_LOADED, pendingLaunchWrites, resetToFreshLaunchDraft, saveWithReloadWarning, showCompletedLaunch, useFreshLaunchReset, useLaunchApi, useLaunchDraftEdit, useLaunchImages, useLaunchLoad, useLaunchPublish, useLaunchReceipt, useLaunchSave, type SaveLaunch } from "./use-launch-draft";

const OFF_LINES: Readonly<Record<string, string>> = {
  launchpad_not_deployed: "Launching isn’t available on this deployment yet.",
  launch_config: "Launch settings couldn’t be read. Try again in a minute.",
  quote_not_admitted: "No coin is open for launches right now.",
};

/** The page's body: one card, or the state card that stands in for it. */
export function StepBody({ state, onLogo }: Readonly<{ state: LaunchState; onLogo: (file: File) => void }>) {
  const issues = useMemo(() => issuesOf(state), [state]);
  if (state.phase === "visitor") return <EmptyState action={<SignInLink />} framed title="Sign in to launch a coin" />;
  if (state.phase === "error") {
    return (
      <EmptyState action={<KitButton onClick={() => location.reload()} size="sm">Try again</KitButton>} framed role="alert" title="Your draft couldn’t load">
        <DiagnosticCode generic={NOT_LOADED} message={state.errorMessage ?? diagnosticMessage(NOT_LOADED)} />
      </EmptyState>
    );
  }
  if (state.phase === "loading") return <LaunchLoadingFields />;
  if (!state.rules) return <LaunchLoadingFields />;
  return <LaunchCard form={{ state, issues, rules: state.rules }} onLogo={onLogo} />;
}

/** The live minimum for non-SUI raise targets. */
function useRaiseMinimum({ draft, phase, publishing, rules }: Pick<LaunchState, "draft" | "phase" | "publishing" | "rules">): void {
  const quoteType = draft.quote_type;
  const needsPrices = phase === "ready" && !publishing && rules?.quotes.includes(quoteType) && quotePriceType(quoteType) !== SUI_COIN_TYPE;
  const minimumQuoteType = needsPrices ? quoteType : null;
  // The floor is a 500-SUI figure in the raise coin, so it converts through two prices, and both are the
  // middle of the day — the same answers `DefaultAmounts` fills from, shared through one query. A floor on
  // the price now against a target on the middle of the day disagree exactly when the coin moves, and the
  // creator then sees an error on a number the page typed for them.
  const suiUsd = useQuoteUsdMedian(needsPrices ? SUI_COIN_TYPE : null).rate;
  const quoteUsd = useQuoteUsdMedian(minimumQuoteType).rate;
  useLayoutEffect(() => {
    const amount = minimumQuoteType ? minimumQuoteTarget(suiUsd, quoteUsd, launchAmountDecimals(minimumQuoteType)) : null;
    launchStore.set({ raiseMinimum: minimumQuoteType && amount !== null ? { quoteType: minimumQuoteType, amount } : null });
  }, [minimumQuoteType, suiUsd, quoteUsd]);
}

/** The raise coin whose default amounts this page is still open to, while the form can take them. */
function defaultsWait(state: Pick<LaunchState, "amountsFor" | "unpricedQuote" | "draft" | "phase" | "publishing" | "rules">): string | null {
  return state.phase === "ready" && !state.publishing && amountsOpen(state) ? state.draft.quote_type : null;
}

/**
 * A new draft's or a switched coin's starting liquidity and raise target, from
 * one price snapshot. The wait ends, and the read stops, once they fill, once
 * the creator types an amount, or when the read settles with no price. The
 * page mounts this once per wait, so each wait's read starts pending, even for
 * a price this page had before.
 */
function DefaultAmounts({ state, quoteType }: Readonly<{ state: Pick<LaunchState, "amountsFor" | "unpricedQuote" | "draft" | "rules">; quoteType: string }>) {
  const empty = amountsOpen(state);
  const quote = useQuoteUsdMedian(empty ? quoteType : null);
  useEffect(() => {
    // No middle price is an answer: the wait ends, the fields stay empty and the card says they are the
    // creator's to set. It never reaches for the price now, which is the number these amounts came from.
    if (empty && quote.rate === null && !quote.pending) launchStore.set({ amountsFor: null, unpricedQuote: quoteType });
    else fillLaunchAmounts(quoteType, quote.rate);
  }, [quoteType, empty, quote.rate, quote.pending]);
  return null;
}

/**
 * The notice above a publishing draft's fields: what is fixed, and what the
 * creator can still do about it. A launch that finished is the last word:
 * nothing here can be launched again, so it never invites another try.
 */

/** The undo belongs to the page that made it, so it is replaced, not stacked. */
const START_AGAIN_TOAST = "launch-start-again";
/** A brief recovery window, held open for a keyboard user while Undo has focus. */
const START_AGAIN_UNDO_MS = 7000;
const UNDO_ERROR_TOAST = "launch-undo-error";
const UNDO_SAVE_TOAST = "launch-undo-save";
// Like the toast and draft store, the latest save spans route remounts.
let latestUndoSave: symbol | null = null;

/**
 * Clears the editable draft, including its images. The toast restores its
 * fields, images and open step without a confirmation step.
 */
function ResetDraft({ state, save }: Readonly<{ state: LaunchState; save?: SaveLaunch }>) {
  const toast = useToast();
  const start = useCallback(() => {
    const before = startLaunchAgain();
    if (!before) return;
    if (latestUndoSave) {
      latestUndoSave = null;
      dismissToast(UNDO_SAVE_TOAST);
    }
    // The offer is good only for the coin it was made on. Switching account or
    // draft takes that coin out of reach, and starting the launch fixes it, so
    // the undo can refuse; without this the press would just close the toast
    // and leave the creator thinking their coin came back.
    const undo = () => {
      if (!restoreLaunchDraft(before)) {
        toast("Nothing came back", {
          id: UNDO_ERROR_TOAST,
          tone: "error",
          sub: diagnosticMessage("That coin isn’t open for Undo any more.", { code: "draft_undo_unavailable" }),
        });
        return;
      }
      if (!save) return;
      const { accountId, draftId, draftEpoch, editRevision } = launchStore.get();
      const attempt = Symbol();
      latestUndoSave = attempt;
      const stillCurrent = () => {
        const current = launchStore.get();
        return latestUndoSave === attempt && current.accountId === accountId && current.draftId === draftId && current.draftEpoch === draftEpoch
          && current.phase === "ready" && !current.staleDraft && !current.saveConflict && !current.publishing && current.publishedLaunchId === null;
      };
      // Route navigation no longer cancels the debounce before Undo can write.
      // Reloading or closing the tab can still interrupt the request itself.
      toast("Saving restored draft", { id: UNDO_SAVE_TOAST, tone: "pending" });
      void saveWithReloadWarning(() => save(() => stillCurrent() && launchStore.get().editRevision === editRevision)).then(() => {
        if (!stillCurrent()) throw new PublicError("The original draft is no longer open.", { code: "draft_undo_unavailable" });
        dismissToast(UNDO_ERROR_TOAST);
        toast("Restored draft saved", { id: UNDO_SAVE_TOAST });
      }).catch((error: unknown) => {
        if (latestUndoSave === attempt) {
          dismissToast(UNDO_SAVE_TOAST);
          toast("Restored draft couldn’t be confirmed", {
            id: UNDO_ERROR_TOAST,
            tone: "error",
            sub: publicErrorMessage(error, "Check the saved draft before you leave.", "request_failed"),
          });
        }
      });
    };
    toast("Draft reset", {
      id: START_AGAIN_TOAST,
      life: START_AGAIN_UNDO_MS,
      action: { label: "Undo", onClick: undo },
    });
  }, [save, toast]);
  const started = launchDraftStarted(state);
  // The offer stands only over the fresh coin it made. Typing into that coin
  // ends it, because the undo would throw the new work away, and so does
  // leaving the page, whose draft is the only one the undo could reach.
  useEffect(() => { if (started) dismissToast(START_AGAIN_TOAST); }, [started]);
  useEffect(() => () => dismissToast(START_AGAIN_TOAST), [state.accountId, state.draftId, state.draftEpoch]);
  if (!canRestartLaunchDraft(state) || !started) return null;
  return <KitButton variant="text" className={lcx(launchSlots.reset)} onClick={start} size="xs" danger>Reset draft</KitButton>;
}

/**
 * The way out of a launch that cannot finish: start another coin, while the
 * one that started stays exactly where it is.
 *
 * It sits with the note that says what is stuck, because that is where a
 * blocked creator is reading. The page header carries the same way out, but a
 * chip beside the title is a screen away from the sentence explaining why it
 * is needed, and on a phone the two never share a scroll.
 *
 * The words never offer to discard or delete anything: the coin that started
 * keeps its draft, which is the only page that can finish its launch. "Stays
 * here" is the whole promise, and the page keeps it — this starts a second
 * draft and writes nothing to the first.
 */
export function LaunchWayOut({ onStartAnother, state }: Readonly<{ onStartAnother: () => void; state: LaunchState }>) {
  return <div className={lcx("lc-way-out")}>
    <p className={cx("snote")} id="lc-way-out-note">
      <TickerText symbols={coinTickers(state)} text={`${coinName(state)} stays here while you start another.`} />
    </p>
    <KitButton aria-describedby="lc-way-out-note" onClick={onStartAnother} size="md" variant="default">Start another coin</KitButton>
  </div>;
}

/**
 * What a launch in flight tells its creator: what it waits on, and the way out
 * when it cannot finish. Both read only the draft's state, so they are one
 * decision about what to offer rather than two conditions in the page body.
 */
export function LaunchProgressNotice({ onStartAnother, state }: Readonly<{ onStartAnother: () => void; state: LaunchState }>) {
  const note = publishingNote(state);
  const wayOut = launchCannotProceed(state) && canStartAnotherLaunchDraft(state);
  return <>
    {note ? <p role="status"><TickerText symbols={coinTickers(state)} text={note} /></p> : null}
    {wayOut ? <LaunchWayOut onStartAnother={onStartAnother} state={state} /> : null}
  </>;
}

/** Keep the reset and its Undo mounted when Advanced closes. */
export function LaunchPageFrame({ state, save, edit, resetFresh = resetToFreshLaunchDraft, children, before, after }: Readonly<{
  state: LaunchState; save?: SaveLaunch; edit?: () => void; resetFresh?: () => void; children: ReactNode; before?: ReactNode; after?: ReactNode;
}>) {
  // A launch that has started is not reset by this: its draft stays, because
  // it is the only page that can finish it. So the action says what the press
  // really does, in the same words as the way out beside the note, and drops
  // the danger tone — nothing of the creator's is destroyed.
  const started = state.publishing || state.publishedLaunchId !== null;
  const reset = !state.sheetOpen && canStartAnotherLaunchDraft(state)
    ? <KitButton variant="text" className={lcx(launchSlots.reset)} onClick={resetFresh} size="xs" danger={!started}>{started ? "Start another coin" : "Reset draft"}</KitButton>
    : <ResetDraft save={save} state={state} />;
  return (
    <div className={clsx(cx("createPage"), lcx("lc-page"))} data-create-page="" data-launch-page="" data-step={state.step}>
      {before}
      <PageHeader actions={<>
        {edit && !state.sheetOpen && canRequestLaunchEdit(state) ? (
          <KitButton disabled={state.checkingDraftEdit} onClick={edit} size="sm" variant="default">{state.checkingDraftEdit ? "Checking draft…" : "Edit draft"}</KitButton>
        ) : null}
        {reset}
      </>} title="Launch a coin" />
      <div aria-label="Launch a coin" className={cx("cr-body")} data-launch-step="" role="group" tabIndex={-1}>
        {state.saveConflict ? (
          <EmptyState action={<KitButton onClick={() => location.reload()} size="sm">Reload saved draft</KitButton>} framed role="alert" title="Draft saving is paused">
            Your edits are still on this page. Copy anything you want to keep before reloading or resetting. Images can’t change until you reload.
          </EmptyState>
        ) : null}
        {children}
      </div>
      {after}
    </div>
  );
}

/** `/launch` with its rules still on their way: the frame streams first and the form follows. */
export function LaunchRoute({ context }: Readonly<{ context: Promise<LaunchPageContext> }>) {
  return <Suspense fallback={<LaunchLoading />}><LaunchContext context={context} /></Suspense>;
}

function LaunchContext({ context }: Readonly<{ context: Promise<LaunchPageContext> }>) {
  return <LaunchScreen context={use(context)} />;
}

/**
 * `/launch` (a bonding-curve coin): the account's newest unpublished launch
 * draft, or a fresh one, saved after each pause in typing.
 */
export function LaunchScreen({ context }: Readonly<{ context: LaunchPageContext }>) {
  const viewer = useSocialViewer();
  const accountState = useSocialAccount();
  const owner = viewer.signedIn
    ? accountState.status === "ready" ? accountState.account?.account_id ?? null : undefined
    : viewer.sessionPending ? undefined : null;
  if (!context.publish.available) return <LaunchDraftScreen accountState={accountState} context={context} viewer={viewer} />;
  return <LaunchSaveReopen key={owner ?? (owner === null ? "visitor" : "session-pending")} owner={owner} fallback={<LaunchAccountFallback accountState={accountState} context={context} />}>
    <LaunchDraftScreen accountState={accountState} context={context} viewer={viewer} />
  </LaunchSaveReopen>;
}

export function LaunchAccountFallback({ accountState, context }: Readonly<{
  accountState: Pick<ReturnType<typeof useSocialAccount>, "status" | "message" | "refresh">;
  context: LaunchPageContext;
}>) {
  const unavailable = accountState.status === "error" || accountState.status === "signed_out";
  return <LaunchPageFrame state={initialLaunchState(context)}>
    {unavailable ? (
      <EmptyState action={<KitButton onClick={accountState.refresh} size="sm">Try again</KitButton>} framed role="alert" title="Your account couldn’t load">
        <DiagnosticCode generic={NOT_LOADED} message={accountState.message ?? NOT_LOADED} />
      </EmptyState>
    ) : <LaunchLoadingFields />}
  </LaunchPageFrame>;
}

/** Opening while a write is out must not load a revision the previous editor is replacing. */
export function LaunchSaveReopen({ children, fallback, owner }: Readonly<{ children: ReactNode; fallback: ReactNode; owner: string | null | undefined }>) {
  const [pending, setPending] = useState(() => pendingLaunchWrites(owner ?? null));
  useEffect(() => {
    if (!pending) return;
    let mounted = true;
    const resume = () => { if (mounted) setPending(pendingLaunchWrites(owner ?? null)); };
    void pending.then(resume, resume);
    return () => { mounted = false; };
  }, [owner, pending]);
  const waiting = pending !== null || owner === undefined;
  useLayoutEffect(() => {
    if (!waiting) return;
    launchStore.set({ reopening: true });
    return () => launchStore.set({ reopening: false });
  }, [waiting]);
  return <>{waiting ? fallback : children}</>;
}

type LaunchEditorProps = Readonly<{
  accountState: ReturnType<typeof useSocialAccount>;
  context: LaunchPageContext;
  viewer: ReturnType<typeof useSocialViewer>;
}>;

function usePublishingWallet({ status, account }: LaunchEditorProps["accountState"], context: LaunchPageContext, viewer: LaunchEditorProps["viewer"]) {
  const identity = useActiveWallet(status === "ready" && context.publish.available);
  const selfAddress = identity.wallet?.address ?? null;
  const verified = !!selfAddress && !identity.isPending && !identity.isError && !!viewer.getAccessToken;
  useLayoutEffect(() => {
    launchStore.set({ selfAddress, networkFees: verified ? "wallet" : null });
  }, [verified, selfAddress, account?.account_id, context, viewer.signedIn, viewer.sessionPending]);
  return identity;
}

function LaunchDraftScreen({ accountState, context, viewer }: LaunchEditorProps) {
  const { status, account } = accountState;
  const state = useLaunchState();
  useRaiseMinimum(state);
  const waiting = state.saveConflict ? null : defaultsWait(state);
  const privyMounted = usePrivySessionMounted();
  const privy = useRef<PrivyCoinSigner | null>(null);
  const onSigner = useCallback((signer: PrivyCoinSigner | null) => {
    privy.current = signer;
  }, []);
  const api = useLaunchApi(viewer);
  useLaunchStepLocation();
  useLaunchLoad({ context, signedIn: viewer.signedIn, sessionPending: viewer.sessionPending === true, ready: status === "ready", accountId: viewer.signedIn ? account?.account_id ?? null : null, api });
  const save = useLaunchSave(api, state);
  const images = useLaunchImages(api, save);
  useLaunchReceipt(state);
  const launch = useLaunchPublish(api, save, privy);
  useLayoutEffect(() => {
    if (state.publishedLaunchId) showCompletedLaunch(state);
  }, [state]);
  const edit = useLaunchDraftEdit(api);
  const resetFresh = useFreshLaunchReset(api);
  useEffect(() => {
    launchPublishAction.set(launch);
    return () => {
      if (launchPublishAction.get() === launch) launchPublishAction.set(null);
    };
  }, [launch]);

  const identity = usePublishingWallet(accountState, context, viewer);

  // Neither draws anything: one reads the wallet, the other the price the page waits for.
  const bridges = <>{privyMounted ? <PrivyCoinSignerBridge onChange={onSigner} /> : null}{waiting ? <DefaultAmounts key={waiting} quoteType={waiting} state={state} /> : null}</>;
  const off = state.phase === "off" ? OFF_LINES[context.publish.reasons[0] ?? "launch_config"] ?? OFF_LINES.launch_config! : null;
  return (
    <LaunchPageFrame after={<LaunchSheet onLaunch={launch} onReset={resetFresh} state={state} />} before={bridges} edit={edit} resetFresh={resetFresh} save={save} state={state}>
      {off ? <EmptyState framed title="Launching is off">{off}</EmptyState> : (
        <>
          {state.phase === "ready" && <PublishingWalletStatus identity={identity} />}
          <div className={lcx("lc-fields")}>
            <LaunchProgressNotice onStartAnother={resetFresh} state={state} />
            <StepBody onLogo={(file) => void images.upload("logo", file)} state={state} />
          </div>
        </>
      )}
    </LaunchPageFrame>
  );
}
