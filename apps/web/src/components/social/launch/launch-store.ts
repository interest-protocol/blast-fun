import type { LaunchFundingError } from "./launch-funding.ts";
import type { LaunchPayPlan, LaunchPayRoute } from "./launch-pay-plan.ts";
import { landOnField } from "#web/components/blast-ui/kit/land-on-field.ts";
import { cetusPaused, CETUS_PAUSED_CHOOSE, CETUS_PAUSED_PUBLISHING, pausedCetusRules } from "#web/lib/cetus-paused.ts";
import { afterPanelsOpen } from "./launch-reveal";
import { focusNextFrame } from "#web/lib/deferred-focus.ts";
import { blurAllocationAddress } from "#web/lib/sui-address-input.ts";

import { useEffect, useSyncExternalStore } from "react";

import type { SocialSaleCover } from "@blast/core/web/contracts/sales.ts";
import type { LaunchDraftResponse, LaunchPageContext, LaunchPublishStepKind, LaunchRecovered, LaunchRecoveredDraft, LaunchRefund } from "@blast/core/web/contracts/launch.ts";
import { blankLaunchDraft, launchAmountDecimals, parseLaunchDraft, launchAmountsForTarget, launchDefaultAmounts, launchIssues, launchMaxAmount, launchQuote, launchVenueTiers, LAUNCH_DEFAULT_RAISE_USD, LAUNCH_VENUES, poolQuoteBps, sameLaunchDraft, type LaunchDraft, type LaunchIssue, type LaunchRules, type LaunchSection } from "@blast/core/modules/social/launch/model.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import { compareExact, divideExact, exactDecimal, exactText, multiplyExact } from "@blast/core/web/exact-amount.ts";
import { fieldNumber } from "@blast/core/web/format.ts";

import { coinTextIssues } from "@blast/core/modules/social/create/coin-text-policy.ts";

/**
 * `/launch`'s state: the account's draft as typed (saved after a pause), the
 * rules it is checked against, which step is open, and publishing. The form, preview and publishing sheet read the same draft.
 */

export const LAUNCH_STEPS = ["coin", "curve", "details", "review"] as const;
export type LaunchStep = (typeof LAUNCH_STEPS)[number];
export const LAUNCH_STEP_LABEL: Readonly<Record<LaunchStep, string>> = { coin: "Coin", curve: "Curve", details: "Details", review: "Review" };
const SECTION_STEP: Readonly<Record<LaunchSection, LaunchStep>> = { coin: "coin", curve: "curve", split: "curve", pool: "curve", fees: "curve", details: "details", buy: "review" };
export const stepOfIssue = (issue: Pick<LaunchIssue, "section">): LaunchStep => SECTION_STEP[issue.section];

export type LaunchDraftImages = Readonly<{ logoUrl: string | null; cover: SocialSaleCover | null }>;

export type LaunchState = Readonly<{
  /** `off`: launching is unavailable for this deployment; `visitor`: signed out. */
  phase: "loading" | "ready" | "visitor" | "error" | "off";
  errorMessage: string | null;
  context: LaunchPageContext;
  rules: LaunchRules | null;
  /** A stored Cetus draft was moved to Bluefin on load while Cetus is paused (`cetus-paused.ts`). */
  venueMoved: boolean;
  draftId: string | null;
  version: number;
  /** Advances when a new page, read, or conflict replaces the form, not on autosave. */
  draftEpoch: number;
  /** Changes when the editor resets, not when it reconciles within the active session. */
  editorEpoch: number;
  /** Discard inactive recipient inputs when clearing or undoing a draft. */
  resetRevision: number;
  /** Creator edits, not price-driven amount fills. */
  editRevision: number;
  /** The route reopened before the owner or their outstanding saves settled. Hide the prior rail. */
  reopening: boolean;
  draft: LaunchDraft;
  raiseMinimum: Readonly<{ quoteType: string; amount: number }> | null;
  /**
   * The quote whose default amounts wait for its price: set on a new draft, on
   * a coin switch, and when a stored draft comes back with both amounts empty
   * and untouched; cleared once they fill, once the creator types one, or when
   * a stored draft with amounts loads.
   */
  amountsFor: string | null;
  /** A price read settled without usable defaults. Both amounts remain editable. */
  unpricedQuote: string | null;
  /**
   * The quote coin whose two amounts **this page filled, in this session**
   * (`fillLaunchAmounts`). Only that earns the card's "suggested from" line: a
   * draft read resets `amountsTyped` (`use-launch-draft.ts`), so after a save
   * and a reload that mark alone would have the card claim the creator's own
   * typed figures as its suggestion. Cleared by a coin switch, a typed amount,
   * a draft arriving, a reset and a restore — everything except filling them.
   */
  suggestedQuote: Readonly<{ type: string; atMinimum: boolean }> | null;
  /** Latest admitted server response, including fields hidden by newer local edits. */
  stored: LaunchDraftResponse | null;
  /** Local content is not yet confirmed saved. */
  dirty: boolean;
  /**
   * An edit or publish attempt failed and the stored draft could not be
   * reconciled. Until it is, do not reset it or sign against it.
   */
  staleDraft: boolean;
  /** A different stored version could not be reconciled without discarding local work. */
  saveConflict: boolean;
  logoUrl: string | null;
  logoPreview: string | null;
  logoFailed: boolean;
  cover: SocialSaleCover | null;
  coverPreview: string | null;
  coverRemoving: boolean;
  /** Images still awaiting the same save acknowledgement as the form fields. */
  pendingImages: LaunchDraftImages | null;
  /** An explicit reset waiting to be saved, ahead of the typing debounce. */
  pendingReset: string | null;
  coinType: string | null;
  publishing: boolean;
  selectPostQuantum?: boolean;
  checkingDraftEdit: boolean;
  accountId: string | null;
  /** The account's publishing wallet and who pays its network fees. */
  selfAddress: string | null;
  networkFees: "blast" | "wallet" | null;
  /**
   * Who signs for the publishing wallet: `privy` is the account's Blast wallet, the only one that
   * may pay the launch from another coin; `wallet` (a wallet session) and null keep paying directly.
   */
  walletSigner?: "privy" | "wallet" | null;
  /** The wallet that will sign is still being looked up. */
  checkingWallet: boolean;
  /**
   * The plan a press swapped with, and what it was pressed for: a resumed launch is held to it
   * until "Review again", an unlock, or another draft or wallet clears it (`reviewedRouteOf`).
   */
  pressedRoute?: PressedRoute;
  /** The reviewed payment of a Blast wallet short of the fee's SUI or the first buy's coin (`launch-pay-plan.ts`). */
  payRoute?: LaunchPayRoute;
  /** The paused launch stopped on figures that moved: its primary action goes back to review them. */
  reviewAgain?: boolean;
  step: LaunchStep;
  /** Fields visited for amount defaults, and whether the creator requested validation. */
  touched: ReadonlySet<string>;
  reviewed: boolean;
  /**
   * Whether the creator typed one of the two raise amounts. `touched` is set
   * on leaving a field, so tabbing through the Curve step marks it; only these
   * two fields are written by the page itself, so only they need telling
   * apart. A stored draft loads as untyped, because an amount the price filled
   * before it was saved looks the same as one the creator wrote.
   */
  amountsTyped: boolean;
  /** The review is open: everything the launch sends, before Confirm. Nothing is under way yet, unlike `sheetOpen`. */
  reviewing: boolean;
  /** What the last Confirm agreed to: a paused launch that would now send anything else is reviewed again. */
  confirmed?: ConfirmedLaunch;
  sheetOpen: boolean;
  publishStep: LaunchPublishStepKind | null;
  publishError: string | null;
  /** The pause in `publishError` is a no in the wallet (a calm status, not an alert). */
  publishCancelled: boolean;
  deposit: LaunchFundingError["deposit"] | null;
  publishedLaunchId: string | null;
  /** The completed coin shown above a new, independent draft until the sheet closes. */
  completedLaunch?: Readonly<{ publishedLaunchId: string; draft: LaunchDraft; logoUrl: string | null; recovered?: LaunchRecovered }>;
  /** The draft list's recent recoveries (`recovered`, behind `launch_recovery`): kept for a blank editor, replaced by the next list read, never dismissed. */
  recoveredDrafts: readonly LaunchRecoveredDraft[];
  /** Refund digests whose notice the creator dismissed in this tab (also kept in local storage). */
  dismissedRefunds: readonly string[];
  receiptError?: string | null;
  /** Undefined while restoring progress, null if no paid step was found. */
  receipt?: Readonly<{ launchId: string | null; coinPublished?: boolean; unconfirmed?: boolean }> | null;
  /** Validation and Undo can reveal the relevant section. */
  advancedOpen: boolean;
  recipientOpen: boolean;
  returnToRecipient: boolean;
  missingCreatorX: string | null;
  advancedTab: LaunchAdvancedRow;
  descriptionOpen: boolean;
}>;

