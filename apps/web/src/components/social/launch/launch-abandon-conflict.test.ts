import assert from "node:assert/strict";
import test from "node:test";

import type { ToastOptions } from "#web/components/blast-ui/Toasts.tsx";
import type { LaunchDraftResponse } from "@blast/core/web/contracts/launch.ts";

import { reloadAfterAbandonConflict } from "./launch-abandon-conflict";
import type { LaunchApiResult } from "./launch-client";
import { initialLaunchState, launchStore } from "./launch-store";

const BLANK = "00000000-0000-4000-8000-000000000202";
const KEPT = { draft_id: "00000000-0000-4000-8000-000000000101", version: 7 } as LaunchDraftResponse;

/** Runs the reload with the blank editor in `blank` state, and answers what it showed and reopened. */
async function run(read: LaunchApiResult<LaunchDraftResponse>, blank: Readonly<{ dirty: boolean }>, stillCurrent = true) {
  launchStore.reset({ ...initialLaunchState({ rules: null, publish: { available: true, reasons: [] } }), phase: "ready", draftId: BLANK, version: 0, dirty: blank.dirty });
  const toasts: { title: string; options?: ToastOptions }[] = [];
  const reopened: LaunchDraftResponse[] = [];
  await reloadAfterAbandonConflict({
    error: { code: "draft_conflict", draft: { version: 7 } }, blankId: BLANK, read: async () => read,
    reopen: (body) => reopened.push(body), stillCurrent: () => stillCurrent, toast: (title, options) => toasts.push({ title, options }),
  });
  return { toasts, reopened };
}

test("an untouched blank editor gives way to the kept draft, and the toast names its version", async () => {
  const { toasts, reopened } = await run({ status: "ok", body: KEPT, httpStatus: 200 }, { dirty: false });
  assert.deepEqual(reopened, [KEPT]);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0]!.options?.sub, "This draft changed in another tab (version 7). Reloaded it; nothing was abandoned.");
  assert.equal(toasts[0]!.options?.action, undefined);
});

test("typing in the blank editor stays until the creator chooses to reload the kept draft", async () => {
  const { toasts, reopened } = await run({ status: "ok", body: KEPT, httpStatus: 200 }, { dirty: true });
  assert.deepEqual(reopened, []);
  assert.equal(toasts[0]!.options?.sub, "This draft changed in another tab (version 7). Nothing was abandoned.");
  assert.equal(toasts[0]!.options?.action?.label, "Reload it");
  toasts[0]!.options!.action!.onClick();
  assert.deepEqual(reopened, [KEPT]);
});

test("a failed reload still says nothing was abandoned, names the kept version, and carries its code", async () => {
  const { toasts, reopened } = await run({ status: "error", code: "network_unavailable" }, { dirty: false });
  assert.deepEqual(reopened, []);
  assert.equal(toasts[0]!.options?.tone, "error");
  assert.equal(toasts[0]!.options?.sub, "This draft changed in another tab (version 7). Nothing was abandoned; reopen Launch to see it. Code: network_unavailable.");
});

test("a reload that answers after the creator left the account shows nothing", async () => {
  const { toasts, reopened } = await run({ status: "ok", body: KEPT, httpStatus: 200 }, { dirty: false }, false);
  assert.deepEqual([toasts, reopened], [[], []]);
});
