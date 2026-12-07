"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useLayoutEffect, useState, type MouseEvent, type ReactNode } from "react";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { diagnosticMessage, PublicError, publicErrorMessage } from "#web/lib/errors.ts";
import { HOME_PATH } from "#web/components/blast-ui/nav.ts";
import { SelectField } from "#web/components/blast-ui/TextField.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { SegmentedLinks } from "#web/components/blast-ui/Segmented.tsx";
import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { launchAmountDecimals } from "@blast/core/modules/social/launch/model.ts";
import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import type { LaunchPageContext } from "@blast/core/web/contracts/launch.ts";

import { PrivyCoinSignerBridge, type PrivyCoinSigner } from "../coins/signers.tsx";
import { DoneIcon } from "../create/create-icons";
import { PreviousIcon } from "#web/components/blast-ui/Icons.tsx";
import { PublishingWalletStatus } from "../PublishingWalletStatus";
import { useActiveWallet } from "../use-active-wallet";
import { stepDone } from "../create/create-steps";
import { cx } from "../create/cx";
import { AllocationStep } from "../create/fields";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useQuoteUsd, useQuoteUsdState } from "../prices/use-quote-usd";
import { SignInLink, useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";
import { CoinStep, CurveStep, DetailsStep } from "./LaunchForm";
import { LaunchLoadingFields } from "./LaunchLoading";
import { LaunchAside, LaunchSheet, ReviewStep } from "./LaunchReview";
import { LAUNCH_STEP_LABEL, LAUNCH_STEPS, amountsPending, canRequestLaunchEdit, canResetToFreshLaunchDraft, canRestartLaunchDraft, fillLaunchAmounts, goToLaunchStep, initialLaunchState, issuesOf, launchDraftStarted, launchFieldsLocked, launchPublishAction, launchStore, minimumQuoteTarget, restoreLaunchDraft, startLaunchAgain, stepOfIssue, useLaunchState, useLaunchStepLocation, type LaunchState, type LaunchStep } from "./launch-store";
import { lcx } from "./lcx";
import { NOT_LOADED, pendingLaunchWrites, resetToFreshLaunchDraft, saveWithReloadWarning, useLaunchApi, useLaunchDraftEdit, useLaunchImages, useLaunchLoad, useLaunchPublish, useLaunchSave, useOlderLaunchDrafts, type SaveLaunch } from "./use-launch-draft";

const OFF_LINES: Readonly<Record<string, string>> = {
  launchpad_not_deployed: "Launching isn’t available on this deployment yet.",
  launch_config: "Launch settings couldn’t be read. Try again in a minute.",
  quote_not_admitted: "No coin is open for launches right now.",
};

function StepBar({ state }: Readonly<{ state: LaunchState }>) {
  const issues = useMemo(() => issuesOf(state), [state]);
  const open = (step: LaunchStep) => issues.some((issue) => stepOfIssue(issue) === step);
  return (
    <div className={cx("cr-steps-bar")} data-create-steps="">
      <SegmentedLinks
        className={cx("cr-steps")}
        items={LAUNCH_STEPS.map((step) => ({ href: `#${step}`, label: stepDone(LAUNCH_STEPS, step, state.step, open) ? <><DoneIcon />{LAUNCH_STEP_LABEL[step]}<span className="sr-only">, done</span></> : LAUNCH_STEP_LABEL[step], current: step === state.step }))}
        label="Steps"
        onNavigate={(index) => goToLaunchStep(LAUNCH_STEPS[index]!)}
      />
    </div>
  );
}

/** The open step, or the state card that stands in for it. */
export function StepBody({ state, onLogo, onCover, onCoverRemove }: Readonly<{ state: LaunchState; onLogo: (file: File) => void; onCover: (file: File) => void; onCoverRemove: () => void }>) {
  const issues = useMemo(() => issuesOf(state), [state]);
  if (state.phase === "visitor") return <EmptyState action={<SignInLink />} framed title="Sign in to launch a coin" />;
  if (state.phase === "error") {
    return (
      <EmptyState action={<Button onClick={() => location.reload()} size="sm">Try again</Button>} framed role="alert" title="Your draft couldn’t load">
        <DiagnosticCode generic={NOT_LOADED} message={state.errorMessage ?? diagnosticMessage(NOT_LOADED)} />
      </EmptyState>
    );
  }
  if (state.phase === "loading") return <LaunchLoadingFields />;
  if (!state.rules) return null;
  const form = { state, issues, rules: state.rules };
  return <>
    {state.step === "coin" ? <CoinStep form={form} onLogo={onLogo} /> : null}
    <AllocationStep active={state.step === "curve"} key={`${state.accountId}:${state.draftId}`}>
      <CurveStep form={form} />
    </AllocationStep>
    {state.step === "details" ? <DetailsStep form={form} onCover={onCover} onCoverRemove={onCoverRemove} /> : null}
    {state.step === "review" ? <ReviewStep state={state} /> : null}
  </>;
}

/** The Curve step and the separate Review rail share the same minimum. */
function useRaiseMinimum({ draft, phase, publishing, rules }: Pick<LaunchState, "draft" | "phase" | "publishing" | "rules">): void {
  const quoteType = draft.quote_type;
  const needsPrices = phase === "ready" && !publishing && rules?.quotes.includes(quoteType) && quotePriceType(quoteType) !== SUI_COIN_TYPE;
  const minimumQuoteType = needsPrices ? quoteType : null;
  const suiUsd = useQuoteUsd(needsPrices ? SUI_COIN_TYPE : null);
  const quoteUsd = useQuoteUsd(minimumQuoteType, { marketRate: true });
  useLayoutEffect(() => {
    const amount = minimumQuoteType ? minimumQuoteTarget(suiUsd, quoteUsd, launchAmountDecimals(minimumQuoteType)) : null;
    launchStore.set({ raiseMinimum: minimumQuoteType && amount !== null ? { quoteType: minimumQuoteType, amount } : null });
  }, [minimumQuoteType, suiUsd, quoteUsd]);
}

/** The raise coin whose default amounts this page waits for, while the form can take them. */
function defaultsWait({ amountsFor, phase, publishing, rules }: Pick<LaunchState, "amountsFor" | "phase" | "publishing" | "rules">): string | null {
  return phase === "ready" && !publishing && amountsFor && rules?.quotes.includes(amountsFor) ? amountsFor : null;
}

/**
 * A new draft's or a switched coin's starting liquidity and raise target, from
 * one price snapshot. The wait ends, and the read stops, once they fill, once
 * the creator types an amount, or when the read settles with no price. The
 * page mounts this once per wait, so each wait's read starts pending, even for
 * a price this page had before.
 */
function DefaultAmounts({ state, quoteType }: Readonly<{ state: Pick<LaunchState, "amountsFor" | "draft" | "rules">; quoteType: string }>) {
  const empty = amountsPending(state);
  const quote = useQuoteUsdState(empty ? quoteType : null, { marketRate: true });
  useEffect(() => {
    if (empty && quote.rate === null && !quote.pending) launchStore.set({ amountsFor: null });
    else fillLaunchAmounts(quoteType, quote.rate);
  }, [quoteType, empty, quote.rate, quote.pending]);
  return null;
}

/**
 * The notice above a publishing draft's fields: what is fixed, and what the
 * creator can still do about it. A launch that finished is the last word:
 * nothing here can be launched again, so it never invites another try.
 */
function publishingNote(state: Pick<LaunchState, "publishing" | "publishedLaunchId" | "step">): string | null {
  if (!state.publishing) return null;
  if (state.publishedLaunchId !== null) return "This coin is live. Its launch settings are fixed.";
  return state.step === "review"
    ? "Launching has started. You can lower your first buy and resume."
    : "These settings are saved. Resume from Review.";
}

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
  const start = useCallback((event: MouseEvent<HTMLButtonElement>) => {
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
      action: { label: "Undo", onClick: undo, focus: event.detail === 0 },
    });
  }, [save, toast]);
  const started = launchDraftStarted(state);
  // The offer stands only over the fresh coin it made. Typing into that coin
  // ends it, because the undo would throw the new work away, and so does
  // leaving the page, whose draft is the only one the undo could reach.
  useEffect(() => { if (started) dismissToast(START_AGAIN_TOAST); }, [started]);
  useEffect(() => () => dismissToast(START_AGAIN_TOAST), [state.accountId, state.draftId, state.draftEpoch]);
  if (!canRestartLaunchDraft(state) || !started) return null;
  return <Button className={lcx("lc-reset")} onClick={start} size="xs" variant="danger">Reset draft</Button>;
}

