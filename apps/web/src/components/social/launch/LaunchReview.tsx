"use client";

import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import clsx from "clsx";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useLinkStatus } from "next/link";

import { useFeedbackReveal } from "#web/components/blast-ui/feedback-motion.ts";
import { T2 } from "#web/components/blast-ui/motion-tokens.ts";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { useReducedMotion } from "#web/components/blast-ui/use-shell-prefs.ts";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { CreateLaunchScene } from "../create/CreateLaunchScene";
import { LaunchFlight } from "../create/LaunchFlight";
import { AddressQrCode } from "../coins/AddressQrCode";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { Sheet, SheetClose, SheetCta } from "#web/components/blast-ui/Sheet.tsx";
import { LAUNCH_PUBLISH_STEPS, type LaunchRecovered } from "@blast/core/web/contracts/launch.ts";

import { CheckIcon } from "../create/create-icons";
import { cx, createSlots } from "../create/cx";
import { Ticker, TickerText } from "#web/components/blast-ui/Ticker.tsx";
import { TransactionButton } from "#web/components/blast-ui/TransactionLink.tsx";
import { SignLabelText } from "../create/fields";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import type { LaunchPayment } from "./launch-payment";
import { LaunchReviewForm } from "./LaunchReviewForm";
import { launchSignLabel } from "./launch-publish-labels";
import { coinName, coinTickers } from "./launch-review-model";
import { canStartAnotherLaunchDraft, focusReturnedRecipient, launchRecoveredLaunch, launchStore, selectedPostQuantum, type LaunchState } from "./launch-store";
import { creatorRecipientLabel, quoteLabel } from "./launch-format";
import { lcx, launchSlots } from "./lcx";
import { recoveredLaunchText } from "./launch-recovery-text";

/**
 * The sheet's one line under the steps: the wallet opening, then its prompts
 * while it runs, what was kept while paused (once; the error does not repeat
 * it), the rewards once done. The money sentence sits above Launch, once.
 */
function sheetNote(done: boolean, running: boolean, opening: boolean, draft: LaunchState["draft"]): string | null {
  if (done) {
    const recipient = creatorRecipientLabel(draft);
    return recipient ? `${recipient} can claim creator fees.` : "Claim your share of fees on the Claims page.";
  }
  if (opening) return "Opening your wallet…";
  return running ? "Follow your wallet’s prompts. Each step waits for confirmation." : "Your progress is saved.";
}

/** The sheet's title names the coin by its ticker, in the shared class. */
function sheetTitle(done: boolean, symbol: string): ReactNode {
  if (!symbol) return done ? "Your coin is trading" : "Launching your coin";
  const ticker = <Ticker symbol={symbol} />;
  return done ? <>{ticker} is trading</> : <>Launching {ticker}</>;
}

/** Play only for a live confirmation, and release the sheet on any interruption. */
function useLaunchCelebration({ celebrate, done, reducedMotion, running, open }: Readonly<{ celebrate: boolean; done: boolean; reducedMotion: boolean; running: boolean; open: boolean }>) {
  const sawRunning = useRef(false);
  const [celebration, setCelebration] = useState<"scene" | "flight" | null>(null);
  useLayoutEffect(() => {
    if (running && open) sawRunning.current = true;
    if (done && sawRunning.current) {
      sawRunning.current = false;
      if (open && celebrate && !reducedMotion && !window.matchMedia("(max-width: 760px)").matches) {
        // The pre-paint update prevents the success sheet flashing before the scene.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setCelebration("scene");
      }
    }
    if (!open) sawRunning.current = false;
    if (!open || !celebrate || reducedMotion) {
      // Stop a running celebration before painting its now-ineligible scene.
      setCelebration(null);
    }
  }, [celebrate, done, reducedMotion, running, open]);
  useEffect(() => {
    if (!celebration) return;
    const phone = window.matchMedia("(max-width: 760px)");
    const stop = () => { if (phone.matches) setCelebration(null); };
    phone.addEventListener("change", stop);
    // The flight ends when the rocket lands (`land`); this timeout only releases the sheet if the image never loads or the animation is interrupted.
    const timer = window.setTimeout(() => setCelebration(celebration === "scene" ? "flight" : null), celebration === "scene" ? 1200 : 9000);
    return () => { window.clearTimeout(timer); phone.removeEventListener("change", stop); };
  }, [celebration]);
  const land = useCallback(() => setCelebration(null), []);
  return [celebration, land] as const;
}

