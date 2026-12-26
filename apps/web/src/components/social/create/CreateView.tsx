"use client";

import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import clsx from "clsx";
import { useEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";

import { SegLinks } from "#web/components/blast-ui/kit/Seg.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";

import { useBoundaryClock } from "../use-boundary-clock";
import { createStore, issuesOf, type CreateState } from "./create-store";
import { CheckIcon } from "#web/components/blast-ui/Icons.tsx";
import { CreateForm } from "./CreateForm";
import { CreateReview } from "./CreateReview";
import { CreateReviewForm } from "./CreateReviewForm.tsx";
import { goToStep, useStepLocation } from "./create-navigation";
import { CREATE_STEPS, STEP_LABEL, stepDone, stepHash, issueStep, type CreateStep } from "./create-steps";
import { cx, createSlots } from "./cx";
import type { AllowlistActions } from "./AllowlistCard";
import { QuotePicker } from "./QuoteSheet";
import styles from "./create-panel.module.css";

/**
 * The step bar (every Create board): Token · Raise · Details ·
 * Review as the shared `SegLinks`, the current step on the neutral
 * thumb and each finished step before it checked. Each is a link (`#raise`) a plain
 * click opens in place. Under the title, pinned below the top bar while the step scrolls.
 */
function StepBar({ step, issues }: Readonly<{ step: CreateStep; issues: ReturnType<typeof issuesOf> }>) {
  const open = (item: CreateStep) => issues.some((issue) => issueStep(issue) === item);
  return (
    <div className={cx("cr-steps-bar")} data-create-steps="">
      <SegLinks
        aria-label="Steps"
        className={cx(createSlots.steps)}
        fit
        items={CREATE_STEPS.map((item) => ({
          href: stepHash(item),
          label: stepDone(CREATE_STEPS, item, step, open) ? <><CheckIcon strokeWidth={2.2} />{STEP_LABEL[item]}</> : STEP_LABEL[item],
          current: item === step,
          onNavigate: (event) => {
            event.preventDefault();
            if (item !== step) goToStep(item);
          },
        }))}
      />
    </div>
  );
}

/** The pinned step bar sits under the top bar, whose height can change (a wrapped account message on phones). */
function usePinnedOffsets(page: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const root = page.current;
    const bar = root?.querySelector<HTMLElement>("[data-create-steps]");
    const header = document.querySelector<HTMLElement>("[data-shell-topbar]");
    if (!root || !bar) return;
    const measure = () => {
      root.style.setProperty("--cr-nav-height", `${bar.getBoundingClientRect().height}px`);
      if (header) {
        root.style.setProperty("--cr-header-height", `${header.getBoundingClientRect().height}px`);
        root.style.setProperty("--cr-header-top", getComputedStyle(header).top);
      }
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    if (header) observer.observe(header);
    measure();
    return () => observer.disconnect();
  }, [page]);
}

/**
 * A chosen start that passes while the form sits idle (#588): the page's
 * clock (`nowMs`) moves to that moment, so every check of the draft reruns
 * and reads it as past, as the server will, and the Opens field's min and
 * max count from it.
 */
function useStartClock(state: CreateState) {
  const clock = useBoundaryClock(state.draft.start_ms, state.nowMs);
  useEffect(() => {
    if (clock > state.nowMs) createStore.set({ nowMs: clock });
  }, [clock, state.nowMs]);
}

/** The draft read's generic failure: the load error's title already says it, so only its code shows. */
export const DRAFT_NOT_LOADED = "Your draft couldn’t load. Try again.";

/**
 * The Create page: back to Home, the title, the step bar, then the current
 * step in one card, as Launch has it. Loading holds the disabled form; a
 * failed read replaces the step with a state card, and a signed-out viewer
 * gets one under the form (OA-13). Publishing runs in a sheet.
 */
export function CreateView({
  state,
  onLogo,
  onCover,
  onCoverRemove,
  onList,
  allowlistActions,
  onRetry,
  onPublish,
  signIn,
}: Readonly<{
  state: CreateState;
  onLogo: (file: File) => void;
  /** R3-25: the sale's cover picked, and removed. */
  onCover?: (file: File) => void;
  onCoverRemove?: () => void;
  onList: (file: File) => void;
  allowlistActions?: AllowlistActions;
  onRetry: () => void;
  onPublish?: () => void;
  signIn: ReactNode;
}>) {
  const issues = useMemo(() => issuesOf(state), [state]);
  const page = useRef<HTMLDivElement>(null);
  useStartClock(state);
  useStepLocation(state.step);
  usePinnedOffsets(page);
  return (
    <div className={cx("createPage")} data-create-page="" data-step={state.step} ref={page}>
      <PageBack header />
      <PageHeader title={state.step === "review" ? "Review" : "Create a presale"} />
      <StepBar step={state.step} issues={issues} />
      <div aria-label={STEP_LABEL[state.step]} className={cx("cr-body")} data-create-step={state.step} role="group" tabIndex={-1}>
        {/* A draft that couldn’t load replaces the step (as Launch does): no blank form to fill and nothing to continue. */}
        {state.phase === "error" ? (
          <EmptyState action={<KitButton size="sm" onClick={onRetry}>Try again</KitButton>} framed role="alert" title="Your draft couldn’t load">
            <DiagnosticCode generic={DRAFT_NOT_LOADED} message={state.errorMessage ?? diagnosticMessage(DRAFT_NOT_LOADED)} />
          </EmptyState>
        ) : state.phase === "gone" ? (
          <EmptyState action={<KitButton onClick={() => createStore.replaceGoneDraft()} size="xs">{state.dirty ? "Save as a new draft" : "Start a new one"}</KitButton>} framed role="alert" title="This draft no longer exists" />
        ) : (
          <div className={clsx(kitSlots.card, styles.panel)}>
            <CreateForm allowlistActions={allowlistActions} issues={issues} onCover={onCover} onCoverRemove={onCoverRemove} onList={onList} onLogo={onLogo} state={state} />
            {state.step === "review" ? <CreateReviewForm issues={issues} onPublish={onPublish} state={state} /> : null}
          </div>
        )}
        {/* It comes once the account is read, so it stands under the form and moves nothing. */}
        {state.phase === "visitor" ? <EmptyState action={signIn} framed icon={null} title="Sign in to save your draft" /> : null}
      </div>
      <CreateReview onPublish={onPublish} state={state} />
      <QuotePicker state={state} />
    </div>
  );
}
