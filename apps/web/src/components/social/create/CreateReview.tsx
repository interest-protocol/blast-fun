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
  const published = state.publishedPresaleId !== null;
  // Once published, the presale's own page is on its way: there is no form to go back to.
  const close = () => {
    if (!published) createStore.set({ reviewOpen: false });
  };
  const publishing = state.publishProgress !== null || state.publishError !== null || state.publishLocked || published;
  return (
    <Sheet className={cx(createSlots.sheet)} hasCta labelledBy="cr-review-title" onRequestClose={close} open={state.reviewOpen && publishing}>
      {published ? null : <SheetClose onClick={close} />}
      {publishing ? <CreatePublishProgress onRetry={onPublish} state={state} /> : null}
    </Sheet>
  );
}
