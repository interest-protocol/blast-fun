import assert from "node:assert/strict";
import test from "node:test";

import type { ToastOptions } from "#web/components/blast-ui/Toasts.tsx";
import type { LaunchDraftResponse } from "@blast/core/web/contracts/launch.ts";

import { abandonUnlessSavedSince, reloadAfterAbandonConflict } from "./launch-abandon-conflict";
import type { LaunchApiResult } from "./launch-client";
import { initialLaunchState, launchStore, type LaunchState } from "./launch-store";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

// Moving the step blurs a focused address field, so it needs a document.
installTestDom();

const BLANK = "00000000-0000-4000-8000-000000000202";
const kept = (change: Partial<LaunchDraftResponse> = {}) => ({
  draft_id: "00000000-0000-4000-8000-000000000101", version: 7, publishing: false, published_launch_id: null,
  draft: { symbol: "PIP" }, ...change,
}) as unknown as LaunchDraftResponse;
const ok = (body: LaunchDraftResponse): LaunchApiResult<LaunchDraftResponse> => ({ status: "ok", body, httpStatus: 200 });
const SAVED_AGAIN = "$PIP was saved again after this page loaded it.";

/** Runs the reload with the blank editor in `blank` state, and answers what it showed, read and opened. */
async function run(reads: LaunchApiResult<LaunchDraftResponse>[], blank: Partial<LaunchState>, options: { stillCurrent?: boolean; opens?: boolean } = {}) {
  launchStore.reset({ ...initialLaunchState({ rules: null, publish: { available: true, reasons: [] } }), phase: "ready", draftId: BLANK, version: 0, dirty: false, step: "details", ...blank });
  const toasts: { title: string; options?: ToastOptions }[] = [];
  const opened: LaunchDraftResponse[] = [];
  let read = 0;
  await reloadAfterAbandonConflict({
    symbol: "OLD", blankId: BLANK, read: async () => reads[Math.min(read++, reads.length - 1)]!,
    open: (body) => { opened.push(body); return options.opens ?? true; },
    stillCurrent: () => options.stillCurrent ?? true, toast: (title, toastOptions) => toasts.push({ title, options: toastOptions }),
  });
  return { toasts, opened, reads: () => read };
}

/** Presses a toast's action and lets its read settle. */
async function press(toast: { options?: ToastOptions } | undefined) {
  toast!.options!.action!.onClick();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test("an untouched blank editor gives way to the kept draft, on the first step a fresh load opens", async () => {
  const { toasts, opened } = await run([ok(kept())], {});
  assert.equal(opened.length, 1);
  assert.equal(launchStore.get().step, "coin", "an editable draft opens where `loadNewest` opens one, not on Review");
  assert.deepEqual(toasts.map(({ title, options }) => [title, options?.sub, options?.action]), [["Draft not reset", `${SAVED_AGAIN} Reloaded it; nothing was reset.`, undefined]]);
  assert.doesNotMatch(toasts[0]!.options!.sub!, /version|abandon|another tab/);
});

test("a kept draft that is publishing reopens on Review, where Launch resumes it", async () => {
  await run([ok(kept({ publishing: true }))], {});
  assert.equal(launchStore.get().step, "review");
});

for (const [why, blank] of [["typed in", { dirty: true }], ["already autosaved", { version: 1 }]] as const) {
  test(`a blank editor the creator ${why} stays; "Reload it" reads the kept draft again when pressed`, async () => {
    const later = kept({ version: 8 });
    const { toasts, opened, reads } = await run([ok(kept()), ok(later)], blank);
    assert.deepEqual(opened, []);
    assert.equal(launchStore.get().draftId, BLANK);
    assert.equal(toasts[0]!.options?.sub, `${SAVED_AGAIN} Nothing was reset.`);
    assert.equal(toasts[0]!.options?.action?.label, "Reload it");
    await press(toasts[0]);
    assert.equal(reads(), 2, "the press reads again instead of reopening what was read before");
    assert.deepEqual(opened, [later]);
  });
}

test("a failed reload says nothing was reset, carries its code, and offers to read again", async () => {
  const { toasts, opened, reads } = await run([{ status: "error", code: "network_unavailable" }, ok(kept())], {});
  assert.deepEqual(opened, []);
  assert.equal(toasts[0]!.options?.tone, "error");
  assert.equal(toasts[0]!.options?.sub, "$OLD was saved again after this page loaded it. Nothing was reset, but it couldn’t be reloaded. Code: network_unavailable.");
  await press(toasts[0]);
  assert.equal(reads(), 2);
  assert.equal(opened.length, 1);
});

test("a kept draft the editor refuses to adopt marks the draft stale and says so with a code", async () => {
  const { toasts } = await run([ok(kept())], {}, { opens: false });
  assert.equal(launchStore.get().staleDraft, true);
  assert.equal(toasts[0]!.options?.tone, "error");
  assert.match(toasts[0]!.options!.sub!, /Nothing was reset, but it couldn’t be reloaded\. Code: draft_stale\./);
});

test("a reload that answers after the creator left the account shows nothing", async () => {
  const { toasts, opened } = await run([ok(kept())], {}, { stillCurrent: false });
  assert.deepEqual([toasts, opened], [[], []]);
});

test("an abandon a backend without versioned abandon refuses is sent once more without the version", async () => {
  const sent: (number | undefined)[] = [];
  const answers = new Map<number | undefined, LaunchApiResult<{ abandoned: true }>>([
    [7, { status: "refused", code: "invalid_request", httpStatus: 400, error: { code: "invalid_request" } }],
    [undefined, { status: "ok", body: { abandoned: true }, httpStatus: 200 }],
  ]);
  const abandon = async (version?: number) => { sent.push(version); return answers.get(version)!; };
  assert.equal((await abandonUnlessSavedSince(abandon, 7)).status, "ok");
  assert.deepEqual(sent, [7, undefined]);

  // Without a version there is nothing to drop, so a refusal stands; so does any other answer to a versioned one.
  sent.length = 0;
  answers.set(undefined, { status: "refused", code: "invalid_request", httpStatus: 400, error: { code: "invalid_request" } });
  assert.equal((await abandonUnlessSavedSince(abandon, undefined)).status, "refused");
  assert.equal((await abandonUnlessSavedSince(abandon, 0)).status, "refused");
  assert.deepEqual(sent, [undefined, undefined]);
  sent.length = 0;
  answers.set(7, { status: "refused", code: "draft_conflict", httpStatus: 409, error: { code: "draft_conflict" } });
  assert.equal((await abandonUnlessSavedSince(abandon, 7)).status, "refused");
  assert.deepEqual(sent, [7]);
});