/** Confirm, recovery and "Review again" each replace the button that was pressed. Keep keyboard navigation in the dialog. */
function useLaunchSheetTransition(shows: "review" | "funding" | "progress", open: boolean) {
  const body = useRef<HTMLDivElement>(null);
  const previous = useRef<string | null>(null);
  useFeedbackReveal(shows, body, { duration: T2, offset: 4 });
  useLayoutEffect(() => {
    if (open && previous.current !== null && previous.current !== shows && document.activeElement === document.body) {
      body.current?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
    }
    previous.current = open ? shows : null;
  }, [shows, open]);
  return body;
}

/** Keep the same footprint from the review through progress and wallet funding, including a retry. */
function launchSheetClass(state: LaunchState, reviewing: boolean) {
  if (reviewing) return lcx("lc-launch-sheet", "lc-active-sheet");
  const active = state.publishedLaunchId === null && (state.publishError === null || state.deposit !== null);
  return `${cx("cr-sheet")} ${lcx("lc-launch-sheet", active && "lc-active-sheet")}`;
}

/** What the review shows, or null once the launch is on its way. It stays while the sheet closes over it, never the empty steps. */
function useReview(state: LaunchState, payment: LaunchPayment | undefined) {
  const [kept, setKept] = useState(false);
  if (kept !== state.reviewing && (state.reviewing || state.sheetOpen)) setKept(state.reviewing);
  const shown = !state.sheetOpen && (state.reviewing || kept);
  return shown && payment && state.rules ? { payment, rules: state.rules } : null;
}

/**
 * One sheet from Launch to the coin: everything the launch sends, then after Confirm the three transactions and the
 * wallet's prompts, then the coin; after a failure, Resume launching. Without `payment` there is nothing to review.
 */
export function LaunchSheet({ state: editor, payment, onLaunch, onReset }: Readonly<{ state: LaunchState; payment?: LaunchPayment; onLaunch: () => void; onReset?: () => void }>) {
  const state = editor.completedLaunch ? { ...editor, ...editor.completedLaunch } : editor;
  const done = state.publishedLaunchId !== null;
  const recovered = done ? editor.completedLaunch?.recovered ?? launchRecoveredLaunch(editor) : null;
  const leaving = useRef<(() => void) | null>(null);
  const closed = useCallback(() => {
    const current = launchStore.get();
    if (!current.sheetOpen && current.completedLaunch) launchStore.set({ completedLaunch: undefined });
    focusReturnedRecipient();
    const then = leaving.current;
    leaving.current = null;
    then?.();
  }, []);
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  const titleRef = useCallback((node: HTMLHeadingElement | null) => {
    setPortal(node?.closest<HTMLElement>("[data-sheet-scrim], [data-blast-ui]") ?? null);
  }, []);
  const { celebrate } = useDevicePrefs();
  const reducedMotion = useReducedMotion();
  const { current, running, note } = launchSheetProgress(state, done);
  const close = () => {
    if (!running) launchStore.set({ sheetOpen: false, reviewing: false });
  };
  // What needs the creator is behind this sheet: it is gone before the page scrolls and takes focus.
  const leave = (then: () => void) => {
    leaving.current = then;
    launchStore.set({ reviewing: false });
  };
  const reviewAgain = Boolean(state.publishError) && needsReview(state);
  // Back to the review for new figures: the press's plan is let go, and it quotes again.
  const reviewFigures = () => {
    if (running) return;
    launchStore.set({ sheetOpen: false, reviewing: true, payRoute: undefined });
  };
  const [celebration, land] = useLaunchCelebration({ celebrate, done, reducedMotion, running, open: state.sheetOpen });
  const reset = resetWords(state);
  const review = useReview(state, payment);
  const open = state.sheetOpen || (state.reviewing && review !== null);
  const deposit = !done && state.publishError ? state.deposit : null;
  const body = useLaunchSheetTransition(review ? "review" : deposit ? "funding" : "progress", open);
  return (
    <Sheet className={launchSheetClass(state, review !== null)} hasCta labelledBy="lc-sheet-title" onClosed={closed} onRequestClose={close} open={open}>
      <LaunchFlight active={celebration === "flight"} onLanded={land} portal={portal} />
      {running ? null : <SheetClose onClick={close} />}
      {review ? <div className={lcx("lc-review-body")} ref={body}><LaunchReviewForm {...review} dock={(end) => <LaunchDock>{end}</LaunchDock>} onConfirm={onLaunch} onLeave={leave} state={state} titleRef={titleRef} /></div> : <>
      <LaunchSheetBody bodyRef={body} celebration={celebration} current={current} deposit={deposit} done={done} recovered={recovered} state={state} titleRef={titleRef} />
      <LaunchSheetFooter done={done} error={state.publishError} recheck={state.deposit?.quoted === false} launchId={state.publishedLaunchId} note={note}
        // Figures that moved go back to the card, which quotes them again, before the same step resumes.
        reviewAgain={reviewAgain}
        onLaunch={sheetAction(state, reviewAgain, close, reviewFigures, onLaunch)}
        onReset={canLeaveLaunch(state, done) ? onReset : undefined}
        resetLabel={reset.label} resetNote={reset.note}
        returnToDraft={state.saveConflict} />
      </>}
    </Sheet>
  );
}