const DEFAULT_QUOTE = SUI_COIN_TYPE;
/** The raise floor only stops a zero or tiny raise (Jose, 2026-12-03). The default raise (about $3,000) clears it while SUI is under $6. */
const MIN_RAISE_SUI = 500;
const MIN_POOL_BPS = 7_000;

/**
 * A coin as the page offers it before the creator types: empty name, symbol
 * and description, the standard curve and fees, and a pool the venue admits.
 * The raise target and starting liquidity are not here, because they come from
 * the raise coin's price (`LaunchAmounts` fills them once `amountsFor` is set).
 */
export function defaultLaunchDraft(rules: LaunchRules | null): LaunchDraft {
  const quote = rules?.quotes[0] ?? DEFAULT_QUOTE;
  // The creator-fee field starts as the wallet default, so the first save tells the server this client renders it.
  const blank: LaunchDraft = { ...blankLaunchDraft(quote), creator_fee_recipient: "" };
  // This file makes such a draft as it loads, when there may be no coin list. It is never saved or compared.
  if (!rules) return blank;
  // Parsed, so the key sits where a saved draft has it: drafts are compared as JSON.
  const draft = parseLaunchDraft(blank);
  return { ...draft, ...compatibleLaunchPool(draft, rules, quote) };
}

export function matchesStoredDraft(left: LaunchState["draft"], right: LaunchState["draft"]): boolean {
  try {
    return sameLaunchDraft(parseLaunchDraft(left), parseLaunchDraft(right));
  } catch {
    return false;
  }
}

export function selectedPostQuantum(state: Pick<LaunchState, "stored" | "selectPostQuantum" | "publishing" | "context">) {
  return state.stored?.post_quantum ?? (state.selectPostQuantum && !state.publishing ? state.context.post_quantum : undefined);
}

/** Blast's price for launching a coin, as `rules.creation_fee` includes it; undefined from a server that quotes none. */
export function launchFeeOf(state: Pick<LaunchState, "stored" | "context">): string | undefined {
  return (state.stored ?? state.context).launch_fee;
}

/** What creating the launch costs beside any post-quantum price, which replaces Blast's launch price. */
export function creationFeeOf(state: Parameters<typeof selectedPostQuantum>[0] & Pick<LaunchState, "rules">): bigint {
  const creationFee = BigInt(state.rules?.creation_fee ?? 0);
  return selectedPostQuantum(state) ? creationFee - BigInt(launchFeeOf(state) ?? 0) : creationFee;
}

export function initialLaunchState(context: LaunchPageContext): LaunchState {
  const rules = context.rules ? pausedCetusRules(context.rules) : null;
  const draft = defaultLaunchDraft(rules);
  const quote = draft.quote_type;
  return {
    phase: context.publish.available ? "loading" : "off",
    errorMessage: null,
    context,
    rules,
    venueMoved: false,
    draftId: null,
    version: 0,
    draftEpoch: 0,
    editorEpoch: 0,
    resetRevision: 0,
    editRevision: 0,
    reopening: false,
    draft,
    raiseMinimum: null,
    amountsFor: quote,
    unpricedQuote: null,
    suggestedQuote: null,
    stored: null,
    dirty: false,
    staleDraft: false,
    saveConflict: false,
    logoUrl: null,
    logoPreview: null,
    logoFailed: false,
    cover: null,
    coverPreview: null,
    coverRemoving: false,
    pendingImages: null,
    pendingReset: null,
    coinType: null,
    publishing: false,
    checkingDraftEdit: false,
    accountId: null,
    selfAddress: null,
    checkingWallet: true,
    networkFees: null,
    step: "coin",
    touched: new Set(),
    reviewed: false,
    amountsTyped: false,
    reviewing: false,
    sheetOpen: false,
    publishStep: null,
    publishError: null,
    publishCancelled: false,
    deposit: null,
    publishedLaunchId: null,
    recoveredDrafts: [],
    dismissedRefunds: [],
    advancedOpen: false,
    recipientOpen: false,
    returnToRecipient: false,
    missingCreatorX: null,
    advancedTab: "curve",
    descriptionOpen: false,
  };
}