function SavedLaunchDrafts({ others, state, loadOlder }: Readonly<{ others: LaunchState["savedDrafts"]; state: LaunchState; loadOlder?: () => void }>) {
  return <SelectField aria-label="Saved drafts" disabled={state.dirty || state.sheetOpen || state.checkingDraftEdit}
    onChange={(event) => {
      const { value } = event.currentTarget;
      if (value === "older") loadOlder?.();
      // Selecting another draft restarts this editor and its scoped save queue.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      else location.assign(`/launch?draft=${value}`);
    }} size="chip" value="">
    <option value="" disabled>Saved drafts</option>
    {others.map((draft) => <option key={draft.draft_id} value={draft.draft_id}>
      {`${draft.name || "Untitled draft"}${draft.symbol ? ` ($${draft.symbol})` : ""} · ${new Date(draft.updated_at_ms).toLocaleString()}`}
    </option>)}
    {loadOlder && state.savedDraftsCursor ? <option value="older">Load older drafts</option> : null}
  </SelectField>;
}

/** The shared page header and body for all four draft steps. */
export function LaunchPageFrame({ state, save, edit, loadOlder, off, children, before, after }: Readonly<{
  state: LaunchState; save?: SaveLaunch; edit?: () => void; loadOlder?: () => void; off?: boolean; children: ReactNode; before?: ReactNode; after?: ReactNode;
}>) {
  const reset = !state.sheetOpen && canResetToFreshLaunchDraft(state)
    ? <Button className={lcx("lc-reset")} onClick={resetToFreshLaunchDraft} size="xs" variant="danger">Reset draft</Button>
    : <ResetDraft save={save} state={state} />;
  const others = state.phase === "ready" ? state.savedDrafts.filter((draft) => draft.draft_id !== state.draftId) : [];
  return (
    <div className={`${cx("createPage")} ${lcx("lc-page")}`} data-create-page="" data-launch-page="" data-shell-aside="medium" data-step={state.step}>
      {before}
      <div className={cx("backbar")} data-back-bar="">
        <Link href={HOME_PATH}><PreviousIcon strokeWidth="2" />Home</Link>
      </div>
      {off ? null : <StepBar state={state} />}
      <PageHeader actions={<>
        {edit && !state.sheetOpen && canRequestLaunchEdit(state) ? (
          <Button disabled={state.checkingDraftEdit} onClick={edit} size="chip" variant="secondary">{state.checkingDraftEdit ? "Checking draft…" : "Edit draft"}</Button>
        ) : null}
        {reset}
      </>} sub={others.length || state.savedDraftsCursor ? <SavedLaunchDrafts loadOlder={loadOlder} others={others} state={state} /> : undefined} title={state.step === "review" ? "Review and launch" : "Launch a coin"} />
      <div aria-label={LAUNCH_STEP_LABEL[state.step]} className={cx("cr-body")} data-launch-step="" role="group" tabIndex={-1}>
        {state.saveConflict ? (
          <EmptyState action={<Button onClick={() => location.reload()} size="sm">Reload saved draft</Button>} framed role="alert" title="Draft saving is paused">
            Your edits are still on this page. Copy anything you want to keep before reloading or resetting. Images can’t change until you reload.
          </EmptyState>
        ) : null}
        {children}
      </div>
      {after}
    </div>
  );
}