/**
 * What the sheet's way out says. A launch that has started is not reset by it:
 * that draft stays, because it is the only page that can finish its launch, so
 * nothing here may promise a reset or offer to clear it. A draft that never
 * started publishing really is reset, and keeps the words it always had.
 */
function resetWords(state: LaunchState): Readonly<{ label: string; note: ReactNode }> {
  if (state.publishing) {
    return { label: "Start another coin", note: <TickerText symbols={coinTickers(state)} text={`${coinName(state)} stays here.`} /> };
  }
  return { label: "Reset draft", note: state.dirty ? "Reset clears unsaved edits." : "Reset starts a new draft." };
}

function workerLabel(state: LaunchState) {
  if (!selectedPostQuantum(state)) return null;
  const payment = state.stored?.payment_state;
  return !payment || payment === "waiting" ? "Pay and publish" : "Publish and deliver";
}

function launchSheetProgress(state: LaunchState, done: boolean) {
  // Open and not yet on a step: the wallet is opening, so step 1 is already under way (MA-8), never an idle sheet.
  const opening = state.sheetOpen && state.publishStep === null && state.publishError === null && !done;
  const current = state.publishStep ? LAUNCH_PUBLISH_STEPS.indexOf(state.publishStep) : opening ? 0 : -1;
  const running = state.publishStep !== null && state.publishError === null && !done;
  if (!done && state.publishError && !state.saveConflict && !state.selfAddress) {
    return { current, running, note: "Verify your selected wallet to resume launching." };
  }
  const note = state.deposit || state.saveConflict || (state.dirty && state.publishError !== null) ? null : sheetNote(done, running, opening, state.draft);
  return { current, running, note: running && current === 0 && selectedPostQuantum(state) ? "Blast sends the launch ticket to your wallet after publishing." : note };
}

/** A launch found again after its answer was lost: what happened, and its transaction. */
function RecoveredLaunch({ recovered, state }: Readonly<{ recovered: LaunchRecovered; state: LaunchState }>) {
  return <>
    <p className={cx("snote")} role="status"><TickerText symbols={coinTickers(state)} text={recoveredLaunchText(state.draft.symbol, state.draft.quote_type, recovered)} /></p>
    <TransactionButton digest={recovered.digest} size="md" />
  </>;
}

function LaunchSheetBody({ bodyRef: body, celebration, current, deposit, done, recovered, state, titleRef }: Readonly<{
  bodyRef: RefObject<HTMLDivElement | null>;
  celebration: "scene" | "flight" | null;
  current: number;
  deposit: LaunchState["deposit"];
  done: boolean;
  recovered: LaunchRecovered | null;
  state: LaunchState;
  titleRef: (node: HTMLHeadingElement | null) => void;
}>) {
  if (deposit && state.publishError) {
    return <div ref={body} className={clsx(cx("cr-launch"), lcx("lc-deposit-body"))} data-paused="true">
      <h2 aria-live="polite" className={clsx(cx("cr-launch-title"), lcx("lc-deposit-title"))} id="lc-sheet-title" ref={titleRef} tabIndex={-1}>{deposit.title}</h2>
      <p className={lcx("lc-deposit-summary")} role="alert"><DiagnosticText message={state.publishError} /></p>
      <AddressQrCode address={deposit.address} />
      {deposit.quoted ? <p className={cx("snote")}>Scan to deposit SUI on the Sui network.</p> : null}
      <CopyAddress copyLabel="Copy deposit address" label="Deposit address" value={deposit.address} />
    </div>;
  }
  // The presale's scene, one pose per step: publish coin (0), register currency (1), create the curve with its quote (2), then the seal.
  const stage = done ? 3 : Math.max(current, 0);
  return <div ref={body} className={clsx(cx("cr-launch"), lcx("lc-sheet-body", celebration && "lc-celebration-body"))} data-paused={state.publishError !== null} data-published={done} data-stage={stage}>
    <CreateLaunchScene logo={state.logoUrl} name={state.draft.name} published={done} quoteSymbol={quoteLabel(state.draft.quote_type)} stage={stage} symbol={state.draft.symbol} venue={state.draft.venue} />
    <div className={lcx("lc-sheet-head")}>
      <h2 aria-live="polite" className={cx("cr-launch-title")} id="lc-sheet-title" ref={titleRef} tabIndex={-1}>{sheetTitle(done, state.draft.symbol)}</h2>
    </div>
    {recovered ? <RecoveredLaunch recovered={recovered} state={state} /> : null}
    {!celebration && state.publishError && state.publishCancelled ? <p className={cx("cr-launch-error")} key="cancelled" role="status"><DiagnosticText message={state.publishError} /></p>
      : !celebration && state.publishError ? <p className={cx("cr-launch-error")} key="error" role="alert"><DiagnosticText message={state.publishError} /></p> : null}
    {!done ? <LaunchSheetSteps current={current} done={done} error={state.publishError} symbol={state.draft.symbol} worker={workerLabel(state)} /> : null}
  </div>;
}

