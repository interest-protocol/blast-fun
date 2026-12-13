import type { LaunchIssue } from "@blast/core/modules/social/launch/model.ts";
import { cetusPaused, CETUS_MOVED_NOTE, CETUS_PAUSED_PUBLISHING } from "#web/lib/cetus-paused.ts";
import { blockedLine } from "../create/create-review-model";
import { isCreatorRecipientIssue, QUOTE_PRICE_MISSING, type LaunchState } from "./launch-store";

/**
 * What to name in "Fix … to launch." — the places a creator can see on the
 * one page, not the wizard's old steps: "the curve" and "the details" named
 * screens that no longer exist. The `details` section covers the links at the
 * top of the card and the description inside About, so the field decides
 * which of the two the sentence names rather than one word covering both.
 */
const FIX_PLACE: Readonly<Record<LaunchIssue["section"], string>> = { coin: "the coin", curve: "graduation", split: "graduation", pool: "the pool", fees: "the fees", details: "the links", buy: "the first buy" };

const fixPlace = (issue: LaunchIssue): string => {
  if (isCreatorRecipientIssue(issue)) return "the fee recipient";
  return issue.path === "description" ? "the description" : FIX_PLACE[issue.section];
};

/**
 * Why Launch is disabled, in one line that names only what is missing:
 * "Add a name and a logo to launch.", "Fix the pool fees to launch.". Null
 * while Launch is open, loading or already launching.
 */
export function launchBlockedReason(state: LaunchState, issues: readonly LaunchIssue[]): string | null {
  if (state.saveConflict) return "Resolve the saved-draft conflict before launching.";
  if (state.phase !== "ready" || state.publishedLaunchId) return null;
  if (!state.selfAddress && (state.publishing || issues.length === 0)) return "Verify your selected wallet to launch.";
  // The page note says it too, but on a phone it can scroll away above the sticky Launch.
  if (state.publishing) return cetusPaused() && state.draft.venue === "cetus" ? CETUS_PAUSED_PUBLISHING : null;
  const { draft } = state;
  const missing = [
    draft.name.trim() ? null : "a name",
    draft.symbol.trim() ? null : "a ticker",
    state.logoUrl || state.logoPreview ? null : "a logo",
  ].filter((item): item is string => item !== null);
  const named = new Set(["logo", ...(draft.name.trim() ? [] : ["name"]), ...(draft.symbol.trim() ? [] : ["symbol"])]);
  const places = [...new Set(issues.filter((issue) => !named.has(issue.path)).map(fixPlace))];
  const uploading = state.logoPreview !== null || state.coverPreview !== null;
  // A coin the page has no price for can never launch, whatever the creator
  // types: "Fix the curve" sends them to fields that are already right. Its own
  // issue says what is wrong and what to do, so it is the line.
  const waiting = issues.find((issue) => issue.message === QUOTE_PRICE_MISSING);
  if (waiting) return "Waiting for a price. Try another pair.";
  return blockedLine(missing, places, "launch") ?? (uploading ? "Wait for the images to finish uploading." : null);
}

/**
 * How a sentence names the coin being launched: its ticker where it has one.
 * Written `$PIP`, which `TickerText` sets in the shared class at the render
 * site, so a long ticker wraps inside itself rather than past the card.
 */
export const coinName = (state: Pick<LaunchState, "draft">) => (state.draft.symbol ? `$${state.draft.symbol}` : "Your coin");

/**
 * The spellings of this coin's ticker that `TickerText` should set in the
 * shared class: `$PIP` first, so the dollar sign is kept inside the ticker
 * and can never wrap away from it, and the bare `PIP` an amount is followed
 * by. Empty for a coin with no ticker yet, so nothing matches a lone `$`.
 */
export const coinTickers = (state: Pick<LaunchState, "draft">): readonly string[] =>
  (state.draft.symbol ? [`$${state.draft.symbol}`, state.draft.symbol] : []);

/** Whether Launch does nothing: no draft to launch, or one already launched. */
export function launchPublishBlocked(state: LaunchState, ready: boolean): boolean {
  // Launching again is how a publishing draft resumes, which is what a creator
  // who just lowered their first buy presses: `runLaunch` resumes from the
  // steps already on chain. Only a launch that exists ends the action.
  return !ready || !state.selfAddress || state.phase !== "ready" || state.saveConflict || state.checkingDraftEdit || state.publishedLaunchId !== null || state.logoPreview !== null || state.coverPreview !== null;
}

/**
 * The line above a publishing draft. Here rather than in `LaunchScreen`
 * because it is a sentence, not a component: its own test reads it without a
 * wallet and a page context, and a test that needs half the app to assert one
 * sentence ends up asserting nothing.
 */
export function publishingNote(state: Pick<LaunchState, "publishing" | "publishedLaunchId" | "step" | "draft" | "venueMoved">): string | null {
  if (!state.publishing) return state.venueMoved ? CETUS_MOVED_NOTE : null;
  if (state.publishedLaunchId !== null) return "This coin is live. Its launch settings are fixed.";
  // Why a paused venue is not named here: the reason line under Launch says
  // it, and on a 390 screen the two sentences landed in one scroll. But this
  // note must not contradict that line — inviting a resume the page is about
  // to refuse is worse than saying less.
  // "These settings are fixed" was not true of the whole screen: a publishing
  // draft refuses every edit except the first buy (`launch-store.ts`, owner
  // ruling 2026-12-05), and that field is deliberately open — it is how a
  // creator who cannot fund the buy they picked still finishes. Measured on
  // dev: the field is outside every locked fieldset and takes the caret, under
  // a line claiming the settings were frozen. Name what can change, and still
  // do not invite a resume this venue is about to refuse.
  // Name the coin that is waiting and what it waits on. "Launching has
  // started" told a creator with one launch stuck nothing they did not
  // already know, and nothing about which coin was holding the page.
  // "Is launching" and not "is published": `publishing` means a publish
  // transaction was built and saved (`publication` server-side), which is not
  // the same as a coin on chain — the field that would prove that,
  // `coin_published`, is declared in the contract and sent by no server on
  // dev. Say what the page can keep.
  if (cetusPaused() && state.draft.venue === "cetus") return `${coinName(state)} is launching and waits on its pool. Only your first buy can still change.`;
  // One page, one way on: the settings are fixed, the first buy is not, and
  // Launch resumes from the step the chain is already on.
  return "Launching has started. You can lower your first buy and resume.";
}