/**
 * `/launch` (a bonding-curve coin): the account's newest unpublished launch
 * draft, or a fresh one, saved after each pause in typing; four steps like
 * Create's, the right column in the shell's medium aside (folded under the
 * step on narrow screens), and launching in a sheet.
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
      <EmptyState action={<Button onClick={accountState.refresh} size="sm">Try again</Button>} framed role="alert" title="Your account couldn’t load">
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

function LaunchDraftScreen({ accountState, context, viewer }: Readonly<{
  accountState: ReturnType<typeof useSocialAccount>;
  context: LaunchPageContext;
  viewer: ReturnType<typeof useSocialViewer>;
}>) {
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
  const launch = useLaunchPublish(api, save, privy);
  const edit = useLaunchDraftEdit(api);
  const loadOlder = useOlderLaunchDrafts(api);
  useEffect(() => {
    launchPublishAction.set(launch);
    return () => {
      if (launchPublishAction.get() === launch) launchPublishAction.set(null);
    };
  }, [launch]);

  const identity = useActiveWallet(status === "ready" && context.publish.available);
  const selfAddress = identity.wallet?.address ?? null;
  useLayoutEffect(() => {
    launchStore.set({ selfAddress, networkFees: selfAddress === null ? null : "wallet" });
  }, [selfAddress, account?.account_id, context, viewer.signedIn, viewer.sessionPending]);

  const note = publishingNote(state);
  // Neither draws anything: one reads the wallet, the other the price the page waits for.
  const bridges = <>{privyMounted ? <PrivyCoinSignerBridge onChange={onSigner} /> : null}{waiting ? <DefaultAmounts key={waiting} quoteType={waiting} state={state} /> : null}</>;
  const off = state.phase === "off" ? OFF_LINES[context.publish.reasons[0] ?? "launch_config"] ?? OFF_LINES.launch_config! : null;
  return (
    <LaunchPageFrame after={<LaunchSheet onLaunch={launch} onReset={resetToFreshLaunchDraft} state={state} />} before={bridges} edit={edit} loadOlder={loadOlder} off={off !== null} save={save} state={state}>
      {off ? <EmptyState framed title="Launching is off">{off}</EmptyState> : (
        <>
          {state.phase === "ready" && state.step === "review" && <PublishingWalletStatus identity={identity} />}
          <fieldset disabled={launchFieldsLocked(state)} className={lcx("lc-fields")}>
          {note ? <p role="status">{note}</p> : null}
          <StepBody onCover={(file) => void images.upload("cover", file)} onCoverRemove={() => void images.removeCover()} onLogo={(file) => void images.upload("logo", file)} state={state} />
          </fieldset>
          <LaunchAside placement="page" state={state} />
        </>
      )}
    </LaunchPageFrame>
  );
}
