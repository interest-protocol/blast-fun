import type { ShowToast } from "#web/components/blast-ui/Toasts.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import type { LaunchDraftResponse } from "@blast/core/web/contracts/launch.ts";

import type { LaunchApiResult } from "./launch-client";
import { launchStore } from "./launch-store";

const KEPT = "Draft kept";

/**
 * A reset whose abandon the server refused with `draft_conflict`: another tab
 * saved the old draft after this page last read it, so the server kept that
 * newer work (`PUT {abandon, version}`) and nothing was abandoned. The draft is
 * read again in full, because the refusal's copy was answered without this
 * page's capabilities, and put back in the editor with its version named.
 *
 * An untouched blank editor gives way at once; with the creator's typing in
 * it, they choose, as when the coin went live (`draft_published`).
 */
export async function reloadAfterAbandonConflict(input: Readonly<{
  /** The refusal's fields; `draft` is the saved draft the server kept. */
  error: Readonly<Record<string, unknown>>;
  blankId: string | null;
  read: () => Promise<LaunchApiResult<LaunchDraftResponse>>;
  reopen: (body: LaunchDraftResponse) => void;
  stillCurrent: () => boolean;
  toast: ShowToast;
}>): Promise<void> {
  const answer = await input.read();
  if (!input.stillCurrent()) return;
  if (answer.status !== "ok") {
    const version = keptVersion(input.error);
    // The reload failed, so this is an error and carries its code (design system rule 19).
    input.toast(KEPT, { tone: "error", sub: diagnosticMessage(`${changedIn(version)} Nothing was abandoned; reopen Launch to see it.`, answer) });
    return;
  }
  const { body } = answer;
  const current = launchStore.get();
  if (current.draftId === input.blankId && !current.dirty && current.version === 0) {
    input.reopen(body);
    input.toast(KEPT, { sub: `${changedIn(body.version)} Reloaded it; nothing was abandoned.` });
  } else {
    input.toast(KEPT, { sub: `${changedIn(body.version)} Nothing was abandoned.`, action: { label: "Reload it", onClick: () => input.reopen(body) } });
  }
}

const changedIn = (version: number | null) => `This draft changed in another tab${version === null ? "" : ` (version ${version})`}.`;

function keptVersion(error: Readonly<Record<string, unknown>>): number | null {
  const draft = error.draft;
  if (typeof draft !== "object" || draft === null || !("version" in draft)) return null;
  return typeof draft.version === "number" ? draft.version : null;
}
