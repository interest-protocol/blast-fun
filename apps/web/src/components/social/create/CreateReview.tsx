"use client";

import { Sheet, SheetClose } from "#web/components/blast-ui/Sheet.tsx";

import { createStore, type CreateState } from "./create-store";
import { cx, createSlots } from "./cx";
import { CreatePublishProgress } from "./CreatePublishProgress";

/**
 * The publishing sheet: once Publish is pressed (or saved progress resumes),
 * the creation scene follows each confirmed step until the presale is live.
 * The wallet signs the server's plan one step at a time.
 */
export function CreateReview({ state, onPublish }: Readonly<{ state: CreateState; onPublish?: () => void }>) {
  const close = () => {
    if (state.publishedPresaleId !== null) createStore.startNewDraft();
    else createStore.set({ reviewOpen: false });
  };
  const publishing = state.publishProgress !== null || state.publishError !== null || state.publishLocked || state.publishedPresaleId !== null;
  return (
    <Sheet className={cx(createSlots.sheet)} hasCta labelledBy="cr-review-title" onRequestClose={close} open={state.reviewOpen && publishing}>
      <SheetClose onClick={close} />
      {publishing ? <CreatePublishProgress onRetry={onPublish} state={state} /> : null}
    </Sheet>
  );
}