/** Preserve a valid selection; otherwise choose a supported venue and fee together. */
export function compatibleLaunchPool(draft: LaunchDraft, rules: LaunchRules, quoteType: string) {
  const venue = launchVenueTiers(rules, draft.venue, quoteType).length
    ? draft.venue
    : LAUNCH_VENUES.find((candidate) => launchVenueTiers(rules, candidate, quoteType).length) ?? draft.venue;
  const fees = launchVenueTiers(rules, venue, quoteType);
  return { venue, pool_fee: fees.some(([, fee]) => fee === draft.pool_fee) ? draft.pool_fee : fees.at(-1)?.[1] ?? draft.pool_fee };
}

/** A stored Cetus draft opens on Bluefin while Cetus is paused (`cetus-paused.ts`), and is saved back. */
export function pausedCetusLaunchDraft(draft: LaunchDraft, rules: LaunchRules): LaunchDraft {
  if (!cetusPaused() || draft.venue !== "cetus") return draft;
  const pool = compatibleLaunchPool(draft, rules, draft.quote_type);
  return pool.venue === draft.venue ? draft : { ...draft, ...pool };
}

/**
 * A stored TSUI draft opens on SUI once TSUI is no longer admitted: same
 * decimals and price, so its amounts stay right. Any other delisted coin keeps
 * the "Pick another" issue rather than being rewritten with the wrong unit.
 */
export function admittedLaunchDraft(draft: LaunchDraft, rules: LaunchRules): LaunchDraft {
  const quote = quotePriceType(draft.quote_type);
  if (quote === draft.quote_type || rules.quotes.includes(draft.quote_type) || !rules.quotes.includes(quote)) return draft;
  return { ...draft, quote_type: quote, ...compatibleLaunchPool(draft, rules, quote) };
}

/** What a press's swap plan was made for: the draft, the wallet, and the amounts it pays. */
export type PressedFor = Readonly<{ draftId: string; selfAddress: string; quoteType: string; creationFee: string; buy: string }>;
/** The terms a launch is confirmed on, and the plan it swaps with; null when the wallet pays directly. */
export type LaunchAgreement = Pick<LaunchState, "selfAddress" | "draft" | "logoUrl" | "cover" | "rules" | "stored" | "context" | "selectPostQuantum" | "publishing">;
export type ConfirmedLaunch = LaunchAgreement & Readonly<{ route: LaunchPayPlan | null }>;
export type PressedRoute = Readonly<{ plan: LaunchPayPlan; for: PressedFor }>;

/**
 * What an unlocked draft drops: the paused sheet, and the press's figures with their "Review again"
 * (they were for the locked draft; whatever is edited now is reviewed afresh).
 */
export const DRAFT_UNLOCKED = Object.freeze({
  sheetOpen: false, publishError: null, publishStep: null, deposit: null, pressedRoute: undefined, reviewAgain: false,
} satisfies Partial<LaunchState>);

