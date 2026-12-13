import { firstBuyMemeOut, type LaunchIssue } from "@blast/core/modules/social/launch/model.ts";
import { groupedExact } from "@blast/core/lib/exact-amount.ts";
import { cetusPaused, CETUS_MOVED_NOTE, CETUS_PAUSED_PUBLISHING } from "#web/lib/cetus-paused.ts";
import { blockedLine } from "../create/create-review-model";
import { amountWith } from "../coins/coin-model";
import { launchGasLabel } from "./launch-funding";
import { launchAmount, quoteLabel } from "./launch-format";
import { issuesOf, QUOTE_PRICE_MISSING, selectedPostQuantum, type LaunchState } from "./launch-store";

/**
 * What to name in "Fix … to launch." — the places a creator can see on the
 * one page, not the wizard's old steps: "the curve" and "the details" named
 * screens that no longer exist. The `details` section covers the links at the
 * top of the card and the description inside About, so the field decides
 * which of the two the sentence names rather than one word covering both.
 */
const FIX_PLACE: Readonly<Record<LaunchIssue["section"], string>> = { coin: "the coin", curve: "graduation", split: "graduation", pool: "the pool", fees: "the fees", details: "the links", buy: "the first buy" };

const fixPlace = (issue: LaunchIssue): string => (issue.path === "description" ? "the description" : FIX_PLACE[issue.section]);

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
  if (waiting) return `${waiting.message}.`;
  return blockedLine(missing, places, "launch") ?? (uploading ? "Wait for the images to finish uploading." : null);
}

/** What a launch with no ticker yet is called in the money sentence. */
const symbolOf = (state: LaunchState) => state.draft.symbol || "tokens";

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

/** Whole tokens, short and rounded down, so "at least" stays true: `1.2M`, `840`. */
const atLeast = (value: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: value >= 1_000 ? 1 : 2, roundingMode: "floor" }).format(value);

/** The one-way door, said once, at the end of the money sentence above Launch (no separate card). */
const LAUNCH_LOCK = "Launching locks the curve and pool.";

/**
 * Launching's money, in one sentence: the first buy and the creation fee that
 * leave the wallet, and the least the first buy receives; the fee alone
 * without a first buy. Then what locks, so the one-way door sits beside
 * Launch. Null until the launch rules load or while the draft has an issue
 * (no figure is guessed).
 */
export function launchCostSentence(state: LaunchState): string | null {
  const { draft, rules } = state;
  if (!rules || issuesOf(state).length > 0) return null;
  const postQuantum = selectedPostQuantum(state);
  const feeMist = BigInt(rules.creation_fee) + BigInt(postQuantum?.fee_mist ?? 0);
  const fee = amountWith(groupedExact({ n: feeMist, scale: 9 }, 9), "SUI");
  const feeLabel = postQuantum ? "launch fee" : "creation fee";
  // A wallet fee goes in the money sentence, never only in a fold: the creator
  // pays launching's network fees (owner ruling 2026-12-05), and with no
  // creation fee and no first buy this line is the only place they are named
  // before Launch. The amount is not known until the server builds each step.
  const gas = postQuantum
    ? "Blast covers publishing gas. Your wallet pays registration and launch gas. "
    : state.networkFees === "wallet" ? (state.publishing ? "Network fees come from your wallet. " : `Keep ${launchGasLabel} available for launch gas. Unused SUI stays in your wallet. `) : "";
  if (draft.first_buy <= 0) return feeMist === 0n ? `${gas}${LAUNCH_LOCK}` : `You pay a ${fee} ${feeLabel}. ${gas}${LAUNCH_LOCK}`;
  const out = atLeast(Number(firstBuyMemeOut(draft, rules)) / 10 ** draft.decimals);
  const buy = amountWith(launchAmount(draft.first_buy), quoteLabel(draft.quote_type));
  return `You pay ${buy}${feeMist === 0n ? "" : ` plus a ${fee} fee`} and get at least ${amountWith(out, symbolOf(state))}. ${gas}${LAUNCH_LOCK}`;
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
