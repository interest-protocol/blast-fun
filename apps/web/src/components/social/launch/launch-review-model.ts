import { pct, type LaunchIssue } from "@blast/core/modules/social/launch/model.ts";
import { cetusPaused, CETUS_MOVED_NOTE, CETUS_PAUSED_PUBLISHING } from "#web/lib/cetus-paused.ts";
import { supplyTotalBps } from "./launch-form-model";
import { isCreatorRecipientIssue, type LaunchState } from "./launch-store";

/** What to name in "Fix … to launch": places a creator can see on the one page. */
const FIX_PLACE: Readonly<Record<LaunchIssue["section"], string>> = { coin: "the coin", curve: "graduation", split: "the supply", pool: "the pool", fees: "the fees", details: "the links", buy: "the first buy" };

/** The coin's own words, each named by its field: "Fix the name to launch". */
const FIX_WORDS: Readonly<Record<string, string>> = { name: "the name", symbol: "the ticker", description: "the description", tagline: "the tagline" };

function fixPlace(issue: LaunchIssue): string {
  if (isCreatorRecipientIssue(issue)) return "the fee recipient";
  if (issue.path.startsWith("recipients.")) return "the team wallets";
  return FIX_WORDS[issue.path] ?? FIX_PLACE[issue.section];
}

/** The supply adds up to more than 100% and nothing else is wrong. */
function overSupply({ draft, rules }: LaunchState, issues: readonly LaunchIssue[]): string | null {
  const over = rules && issues.every((issue) => issue.path === "recipients") ? supplyTotalBps(draft, rules) - 10_000 : 0;
  return over > 0 ? `Reduce supply by ${pct(over)}` : null;
}

/** "a, b and c". */
export const listed = (items: readonly string[]) => items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0] ?? "";

/**
 * What the form still misses, in the words of the Launch button: "Add name and logo",
 * "Fix the pool fees to launch". Null while nothing is missing, or the launch is under way.
 */
export function launchBlockedReason(state: LaunchState, issues: readonly LaunchIssue[]): string | null {
  if (state.logoFailed) return "Upload the logo again";
  if (state.phase !== "ready" || state.publishedLaunchId) return null;
  // The page note says it too, but on a phone it can scroll away above the sticky Launch.
  if (state.publishing) return cetusPaused() && state.draft.venue === "cetus" ? CETUS_PAUSED_PUBLISHING : null;
  const { draft } = state;
  const missing = [
    draft.name.trim() ? null : "name",
    draft.symbol.trim() ? null : "ticker",
    state.logoUrl || state.logoPreview ? null : "logo",
  ].filter((item): item is string => item !== null);
  if (missing.length) return `Add ${listed(missing)}`;
  const places = [...new Set(issues.map(fixPlace))];
  const uploading = state.logoPreview !== null || state.coverPreview !== null;
  // Nothing about a price is here. #638 reworded this block to "Waiting for a price. Try another pair.";
  // Jose ruled later the same day that no price condition may stop a launch, so the block goes rather
  // than gets better words. A coin the page has no price for launches on the amounts the creator set.
  if (places.length) return overSupply(state, issues) ?? `Fix ${listed(places)} to launch`;
  return uploading ? "Wait for the images to upload" : null;
}

/**
 * How a sentence names the coin being launched: its ticker where it has one.
 * Written `$PIP`, which `TickerText` sets in the shared class at the render
 * site, so a long ticker wraps inside itself rather than past the card.
 */
/** Where a coin already on chain finishes its launch: a refused reset and a coin recovered after one say the same. */
export const COIN_STAYS_ADVICE = "Finish its launch from Review.";

export const coinName = (state: Pick<LaunchState, "draft">) => (state.draft.symbol ? `$${state.draft.symbol}` : "Your coin");

/**
 * The spellings of this coin's ticker that `TickerText` should set in the
 * shared class: `$PIP` first, so the dollar sign is kept inside the ticker
 * and can never wrap away from it, and the bare `PIP` an amount is followed
 * by. Empty for a coin with no ticker yet, so nothing matches a lone `$`.
 */
export const coinTickers = (state: Pick<LaunchState, "draft">): readonly string[] =>
  (state.draft.symbol ? [`$${state.draft.symbol}`, state.draft.symbol] : []);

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
