import type { ShowToast } from "#web/components/blast-ui/Toasts.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import type { LaunchDraftResponse } from "@blast/core/web/contracts/launch.ts";

import type { LaunchApiResult } from "./launch-client";
import { launchStore, setLaunchStep } from "./launch-store";

const NOT_RESET = "Draft not reset";

/**
 * Sends a reset's abandon with the draft version this page saw, so the server
 * keeps a draft saved since (`draft_conflict`) instead of abandoning it unseen.
 * `version` is undefined when the creator chose to reset over a newer save
 * (a held save conflict), and 0 when the draft was never saved; neither is sent.
 */
export async function abandonUnlessSavedSince<Body>(
  abandon: (version?: number) => Promise<LaunchApiResult<Body>>, version: number | undefined,
): Promise<LaunchApiResult<Body>> {
  const answer = await abandon(version || undefined);
  // TODO remove after #1096 is live: until then the backend refuses `version` as an unknown key.
  if (version && answer.status === "refused" && answer.code === "invalid_request") return abandon();
  return answer;
}

/**
 * A reset whose abandon the server refused with `draft_conflict`: the old
 * draft was saved again after this page last read it (another tab, another
 * device, or a save of this page's that landed late), so the server kept it
 * and nothing was reset. The draft is read again in full, because the
 * refusal's copy was answered without this page's capabilities, and put back
 * in the editor.
 *
 * An untouched blank editor gives way at once. One the creator typed in, or
 * that already autosaved, stays until they press "Reload it", which reads the
 * draft again at that moment rather than reopening what was read now.
 */
export async function reloadAfterAbandonConflict(input: Readonly<{
  /** The coin's ticker as this page last showed it, for the copy. */
  symbol: string;
  blankId: string | null;
  read: () => Promise<LaunchApiResult<LaunchDraftResponse>>;
  /** Puts the draft back in the editor; false when the editor would not take it (`adoptLaunchDraft`). */
  open: (body: LaunchDraftResponse) => boolean;
  stillCurrent: () => boolean;
  toast: ShowToast;
}>): Promise<void> {
  const reload = async (when: "now" | "untouched"): Promise<void> => {
    const answer = await input.read();
    if (!input.stillCurrent()) return;
    const savedAgain = `${coinName(answer.status === "ok" ? answer.body.draft.symbol : "", input.symbol)} was saved again after this page loaded it.`;
    const retry = { label: "Reload it", onClick: () => void reload("now") };
    if (answer.status !== "ok") {
      input.toast(NOT_RESET, { tone: "error", sub: diagnosticMessage(`${savedAgain} Nothing was reset, but it couldn’t be reloaded.`, answer), action: retry });
      return;
    }
    if (when === "untouched" && !untouchedBlank(input.blankId)) {
      input.toast(NOT_RESET, { tone: "error", sub: `${savedAgain} Nothing was reset.`, action: retry });
      return;
    }
    if (!input.open(answer.body)) {
      launchStore.set({ staleDraft: true });
      input.toast(NOT_RESET, { tone: "error", sub: diagnosticMessage(`${savedAgain} Nothing was reset, but it couldn’t be reloaded.`, { code: "draft_stale" }) });
      return;
    }
    // The step a fresh load opens on (`loadNewest` keeps the initial first
    // step); Review for a launch already publishing, where Launch resumes it.
    setLaunchStep(answer.body.publishing || answer.body.published_launch_id !== null ? "review" : "coin");
    input.toast(NOT_RESET, { tone: "error", life: 7000, sub: `${savedAgain} Reloaded it; nothing was reset.` });
  };
  await reload("untouched");
}

function untouchedBlank(blankId: string | null): boolean {
  const current = launchStore.get();
  return current.draftId === blankId && !current.dirty && current.version === 0;
}

function coinName(symbol: string, fallback: string): string {
  const ticker = symbol || fallback;
  return ticker ? `$${ticker}` : "Your draft";
}