/**
 * Not widened to "cannot proceed": inside an open sheet `canStartAnotherLaunchDraft` already requires a failure
 * (`!sheetOpen || publishError !== null`), so the two conditions pick out the same launches here. The launch stuck
 * on a paused pool is reached with this sheet shut, and the page offers it there.
 */
function canLeaveLaunch(state: LaunchState, done: boolean): boolean {
  return !done && Boolean(state.publishError) && canStartAnotherLaunchDraft(state);
}

/** Whether a paused launch would now send something the creator has not read: other figures, or from another wallet. */
function needsReview(state: LaunchState): boolean {
  const otherWallet = Boolean(!state.publishing && state.confirmedBy && state.selfAddress && state.confirmedBy !== state.selfAddress);
  return Boolean(state.reviewAgain) || otherWallet;
}

/** What the paused sheet's button does: close for a save conflict, back to new figures, or resume. */
function sheetAction(state: LaunchState, reviewAgain: boolean, close: () => void, reviewFigures: () => void, onLaunch: () => void): (() => void) | undefined {
  if (state.saveConflict) return close;
  if (reviewAgain) return reviewFigures;
  return state.selfAddress ? onLaunch : undefined;
}

/** The paused sheet's action: back to the draft, back to new figures, a gas recheck, or resume. */
function resumeLabel(returnToDraft: boolean, reviewAgain: boolean, recheck: boolean): string {
  if (returnToDraft) return "Back to draft";
  if (reviewAgain) return "Review again";
  return recheck ? "Recheck gas budget" : "Resume launching";
}

/** The end of the sheet, in reach at every step of a launch. */
function LaunchDock({ children, className }: Readonly<{ children: ReactNode; className?: string }>) {
  return <SheetCta className={className}>{children}</SheetCta>;
}

function LaunchSheetFooter({ done, error, recheck, reviewAgain = false, launchId, note, onLaunch, onReset, resetLabel, resetNote, returnToDraft }: Readonly<{
  recheck: boolean; reviewAgain?: boolean; done: boolean; error: string | null; launchId: string | null; note: string | null;
  onLaunch?: () => void; onReset?: () => void; resetLabel: string; resetNote: ReactNode; returnToDraft: boolean;
}>) {
  return <LaunchDock className={clsx(cx(createSlots.launchAction), lcx(launchSlots.sheetCta))}>
    {note && (!onReset || !onLaunch) ? <p className={cx("snote")}>{note}</p> : null}
    {done ? <KitButtonLink className={lcx(launchSlots.block)} href={`/coin/${launchId}`} size="xl" variant="primary"><ViewCoinLabel /></KitButtonLink>
      : error ? <KitButton className={lcx(launchSlots.block)} disabled={!onLaunch} onClick={onLaunch} size="xl" variant="primary">{resumeLabel(returnToDraft, reviewAgain, recheck)}</KitButton> : null}
    {onReset ? <>
      <p className={cx("snote")}>{resetNote}</p>
      <KitButton className={lcx(launchSlots.block)} onClick={onReset} size="md" variant="default">{resetLabel}</KitButton>
    </> : null}
  </LaunchDock>;
}

function LaunchSheetSteps({ current, done, error, symbol, worker }: Readonly<{ current: number; done: boolean; error: string | null; symbol: string; worker: string | null }>) {
  return <ol aria-label="Launching steps" className={cx("cr-launch-steps")}>
    {LAUNCH_PUBLISH_STEPS.map((step, index) => {
      const complete = done || current > index;
      const active = !done && current === index;
      return <li aria-current={active ? "step" : undefined} data-active={active} data-complete={complete} key={step}>
        <span aria-hidden="true" className={cx("cr-launch-step-icon")}>{complete ? <CheckIcon /> : index + 1}</span>
        <span>{worker && step === "publish_coin" ? worker : <SignLabelText label={launchSignLabel(step, symbol)} />}</span>
        <small>{complete ? "Confirmed" : active ? (error ? "Paused" : "In progress") : index === current + 1 ? "Next" : null}</small>
      </li>;
    })}
  </ol>;
}

function ViewCoinLabel() {
  const { pending } = useLinkStatus();
  return pending ? <LoadingIndicator label="Opening coin">Open coin page</LoadingIndicator> : "Open coin page";
}