const SERVER_STATE: LaunchState = { ...initialLaunchState({ rules: null, publish: { available: false, reasons: ["launch_config"] } }), phase: "loading" };
let state: LaunchState = SERVER_STATE;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export const launchStore = Object.freeze({
  get: (): LaunchState => state,
  set(change: Partial<LaunchState>): void {
    const previous = state;
    // A new message is an alert unless its writer says it is a no in the wallet.
    state = { ...state, ...("publishError" in change ? { publishCancelled: false } : {}), ...change };
    if (previous.selfAddress !== state.selfAddress || previous.draftEpoch !== state.draftEpoch || previous.draftId !== state.draftId) {
      state = { ...state, receipt: undefined, receiptError: null };
    }
    // What was being reviewed is gone, so its Confirm goes with it.
    if (state.reviewing && (previous.selfAddress !== state.selfAddress || previous.draftEpoch !== state.draftEpoch || previous.draftId !== state.draftId)) {
      state = { ...state, reviewing: false };
    }
    // A press's figures belong to its draft and wallet. Not keyed on `draftEpoch`: a failed press's
    // read-back bumps it, and that resume must stay held to its press.
    if (previous.selfAddress !== state.selfAddress || previous.draftId !== state.draftId) {
      state = { ...state, pressedRoute: undefined, reviewAgain: false };
    }
    // A review shows today's figures, so its Confirm is held to those and not to an earlier press's.
    if (state.reviewing && !previous.reviewing) state = { ...state, pressedRoute: undefined, reviewAgain: false };
    if (state.deposit && state.deposit.address !== state.selfAddress) {
      state = { ...state, deposit: null, publishError: null, publishCancelled: false, publishStep: null, sheetOpen: false };
    }
    emit();
  },
  reset(next: LaunchState): void {
    state = { ...next, draftEpoch: state.draftEpoch + 1, editorEpoch: state.editorEpoch + 1 };
    emit();
  },
  edit(change: (draft: LaunchDraft) => LaunchDraft): void {
    if (state.checkingDraftEdit || state.publishedLaunchId !== null) return;
    const draft = change(state.draft);
    // A publishing draft's coin is on chain: only the creator's own first buy
    // can still change (owner ruling 2026-12-05), which is how a creator who
    // cannot fund the one they picked still finishes launching.
    if (state.publishing && !sameLaunchDraft({ ...state.draft, first_buy: draft.first_buy }, draft)) return;
    // Typing the stored value again is not an edit: a save it would queue
    // writes nothing, and on a publishing draft it is refused and retried.
    if (sameLaunchDraft(state.draft, draft)) return;
    const changedRecipient = draft.creator_fee_recipient !== state.draft.creator_fee_recipient || draft.creator_x_handle !== state.draft.creator_x_handle;
    state = { ...state, draft, dirty: true, editRevision: state.editRevision + 1, missingCreatorX: changedRecipient ? null : state.missingCreatorX };
    emit();
  },
  touch(path: string): void {
    if (state.touched.has(path)) return;
    state = { ...state, touched: new Set([...state.touched, path]) };
    emit();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
});

/**
 * Launching, as the page wires it: the right column is a separate route
 * slot, so its button reaches the page's publishing action through this slot.
 * Null while no page can launch.
 */
let launchAction: (() => void) | null = null;
export const launchPublishAction = Object.freeze({
  get: () => launchAction,
  set(action: (() => void) | null): void {
    launchAction = action;
  },
});

export function useLaunchState(): LaunchState {
  return useSyncExternalStore(launchStore.subscribe, launchStore.get, () => SERVER_STATE);
}

/**
 * The raise floor in the coin on screen, or null where no price gives one.
 * In SUI it is the 500 itself; in any other coin it is the converted figure
 * the page last worked out from the launch price snapshot.
 */
export function raiseFloorOf(current: Pick<LaunchState, "draft" | "raiseMinimum">): number | null {
  const { draft, raiseMinimum } = current;
  if (quotePriceType(draft.quote_type) === SUI_COIN_TYPE) return MIN_RAISE_SUI;
  return raiseMinimum?.quoteType === draft.quote_type ? raiseMinimum.amount : null;
}

/** Convert the SUI floor, rounding up to the places the money field accepts (`launchAmountDecimals`). */
export function minimumQuoteTarget(suiUsd: string | null, quoteUsd: string | null, places: number): number | null {
  const sui = exactDecimal(suiUsd);
  const quote = exactDecimal(quoteUsd);
  if (!sui?.n || !quote?.n) return null;

  const minimumUsd = multiplyExact({ n: BigInt(MIN_RAISE_SUI), scale: 0 }, sui);
  const roundedDown = divideExact(minimumUsd, quote, places)!;
  const needsRounding = compareExact(multiplyExact(roundedDown, quote), minimumUsd) < 0;
  const amount = Number(exactText({ ...roundedDown, n: roundedDown.n + (needsRounding ? 1n : 0n) }));
  return Number.isFinite(amount) ? amount : null;
}

/** The amounts priced in the raise coin: a coin switch empties them and forgets they were touched. */
const AMOUNT_PATHS = ["virtual_quote", "graduation_target", "first_buy"];
/** The amounts that get a default (first buy has none). */
const DEFAULT_PATHS = ["virtual_quote", "graduation_target"];

/**
 * Raising in another coin: the amounts were in the old coin, so they empty and
 * the new coin's defaults fill them once its price is known.
 */
export function switchLaunchQuote(quoteType: string, rules: LaunchRules): void {
  if (state.publishing || state.draft.quote_type === quoteType) return;
  launchStore.edit((draft) => ({ ...draft, quote_type: quoteType, ...compatibleLaunchPool(draft, rules, quoteType), virtual_quote: 0, graduation_target: 0, first_buy: 0 }));
  launchStore.set({ amountsFor: quoteType, raiseMinimum: null, unpricedQuote: null, suggestedQuote: null, amountsTyped: false, touched: new Set([...state.touched].filter((path) => !AMOUNT_PATHS.includes(path))) });
}

/** The creator typed into `path`. Typing an amount, even 0 or a cleared field, stops its default from filling. */
export function typeLaunchField(path: string, change: (draft: LaunchDraft) => LaunchDraft): void {
  const revision = state.editRevision;
  launchStore.edit(change);
  if (!DEFAULT_PATHS.includes(path) || (state.amountsTyped && state.amountsFor === null)) return;
  launchStore.set({ amountsTyped: true, amountsFor: null, unpricedQuote: null, suggestedQuote: null, editRevision: Math.max(state.editRevision, revision + 1) });
}

/**
 * Fills the waiting default amounts from one price snapshot, unless the
 * creator typed one first. A new draft stays unsaved (`set`, not `edit`), so
 * viewing the page stores nothing; a draft already saved or edited saves them.
 */
export function fillLaunchAmounts(quoteType: string, quoteUsd: string | null): void {
  const { amountsFor, unpricedQuote, draft, phase, publishing } = state;
  // A coin holding the "no price" line is still open to one: a read that failed, or a history that has since
  // filled out, fills the fields and retires the line.
  if ((amountsFor !== quoteType && unpricedQuote !== quoteType) || draft.quote_type !== quoteType || phase !== "ready" || publishing) return;
  if (draft.virtual_quote !== 0 || draft.graduation_target !== 0) {
    launchStore.set({ amountsFor: null, unpricedQuote: null, suggestedQuote: null });
    return;
  }
  const suggested = launchDefaultAmounts(quoteType, Number(quoteUsd));
  // The page must never suggest a number its own validation rejects. The default raise is under the
  // 500-SUI floor once SUI passes about $6, and the creator would then see an error on a figure the page typed for them. The
  // floor wins, through the same curve formula, so the pair stays a pair.
  const floor = raiseFloorOf(state);
  const atMinimum = suggested !== null && floor !== null && suggested.graduation_target <= floor;
  const amounts = atMinimum ? launchAmountsForTarget(quoteType, floor) : suggested;
  if (!amounts) {
    // A price that gives no usable amounts (out of range for the coin) ends the wait, so the empty fields show their errors.
    if (quoteUsd !== null) launchStore.set({ amountsFor: null, unpricedQuote: quoteType, suggestedQuote: null });
    return;
  }
  launchStore.set({ amountsFor: null, unpricedQuote: null, suggestedQuote: { type: quoteType, atMinimum }, draft: { ...draft, ...amounts }, dirty: state.dirty || state.version > 0 });
}

/**
 * Whether the draft's settings are closed to editing: a launch that has started
 * may already have the coin on chain, so what it sent is fixed. The two things
 * it does not close are the creator's own first buy — which a creator who
 * cannot fund the amount they picked lowers to finish launching — and Launch
 * itself, which resumes. The page keeps those outside this lock; locking the
 * whole page is what left a half-finished launch with no way forward.
 */
export function launchFieldsLocked(state: Pick<LaunchState, "publishing">): boolean {
  return state.publishing;
}

/**
 * The first buy is the one amount a publishing draft can still change — until
 * its launch exists. From then on `edit` refuses every change and the server
 * refuses the save (`FIRST_BUY_SQL` wants no `published_launch_id`), so an
 * open field would take a number and drop it without a word.
 */
export function launchFirstBuyLocked(state: Pick<LaunchState, "publishedLaunchId">): boolean {
  return state.publishedLaunchId !== null;
}

/** What is left to fix before publishing from the form. */
/** A paused Cetus venue says so, and never offers a change a publishing draft cannot make. */
function pausedCetusIssue(issue: LaunchIssue, draft: LaunchDraft, publishing: boolean): LaunchIssue {
  if (!cetusPaused() || draft.venue !== "cetus" || (issue.path !== "venue" && issue.path !== "pool_fee")) return issue;
  return { ...issue, message: publishing ? CETUS_PAUSED_PUBLISHING : CETUS_PAUSED_CHOOSE };
}

/**
 * A publishing Cetus launch waits on the pause: it keeps Launch blocked, but
 * Review shows no warning for it, because the creator has nothing to fix and
 * the page note already says the launch finishes once Cetus is back.
 */
export function waitingOnPausedCetus(state: Pick<LaunchState, "draft" | "publishing">, issue: LaunchIssue): boolean {
  return cetusPaused() && state.publishing && state.draft.venue === "cetus" && (issue.path === "venue" || issue.path === "pool_fee");
}

export const isCreatorRecipientIssue = (issue: LaunchIssue) => issue.path === "creator_fee_recipient" || issue.path === "creator_x_handle";

export function validFirstBuy({ first_buy: buy, quote_type: type }: LaunchState["draft"]) {
  return buy >= 0 && buy <= launchMaxAmount(type) && Number(buy.toFixed(launchAmountDecimals(type))) === buy;
}

export function issuesOf({ draft, rules, logoUrl, logoPreview, logoFailed, publishing, raiseMinimum }: Pick<LaunchState, "draft" | "rules" | "logoUrl" | "logoPreview" | "publishing" | "raiseMinimum"> & { logoFailed?: boolean }): LaunchIssue[] {
  if (!rules) return [];
  const issues = launchIssues(draft, { rules, logoUrl: logoUrl ?? logoPreview }).map((issue) => {
    if (isCreatorRecipientIssue(issue) && draft.creator_fee_recipient?.trim().startsWith("@")) {
      return { ...issue, message: "Use @ plus 1–15 letters, digits or _" };
    }
    return pausedCetusIssue(issue, draft, publishing);
  });
  if (logoFailed && !issues.some(issue => issue.path === "logo")) {
    issues.unshift({ section: "coin", path: "logo", message: "Upload the logo again." });
  }
  if (!validFirstBuy(draft) && !issues.some(issue => issue.path === "first_buy")) {
    issues.push({ section: "buy", path: "first_buy", message: "Enter a valid first buy." });
  }
  if (publishing) return issues;
  issues.push(...coinTextIssues(draft).map((issue): LaunchIssue => ({
    ...issue,
    section: issue.path === "tagline" ? "details" : "coin",
  })));

  const quote = launchQuote(draft);
  if (!quote || !rules.quotes.includes(draft.quote_type)) return issues;

  const inSui = quotePriceType(quote.quote_type) === SUI_COIN_TYPE;
  const minimum = inSui ? MIN_RAISE_SUI : (raiseMinimum?.quoteType === draft.quote_type ? raiseMinimum.amount : null);
  // The floor is checked only where a price makes it checkable. No price is never a reason a creator cannot
  // launch (Jose, 2026-12-13): they can always set the two amounts themselves, and their own figure publishes.
  if (draft.graduation_target > 0 && minimum !== null && draft.graduation_target < minimum) {
    issues.push({ section: "curve", path: "graduation_target", message: `Set a raise target of at least ${fieldNumber(minimum, launchAmountDecimals(draft.quote_type))}\u00a0${quote.symbol}` });
  }
  if (poolQuoteBps(rules) < MIN_POOL_BPS) {
    issues.push({ section: "curve", path: "quote_type", message: `At least 70% of the ${quote.symbol} raise must go to the pool` });
  }
  return issues;
}

/**
 * Whether a stored draft that came back should wait for default amounts: both
 * are empty and the creator never left either field (a cleared field stays
 * cleared).
 */
export function awaitsDefaultAmounts(draft: LaunchDraft, touched: ReadonlySet<string>): boolean {
  return draft.virtual_quote === 0 && draft.graduation_target === 0 && !touched.has("virtual_quote") && !touched.has("graduation_target");
}

/**
 * The two fields a pool is chosen on. A launch that has started may change
 * neither (`launchFieldsLocked`), so an issue on one of them is never the
 * creator's to fix: it is the launch waiting on its venue.
 */
const POOL_PATHS: readonly string[] = ["venue", "pool_fee"];

/**
 * Whether a launch that has started is waiting on its pool: it is launching,
 * no launch exists yet, and its venue or pool fee still carries an issue.
 *
 * Keyed on those paths and never on a venue's name, so this reads the same
 * way for any venue that stops offering the pool the draft signed for. Cetus
 * being paused is today's cause, not the condition.
 */
export function launchWaitingOnPool(state: LaunchState): boolean {
  return state.publishing && state.publishedLaunchId === null
    && issuesOf(state).some((issue) => POOL_PATHS.includes(issue.path));
}

/**
 * The launch an earlier approval created for this draft, when it is the one
 * the draft is published as. Its figures are what executed; the draft's own
 * first buy may say otherwise until the server restores it.
 */
export function launchRecoveredLaunch(state: Pick<LaunchState, "stored" | "publishedLaunchId">): LaunchRecovered | null {
  const recovered = state.stored?.recovery?.recovered;
  return recovered?.kind === "launch" && recovered.launch_id !== null && recovered.launch_id === state.publishedLaunchId ? recovered : null;
}

const DISMISSED_REFUNDS_KEY = "blast:launch:dismissed-refunds:v1";

function storedRefundDismissals(): readonly string[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(DISMISSED_REFUNDS_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((digest): digest is string => typeof digest === "string") : [];
  } catch {
    return [];
  }
}

/**
 * A refunded publishing fee the server already unwound, so the draft is
 * editable again: shown until dismissed, and never on a draft that is
 * launching or launched since. An older server's `payment_state: "refunded"`
 * keeps its own words on the card.
 */
export function launchRefundNotice(state: Pick<LaunchState, "stored" | "publishing" | "publishedLaunchId" | "dismissedRefunds">): LaunchRefund | null {
  const refund = state.stored?.recovery?.refund;
  if (!refund || state.publishing || state.publishedLaunchId !== null) return null;
  const payment = state.stored?.payment_state;
  if (payment === "refunding" || payment === "refunded") return null;
  if (state.dismissedRefunds.includes(refund.refund_digest) || storedRefundDismissals().includes(refund.refund_digest)) return null;
  return refund;
}

export function dismissLaunchRefund(digest: string): void {
  if (!state.dismissedRefunds.includes(digest)) launchStore.set({ dismissedRefunds: [...state.dismissedRefunds, digest] });
  try {
    const kept = storedRefundDismissals().filter((saved) => saved !== digest).slice(-15);
    window.localStorage.setItem(DISMISSED_REFUNDS_KEY, JSON.stringify([...kept, digest]));
  } catch {
    // Dismissed for this tab; storage only carries it across reloads.
  }
}

/** A coin or launch an earlier approval published, for the page to name. */
export type LaunchRecoveryNotice = Readonly<{
  draftId: string; symbol: string; kind: LaunchRecoveredDraft["kind"]; coinType: string; launchId: string | null; digest: string; adopted: boolean;
}>;

/**
 * What the page says about recoveries: this draft's coin, when it was
 * published after a reset and put back, then the account's other recent ones.
 * A recovery that was not attached (`adopted: false`) is support's to settle,
 * so it is named with its transaction. None of these can be dismissed.
 */
export function launchRecoveryNotices(state: Pick<LaunchState, "stored" | "draftId" | "draft" | "publishedLaunchId" | "recoveredDrafts">): readonly LaunchRecoveryNotice[] {
  const own = state.stored?.recovery?.recovered;
  const current = state.draftId !== null && state.stored?.draft_id === state.draftId && state.publishedLaunchId === null
    && own?.kind === "coin" && own.reason === "abandoned"
    ? [{ draftId: state.draftId, symbol: state.draft.symbol, kind: own.kind, coinType: own.coin_type, launchId: own.launch_id, digest: own.digest, adopted: true }]
    : [];
  const others = state.recoveredDrafts
    .filter((item) => !(item.adopted && item.draft_id === state.draftId) && !current.some((notice) => notice.digest === item.digest))
    .map((item) => ({ draftId: item.draft_id, symbol: item.symbol, kind: item.kind, coinType: item.coin_type, launchId: item.launch_id, digest: item.digest, adopted: item.adopted }));
  return [...current, ...others];
}

/**
 * Whether a launch cannot go on right now, so the page owes its creator a way
 * out instead of a locked form: a step failed, or it is waiting on a pool it
 * is not allowed to change.
 *
 * Not every unfinished launch is stuck. One that only needs another press is
 * not — Launch resumes it from the step the chain is already on — and one that
 * exists is finished, never stuck.
 */
export function launchCannotProceed(state: LaunchState): boolean {
  if (state.publishedLaunchId !== null) return false;
  return state.publishError !== null || launchWaitingOnPool(state);
}

/**
 * The default amounts for this draft's coin are on their way: both are still
 * empty, the coin is admitted (a delisted coin gets no price read) and the
 * read has not settled (a failed read ends the wait).
 */
/**
 * Whether the page still has both amounts to fill for the coin on screen:
 * waiting on the first read, or holding the "no price" line after one. The
 * read stays mounted through both, so a day that failed to load — a 429, a
 * 5xx, a mount while offline — is tried again rather than leaving a line that
 * says we have no price long after we could have had one.
 */
export function amountsOpen(current: Pick<LaunchState, "amountsFor" | "unpricedQuote" | "draft" | "rules">): boolean {
  const { draft, rules } = current;
  const mine = current.amountsFor === draft.quote_type || current.unpricedQuote === draft.quote_type;
  return mine && !!rules?.quotes.includes(draft.quote_type) && draft.virtual_quote === 0 && draft.graduation_target === 0;
}

export function amountsPending(current: Pick<LaunchState, "amountsFor" | "draft" | "rules">): boolean {
  const { amountsFor, draft, rules } = current;
  return amountsFor === draft.quote_type && !!rules?.quotes.includes(amountsFor) && draft.virtual_quote === 0 && draft.graduation_target === 0;
}

/**
 * Whether this coin lacked a price to suggest the two amounts
 * from (`unpricedQuote`). Only while both are still empty: once either holds
 * a number the line has nothing left to say, because that number is the
 * creator's own and it launches exactly as a suggested one would.
 */
export function amountsUnpriced(current: Pick<LaunchState, "unpricedQuote" | "draft">): boolean {
  const { draft } = current;
  return current.unpricedQuote === draft.quote_type && draft.virtual_quote === 0 && draft.graduation_target === 0;
}

/** The issues the creator sees: an empty amount whose default is on its way is not one yet. Publishing still checks them all. */
export function visibleIssues(current: Pick<LaunchState, "amountsFor" | "draft" | "rules">, issues: readonly LaunchIssue[]): readonly LaunchIssue[] {
  return amountsPending(current) ? issues.filter((issue) => !DEFAULT_PATHS.includes(issue.path)) : issues;
}

/** Show errors only after Launch or the missing-fields action, then update as the creator edits. */
export function shownIssue(current: Pick<LaunchState, "reviewed" | "amountsFor" | "draft" | "rules">, issues: readonly LaunchIssue[], path: string): string {
  if (!current.reviewed) return "";
  return visibleIssues(current, issues).find(issue => issue.path === path)?.message ?? "";
}

// ---- steps in the URL (`#curve`) ----

export function goToLaunchStep(step: LaunchStep): void {
  if (state.step !== step) {
    blurAllocationAddress();
    launchStore.set({ step });
  }
  if (location.hash !== `#${step}`) history.pushState(history.state, "", `#${step}`);
  showLaunchNotices();
}

/** The page's notices stand above the card: the paused draft, and the wallet that could not be verified. */
export function showLaunchNotices(): void {
  focusNextFrame(() => document.querySelector<HTMLElement>("[data-launch-step]"), { preventScroll: true });
  window.scrollTo({ top: 0 });
}

/** What a fresh coin replaced, so the undo can put all of it back. */
export type LaunchDraftBefore = Readonly<{
  panels: Pick<LaunchState, "advancedOpen" | "advancedTab" | "descriptionOpen" | "recipientOpen">;
  draft: LaunchDraft;
  images: LaunchDraftImages;
  logoFailed: boolean;
  draftId: string | null;
  accountId: string | null;
  draftEpoch: number;
  amountsFor: string | null;
  amountsTyped: boolean;
  touched: ReadonlySet<string>;
  reviewed: boolean;
  step: LaunchStep;
}>;

type LaunchDraftMarks = Pick<LaunchState, "draft" | "rules" | "amountsTyped" | "logoUrl" | "cover" | "logoPreview" | "coverPreview" | "raiseMinimum">;

/**
 * True while the creator has something of their own in the form: what a fresh
 * coin would replace.
 *
 * The page fills the two raise amounts from the raise coin's price a moment
 * after it loads (`fillLaunchAmounts`). Saved pairs that the same formula
 * could have filled have no typing history, but pairs it could not have
 * filled are still edits, even after reloading.
 *
 */
export function launchDraftStarted(current: LaunchDraftMarks): boolean {
  if (current.logoUrl || current.cover || current.logoPreview || current.coverPreview) return true;
  // A typed amount counts even where the number matches the default, because
  // typing one — or clearing it — is what stops the price from filling that
  // field again. The page's own fill never sets this.
  if (current.amountsTyped) return true;
  const { graduation_target, virtual_quote, quote_type } = current.draft;
  if (graduation_target !== 0 || virtual_quote !== 0) {
    // The historical price is not stored. Reconstruct the automatic pair
    // implied by this target and see whether the saved amounts could match it.
    const filled = launchDefaultAmounts(quote_type, LAUNCH_DEFAULT_RAISE_USD / graduation_target);
    // A pair the floor raised is the page's work too, and reconstructs from the floor rather than a price.
    const floor = raiseFloorOf(current);
    const raised = floor === null ? null : launchAmountsForTarget(quote_type, floor);
    const automatic = (pair: typeof filled) => pair?.graduation_target === graduation_target && pair.virtual_quote === virtual_quote;
    if (!automatic(filled) && !automatic(raised)) return true;
  }
  const defaults = defaultLaunchDraft(current.rules);
  return !sameLaunchDraft(storedForm({ ...current.draft, virtual_quote: defaults.virtual_quote, graduation_target: defaults.graduation_target }), defaults);
}

/**
 * A draft as the server stores it, so a saved answer compares equal to the
 * form it came from: canonical key order, and no recipient at all (a draft
 * saved by a client without the field) read as the wallet default.
 */
function storedForm(draft: LaunchDraft): LaunchDraft {
  try {
    return parseLaunchDraft(draft.creator_fee_recipient === undefined && draft.creator_x_handle === undefined ? { ...draft, creator_fee_recipient: "" } : draft);
  } catch {
    return draft;
  }
}

type DraftEditAvailability = Pick<LaunchState, "phase" | "sheetOpen" | "staleDraft" | "publishing" | "publishedLaunchId">;

function canRestoreLaunchDraft(current: DraftEditAvailability): boolean {
  return current.phase === "ready" && !current.sheetOpen && !current.staleDraft && !current.publishing && current.publishedLaunchId === null;
}

export function canRestartLaunchDraft(current: DraftEditAvailability & Pick<LaunchState, "saveConflict" | "logoPreview" | "coverPreview" | "coverRemoving">): boolean {
  return !current.saveConflict && !current.logoPreview && !current.coverPreview && !current.coverRemoving
    && canRestoreLaunchDraft(current);
}

export function canRequestLaunchEdit(current: LaunchState): boolean {
  return current.phase === "ready" && current.publishing && current.publishedLaunchId === null
    && current.stored?.can_request_edit === true && !current.staleDraft && !current.saveConflict && !current.dirty
    && (!current.sheetOpen || (current.publishError !== null && current.publishStep === "publish_coin"));
}

/**
 * Whether the page can open a blank coin beside this draft.
 *
 * This asks nothing of the server and writes nothing to the draft it leaves:
 * it mints a new draft id and opens an empty editor, so a coin already on
 * chain is no reason to refuse. That draft keeps its launch and stays the only
 * page that can finish it; the creator gets a second coin to fill in.
 *
 * Not offered while a launch is actually running (an open sheet with nothing
 * failed), because then the next press is the wallet's, not a new coin's.
 */
export function canStartAnotherLaunchDraft(current: LaunchState): boolean {
  return current.phase === "ready" && current.accountId !== null && current.draftId !== null && !current.checkingDraftEdit
    && (!current.sheetOpen || current.publishError !== null)
    && (current.publishing || current.staleDraft || current.saveConflict || current.publishedLaunchId !== null || current.sheetOpen);
}

/**
 * Whether the old draft may also be retired on the server once the blank one
 * is open. Never once the coin is on chain: the server refuses that draft
 * (`draft_published`, measured as a 409 on a live stuck launch), because it is
 * the only page that can finish its launch.
 *
 * This is permission to ask, not whether to offer a way out. Offering one is
 * `canStartAnotherLaunchDraft`, which needs no server call — conflating the
 * two is what left a creator whose coin was on chain with a locked form and no
 * second coin: the page withheld the local action because the server would
 * have refused a request it no longer makes.
 */
export function canResetToFreshLaunchDraft(current: LaunchState): boolean {
  return canStartAnotherLaunchDraft(current)
    && current.stored?.coin_published !== true
    // A later step in flight means the coin landed, even before a read records it.
    && current.publishStep !== "register_currency" && current.publishStep !== "create_launch";
}

function stageLaunchImages(images: LaunchDraftImages): void {
  launchStore.set({ ...images, pendingImages: images, dirty: true, editRevision: state.editRevision + 1 });
}

/**
 * Moves the card's step without the wizard's navigation. `goToLaunchStep`
 * also pushes `#<step>` and throws the page to the top, which the one-page
 * card has no use for: the hash names a screen that no longer exists, and
 * Back then does nothing a creator can see. Start again and its undo are
 * card actions, so they take this instead.
 */
export function setLaunchStep(step: LaunchStep): void {
  blurAllocationAddress();
  if (state.step !== step) launchStore.set({ step });
  dropStaleStepHash(step);
}

/**
 * Takes a wizard hash out of the URL once the card has moved past it.
 *
 * Not cosmetic: `useLaunchStepLocation` reads `location.hash` on mount and on
 * every `popstate`, so a leftover `#coin` pulled the step back to coin the
 * next time the creator pressed Back, and reopened the page there after a
 * reload — while the live draft sat on review. `replaceState`, so this adds
 * no history entry of its own and moves nobody.
 */
function dropStaleStepHash(step: LaunchStep): void {
  if (typeof window === "undefined") return;
  const hash = window.location.hash.replace(/^#/, "");
  if (hash === "" || hash === step || !(LAUNCH_STEPS as readonly string[]).includes(hash)) return;
  const url = new URL(window.location.href);
  url.hash = "";
  window.history.replaceState(window.history.state, "", url);
}

/**
 * Restores defaults, detaches images, and opens the first step. Undo uses
 * the same draft and puts back the fields and images in a single save.
 *
 * Returns what it replaced, for the undo, or null when there was nothing of
 * the creator's to replace or the draft is already launching and refuses the
 * edit.
 */
export function startLaunchAgain(): LaunchDraftBefore | null {
  // A coin on its way to the chain, or already on it, keeps everything: the
  // screen hides the control there, and this says so itself, because a draft
  // that already reads as the defaults would otherwise pass the landing check
  // below without the store having changed a thing.
  if (!canRestartLaunchDraft(state) || !launchDraftStarted(state)) return null;
  const before: LaunchDraftBefore = {
    panels: { advancedOpen: state.advancedOpen, advancedTab: state.advancedTab, descriptionOpen: state.descriptionOpen, recipientOpen: state.recipientOpen },
    draft: state.draft, draftId: state.draftId, accountId: state.accountId, draftEpoch: state.draftEpoch,
    images: { logoUrl: state.logoUrl, cover: state.cover }, logoFailed: state.logoFailed,
    amountsFor: state.amountsFor, amountsTyped: state.amountsTyped,
    touched: state.touched, reviewed: state.reviewed, step: state.step,
  };
  const next = defaultLaunchDraft(state.rules);
  launchStore.edit(() => next);
  // The store keeps the old object where the draft already reads as the
  // defaults, which a cleared raise amount does, so the landing is judged by
  // value and not by identity. Past the guard above the store takes every
  // edit, so this cannot refuse today: it is a seatbelt against a new refusal
  // in the store, and no test pins it.
  if (!sameLaunchDraft(state.draft, next)) return null;
  if (before.images.logoUrl || before.images.cover) stageLaunchImages({ logoUrl: null, cover: null });
  launchStore.set({
    advancedOpen: false, advancedTab: "curve", descriptionOpen: false, recipientOpen: false,
    logoFailed: false, amountsFor: next.quote_type, amountsTyped: false, suggestedQuote: null, touched: new Set(), reviewed: false,
    resetRevision: state.resetRevision + 1,
    pendingReset: state.dirty ? crypto.randomUUID() : null,
  });
  setLaunchStep("coin");
  return before;
}

/**
 * Puts back everything a fresh coin replaced, the step included, so a
 * mis-press costs nothing. False when it could not: the offer belongs to the
 * draft and the account it was made on, and a launching draft keeps what it is
 * launching — the store would otherwise let the one field a launch still
 * allows, the creator's first buy, be written back under it. A launched draft
 * refuses every edit, and the page sets `publishing` alongside one, so that
 * clause already covers every state the app can reach; the launched clause is
 * this function not leaning on it. Without either, a form that already reads
 * as the offer would pass the value check below on the store's own refusal,
 * and the marks and the open step of a coin on the chain would be rewritten.
 */
export function restoreLaunchDraft(before: LaunchDraftBefore): boolean {
  // A conflict blocks writes, not recovering the old fields for copying.
  if (!canRestoreLaunchDraft(state) || launchDraftStarted(state)
    || state.draftId !== before.draftId || state.accountId !== before.accountId || state.draftEpoch !== before.draftEpoch) return false;
  launchStore.edit(() => before.draft);
  // The same seatbelt, and the same caveat: unreachable past the guard above,
  // so no test pins it.
  if (!sameLaunchDraft(state.draft, before.draft)) return false;
  if (before.images.logoUrl || before.images.cover) stageLaunchImages(before.images);
  launchStore.set({
    resetRevision: state.resetRevision + 1,
    ...before.panels, logoFailed: before.logoFailed, amountsFor: before.amountsFor, amountsTyped: before.amountsTyped, suggestedQuote: null, touched: before.touched, reviewed: before.reviewed,
    pendingReset: null,
  });
  setLaunchStep(before.step);
  return true;
}

/** Review: with issues, every error shows and the first one's step opens; without, Review opens. */
export function reviewLaunch(issues: readonly LaunchIssue[]): void {
  // Every error shows, and the folded row holding the first one opens with
  // it: a fee split of 90% used to leave its error inside a shut panel, with
  // the only visible sentence talking about the first buy, which was fine.
  const row = issues.map(advancedRowOfIssue).find((key) => key !== null) ?? null;
  launchStore.set({
    reviewed: true,
    descriptionOpen: state.descriptionOpen || issues.some(issue => issue.path === "description" || issue.section === "details"),
    recipientOpen: state.recipientOpen || issues.some(issue => issue.section === "fees"),
    ...(row ? { advancedOpen: true, advancedTab: row } : {}),
  });
  // Not `goToLaunchStep`: that pushed `#curve` and scrolled the page to the
  // top, which on a phone left the row it had just opened a thousand pixels
  // below the fold. The hash was the wizard's way of naming a screen, and
  // the card is one screen. Bring the field to the creator instead.
  const first = issues.find((issue) => issue.section !== "buy") ?? issues[0];
  if (first) revealLaunchField(first.path);
}

/** The sheet restores its trigger's focus first. Only then can the recipient keep focus. */
export function focusReturnedRecipient(): void {
  if (!state.returnToRecipient || state.sheetOpen) return;
  launchStore.set({ returnToRecipient: false });
  revealLaunchField(state.draft.creator_x_handle === undefined ? "creator_fee_recipient" : "creator_x_handle");
}

/** Let React open the invalid field's section before asking the browser to scroll. */
function revealLaunchField(path: string): void {
  if (typeof document === "undefined" || typeof requestAnimationFrame !== "function") return;
  requestAnimationFrame(() => {
    const field = document.querySelector<HTMLElement>(`[data-f="${path}"]`) ?? document.querySelector<HTMLElement>(`[data-err="${path}"]`);
    if (field) afterPanelsOpen(field, () => landOnField(field));
  });
}

export type LaunchAdvancedRow = "curve" | "supply" | "pool";

export function advancedRowOfIssue(issue: LaunchIssue): LaunchAdvancedRow | null {
  if (issue.section === "split" || issue.path === "decimals" || issue.path === "sell_burn_bps") return "supply";
  if (issue.section === "curve" && issue.path !== "quote_type") return "curve";
  if (issue.section === "pool") return "pool";
  return null;
}

/** Follows the URL's step on load, back and forward. */
export function useLaunchStepLocation(): void {
  useEffect(() => {
    const follow = () => {
      const step = location.hash.replace(/^#/, "") as LaunchStep;
      if ((LAUNCH_STEPS as readonly string[]).includes(step) && state.step !== step) launchStore.set({ step });
    };
    follow();
    window.addEventListener("hashchange", follow);
    window.addEventListener("popstate", follow);
    return () => {
      window.removeEventListener("hashchange", follow);
      window.removeEventListener("popstate", follow);
    };
  }, []);
}
