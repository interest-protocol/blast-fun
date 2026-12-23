"use client";

import { accountSwitchSignal } from "../account-selection.ts";
import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { pausedCetusRules } from "#web/lib/cetus-paused.ts";
import { SOCIAL_ERROR_MESSAGES } from "@blast/core/web/contracts/errors.ts";
import { diagnosticMessage, PublicError, publicErrorCopy, publicErrorMessage, type ErrorDiagnostic } from "#web/lib/errors.ts";
import { publishStopped } from "#web/components/social/publish-transaction.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { launchCreatorFeeRecipient, parseLaunchDraft, sameLaunchDraft } from "@blast/core/modules/social/launch/model.ts";
import { CREATE_DRAFT_ID_PATTERN, CREATE_LOGO_MAX_BYTES } from "@blast/core/web/contracts/create.ts";
import type { LaunchDraftList, LaunchDraftResponse, LaunchPageContext } from "@blast/core/web/contracts/launch.ts";
import { SALE_COVER_MAX_BYTES } from "@blast/core/web/contracts/sales.ts";

import { publishWithDraftLock } from "../publish-draft-lock.ts";
import { walletCoinBalanceReader } from "../coins/use-wallet-coin-balance";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { currentLaunchPayment, launchCosts, needsReview, paysWith, pressedFor, quotePayCoin, reviewedRouteOf, routedStepGas } from "./launch-payment";
import { LaunchFundingError } from "./launch-funding.ts";
import { planLaunchPay, SUI_PAY_COIN, withExactBalances, type LaunchPayPlan } from "./launch-pay-plan";
import { LaunchMayExist, LaunchPriceChanged, LaunchReviewAgain } from "./launch-pay-refusal";
import type { LaunchPaymentRouting } from "./launch-publish-flow.ts";
import { walletCoinViews } from "../coins/coin-model";
import { walletQuery } from "../queries";
import { requestTradeQuote, tradeQuoteReader } from "../trades/trades-client";
import { usePublishConfirmationToast, type PublishConfirmation } from "../use-publish-confirmation-toast";
import type { PrivyCoinSigner } from "../coins/signers.tsx";
import { useCaptureViewerScope, type SocialViewer } from "../SignInGate";
import { COIN_STAYS_ADVICE } from "./launch-review-model";
import { abandonLaunchDraft, fetchLaunchDrafts, fetchLaunchDraft, removeLaunchCover, reopenLaunchDraft, saveLaunchDraft, uploadLaunchCover, uploadLaunchLogo, type LaunchApiOptions, type LaunchApiResult } from "./launch-client";
import { admittedLaunchDraft, awaitsDefaultAmounts, pausedCetusLaunchDraft, canRequestLaunchEdit, canResetToFreshLaunchDraft, canStartAnotherLaunchDraft, DRAFT_UNLOCKED, setLaunchStep, initialLaunchState, creationFeeOf, launchFeeOf, launchRecoveredLaunch, launchRefundNotice, launchStore, selectedPostQuantum, type LaunchDraftImages, type LaunchState } from "./launch-store";
import { abandonUnlessSavedSince, reloadAfterAbandonConflict } from "./launch-abandon-conflict";

const SAVE_DELAY_MS = 800;
export const DRAFT_REQUEST_TIMEOUT_MS = 15_000;
/** The server’s current draft could not be recovered after an edit or publish failure. */
const STALE_DRAFT = "Your draft couldn’t be reloaded. Reload this page, then launch again.";
const RESET_SYNC_ADVICE = "The old draft may return when you reopen Launch.";
/** The draft read's generic failure: the load error's title already says it, so only its code shows. */
export const NOT_LOADED = "Check your connection, then try again.";

type Api = (signal?: AbortSignal) => LaunchApiOptions;
export type SaveLaunch = (stillCurrent?: () => boolean) => Promise<void>;

function regressesDraft(body: LaunchDraftResponse, current: LaunchState, frozen: boolean): boolean {
  // Publishing can start and finish without bumping the version. Reopening an
  // unsuccessful publication does bump it, so only a newer row can unfreeze it.
  return body.version < current.version
    || (current.publishedLaunchId !== null && body.published_launch_id !== current.publishedLaunchId)
    || (current.publishing && !frozen && body.version === current.version);
}

function canAdoptDraft(body: LaunchDraftResponse, current: LaunchState, sameDraft: boolean, source: "read" | "save" | "conflict", frozen: boolean): boolean {
  if (current.saveConflict) return false;
  if (sameDraft && source !== "read" && current.stored?.creation_stamp !== undefined
    && body.creation_stamp !== current.stored.creation_stamp) return false;
  return sameDraft ? !regressesDraft(body, current, frozen) : source === "read";
}

function matchesImages(body: LaunchDraftResponse, images: LaunchDraftImages | null): boolean {
  return images === null || (body.logo_url === images.logoUrl && body.cover?.url === images.cover?.url);
}

/** The answer's rules as the page may offer them, and its draft on a venue those rules offer. */
function adoptedLaunchDraft(body: LaunchDraftResponse, frozen: boolean) {
  const rules = pausedCetusRules(body.rules);
  return { rules, draft: frozen ? body.draft : pausedCetusLaunchDraft(admittedLaunchDraft(body.draft, rules), rules) };
}

const movedFromCetus = (stored: LaunchDraftResponse["draft"], shown: LaunchDraftResponse["draft"]): boolean => stored.venue === "cetus" && shown.venue !== "cetus";

/** Applies a stored draft the server answered, keeping typing that has not gone out yet. */
export function adoptLaunchDraft(body: LaunchDraftResponse, source: "read" | "save" | "conflict", newerLocalEdits?: boolean): boolean {
  const current = launchStore.get();
  const sameDraft = current.draftId === body.draft_id;
  const frozen = body.publishing || body.published_launch_id !== null;
  if (!canAdoptDraft(body, current, sameDraft, source, frozen)) return false;
  clearFreshDraftHistory(current.accountId, body.draft_id);
  rememberLastDraft(current.accountId, body);
  const keepTyping = source === "save";
  const { rules, draft } = adoptedLaunchDraft(body, frozen);
  const replaced = !(keepTyping && (newerLocalEdits ?? current.dirty));
  const keepImages = keepTyping && !matchesImages(body, current.pendingImages);
  launchStore.set({
    phase: "ready",
    staleDraft: sameDraft && source !== "read" && current.staleDraft,
    draftId: body.draft_id,
    version: body.version,
    stored: body,
    selectPostQuantum: sameDraft && current.selectPostQuantum,
    pendingReset: keepTyping ? current.pendingReset : null,
    draftEpoch: current.draftEpoch + (keepTyping ? 0 : 1),
    rules,
    context: withCurrentPrice(current.context, body, frozen),
    venueMoved: movedFromCetus(body.draft, draft) || (keepTyping && sameDraft && current.venueMoved),
    publishing: body.publishing,
    ...(keepImages ? {} : { logoUrl: body.logo_url, cover: body.cover, pendingImages: null }),
    publishedLaunchId: body.published_launch_id,
    // A swapped coin is saved back, so the stored draft stops holding it.
    ...(replaced ? { draft } : {}),
    dirty: !replaced || draft !== body.draft || keepImages,
    // A loaded draft keeps its own amounts. One stored before its price arrived gets them now, and saves them.
    // It is also somebody else's work — the first load, or another tab's draft —
    // so nothing in it counts as typed here. An autosave answer (`keepTyping`)
    // is this page's own draft coming back, and keeps the mark.
    // A draft arriving is not this page's fill, so the card stops calling these amounts its suggestion.
    ...(keepTyping ? {} : {
      logoFailed: sameDraft && current.logoFailed, amountsTyped: false, suggestedQuote: null, amountsFor: !frozen && readAwaitsAmounts(draft, current, sameDraft) ? draft.quote_type : null,
      missingCreatorX: null, returnToRecipient: false,
    }),
  });
  return true;
}

/** A draft not `frozen` by its publication is read back at today's launch price: the next blank editor starts from that, not from the page's first load. */
function withCurrentPrice(context: LaunchState["context"], { launch_fee, rules }: LaunchDraftResponse, frozen: boolean): LaunchState["context"] {
  if (frozen || !context.rules || launch_fee === undefined || launch_fee === context.launch_fee) return context;
  return { ...context, launch_fee, rules: { ...context.rules, creation_fee: rules.creation_fee } };
}

/** A blur marks a field touched without typing in it, so only a typed amount in this same draft holds back the price fill. */
function readAwaitsAmounts(draft: LaunchState["draft"], current: LaunchState, sameDraft: boolean): boolean {
  return awaitsDefaultAmounts(draft, sameDraft && current.amountsTyped ? current.touched : new Set());
}

/** The page's calls with the viewer's current credentials. */
export function useLaunchApi(viewer: Pick<SocialViewer, "getAccessToken">): Api {
  const tokens = useRef(viewer.getAccessToken);
  useEffect(() => {
    tokens.current = viewer.getAccessToken;
  }, [viewer.getAccessToken]);
  return useCallback((signal?: AbortSignal): LaunchApiOptions => ({ getAccessToken: () => tokens.current?.() ?? Promise.resolve(null), signal }), []);
}

function freshDraftInHistory(owner: string): string | null {
  if (window.history.state?.blastLaunchDraftOwner !== owner) return null;
  return new URLSearchParams(window.location.search).get("new_draft");
}

function clearFreshDraftHistory(accountId: string | null, draftId: string): void {
  if (typeof window === "undefined" || !accountId || freshDraftInHistory(accountId) !== draftId) return;
  const url = new URL(window.location.href);
  url.searchParams.delete("new_draft");
  // The blank editor's own URL carried `#coin`; the draft going back in is not
  // on coin, and `useLaunchStepLocation` would read that hash on the next Back.
  url.hash = "";
  window.history.replaceState({ ...window.history.state, blastLaunchDraftOwner: undefined }, "", url);
}

/** Leave any saved transaction attached to the original draft and open a blank editor immediately. */
export function resetToFreshLaunchDraft(): LaunchState | null {
  const current = launchStore.get();
  if (!current.accountId || !canStartAnotherLaunchDraft(current)) return null;
  openFreshDraft(current);
  return current;
}

export function showCompletedLaunch(current: LaunchState): void {
  if (current !== launchStore.get() || current.phase !== "ready" || !current.accountId || !current.draftId ||
    !current.publishedLaunchId || current.saveConflict || current.dirty) return;
  const recovered = launchRecoveredLaunch(current) ?? undefined;
  openFreshDraft(current, { publishedLaunchId: current.publishedLaunchId, logoUrl: current.logoUrl, draft: current.draft, ...(recovered ? { recovered } : {}) });
}

function openFreshDraft(current: LaunchState, completedLaunch?: LaunchState["completedLaunch"]) {
  const draftId = crypto.randomUUID();
  window.history.replaceState({ ...window.history.state, blastLaunchDraftOwner: current.accountId }, "", `/launch?new_draft=${draftId}#coin`);
  launchStore.reset({
    ...initialLaunchState(current.context), phase: "ready", draftId, accountId: current.accountId,
    selfAddress: current.selfAddress, networkFees: current.networkFees, walletSigner: current.walletSigner, checkingWallet: current.checkingWallet,
    completedLaunch, sheetOpen: !!completedLaunch,
    // A blank editor keeps what the page knows: a launch just finished is no longer waiting to be.
    recoveredDrafts: completedLaunch ? current.recoveredDrafts.filter((item) => item.draft_id !== current.draftId) : current.recoveredDrafts,
    dismissedRefunds: current.dismissedRefunds,
  });
  // Card action, so no wizard navigation: `goToLaunchStep` would scroll the
  // page to the top as well. The `replaceState` above stays — that URL marks
  // which account owns the blank draft, and the fresh-draft history cleanup
  // reads it.
  setLaunchStep("coin");
}

/** A fresh editor still hears about coins recovered since; this list read is best effort. */
async function listRecoveredDrafts(api: Api, signal: AbortSignal, inEditor: () => boolean): Promise<void> {
  const latest = await fetchLaunchDrafts(api(signal)).catch(() => null);
  if (inEditor() && latest?.status === "ok") keepRecoveredDrafts(latest.body);
}

function keepRecoveredDrafts(list: LaunchDraftList): void {
  launchStore.set({ recoveredDrafts: list.recovered ?? [] });
}

const lastDraftKey = (owner: string) => `blast:launch:last-draft:v1:${owner}`;

/** The draft this device last had open: most often still the newest one, so it can be read beside the list that says so. */
function lastDraft(owner: string): string | null {
  try {
    const saved = window.localStorage.getItem(lastDraftKey(owner));
    return saved !== null && CREATE_DRAFT_ID_PATTERN.test(saved) ? saved : null;
  } catch {
    return null;
  }
}

/** Null forgets it, as does a launched coin's draft: Launch opens neither next. */
function rememberLastDraft(owner: string | null, draft: Pick<LaunchDraftResponse, "draft_id" | "published_launch_id"> | null): void {
  if (owner === null) return;
  try {
    if (draft?.published_launch_id === null) window.localStorage.setItem(lastDraftKey(owner), draft.draft_id);
    else window.localStorage.removeItem(lastDraftKey(owner));
  } catch {
    // Without storage the draft is read after the list.
  }
}

type EarlyDraft = Readonly<{ draftId: string; answer: Promise<LaunchApiResult<LaunchDraftResponse> | null> }>;

function readLastDraft(options: LaunchApiOptions, owner: string): EarlyDraft | null {
  const draftId = lastDraft(owner);
  return draftId === null ? null : { draftId, answer: fetchLaunchDraft(options, draftId).catch(() => null) };
}

/** The draft to open: the early answer when it is the listed draft, as saved then or since; else its own read. */
async function readDraft(options: LaunchApiOptions, draftId: string, listed: LaunchDraftList["drafts"][number] | undefined, early: EarlyDraft | null): Promise<LaunchApiResult<LaunchDraftResponse>> {
  const answer = listed && early?.draftId === draftId ? await early.answer : null;
  // Another tab can save between the two reads; the list's version is then the newer one.
  if (listed && answer?.status === "ok" && answer.body.version >= listed.version && answer.body.updated_at_ms >= listed.updated_at_ms) return answer;
  return fetchLaunchDraft(options, draftId);
}

async function loadNewest(api: Api, signal: AbortSignal, owner: string): Promise<void> {
  const epoch = launchStore.get().editorEpoch;
  const inEditor = () => {
    const current = launchStore.get();
    return !signal.aborted && current.accountId === owner && current.editorEpoch === epoch && !current.saveConflict;
  };
  const fresh = freshDraftInHistory(owner);
  const selected = fresh !== null && CREATE_DRAFT_ID_PATTERN.test(fresh) ? fresh : null;
  let draftId = selected;
  let listed: LaunchDraftList["drafts"][number] | undefined;
  let early: EarlyDraft | null = null;
  if (selected) void listRecoveredDrafts(api, signal, inEditor);
  if (!draftId) {
    const list = fetchLaunchDrafts(api(signal));
    early = readLastDraft(api(signal), owner);
    const latest = await list;
    if (!inEditor()) return;
    if (latest.status !== "ok") return launchStore.set({ phase: "error", errorMessage: diagnosticMessage(publicErrorCopy(latest.code, NOT_LOADED), latest) });
    keepRecoveredDrafts(latest.body);
    listed = latest.body.drafts[0];
    draftId = listed?.draft_id ?? null;
  }
  if (!draftId) {
    rememberLastDraft(owner, null);
    return launchStore.set({ phase: "ready", draftId: crypto.randomUUID(), version: 0 });
  }
  const draft = await readDraft(api(signal), draftId, listed, early);
  if (!inEditor()) return;
  if (draft.status === "ok") adoptLaunchDraft(draft.body, "read");
  else if (draft.status === "refused" && draft.code === "not_found" && selected !== null) {
    // The URL keeps a fresh editor open across reloads. Once autosaved it
    // opens that same row by ID, even if an earlier attempt is still pending.
    launchStore.set({ phase: "ready", draftId, version: 0 });
  } else launchStore.set({ phase: "error", errorMessage: diagnosticMessage(publicErrorCopy(draft.code, NOT_LOADED), draft) });
}

/**
 * Puts the live launch back in the editor, on Review, where Launch resumes it.
 *
 * Exported because the only way in was a toast inside a refused reset, so
 * nothing pinned it: putting the wizard's `goToLaunchStep` back here left 80
 * start-again tests and 25 card tests green, while the creator was thrown to
 * the top of the page with `#review` pushed into their history.
 */
export function reopenLiveLaunchDraft(before: LaunchState, blankId: string | null): void {
  if (blankId) clearFreshDraftHistory(before.accountId, blankId);
  launchStore.reset({ ...before, sheetOpen: false });
  setLaunchStep("review");
}

/**
 * Opens a coin the server put back after a reset, on Review, where Launch
 * finishes it: the same way back as a refused reset's "Finish launch".
 */
function assertEditsSaved(inEditor: () => boolean): void {
  const current = launchStore.get();
  if (!inEditor() || current.dirty || current.pendingImages) throw new PublicError("Your edits are still saving. Try again in a moment.", { code: "draft_save_failed" });
}

export function useRecoveredLaunchOpen(api: Api, save: SaveLaunch): (draftId: string) => void {
  const toast = useToast();
  const captureScope = useCaptureViewerScope();
  const opening = useRef(false);
  return useCallback((draftId: string) => {
    const before = launchStore.get();
    if (before.draftId === draftId) return setLaunchStep("review");
    if (opening.current) return;
    // Opening another draft replaces this editor: a running launch keeps it, and typing saves first.
    if (before.sheetOpen || before.saveConflict) {
      const sub = before.sheetOpen ? "Close the launch sheet, then open your coin." : "Reload your saved draft, then open your coin.";
      toast("Your coin couldn’t open", { tone: "error", sub: diagnosticMessage(sub, before.sheetOpen ? {} : { code: "draft_conflict" }) });
      return;
    }
    const scope = captureScope();
    const inEditor = () => {
      const current = launchStore.get();
      return scope() && current.editorEpoch === before.editorEpoch && current.draftId === before.draftId;
    };
    opening.current = true;
    void (async () => {
      // A plain save: the guarded mode is Undo's, which a never-saved blank editor can't use.
      if (before.dirty || before.pendingImages) await save();
      assertEditsSaved(inEditor);
      const answer = await draftRequestWithin(api, (options) => fetchLaunchDraft(options, draftId));
      if (!inEditor()) return;
      // Typing while the coin was read would be replaced with it.
      assertEditsSaved(inEditor);
      if (answer.status === "ok" && answer.body.draft_id === draftId && adoptLaunchDraft(answer.body, "read")) {
        // Adoption changed `draftId`, so the store already dropped the blank editor's pressed route and review prompt.
        reopenLiveLaunchDraft(launchStore.get(), before.draftId);
        return;
      }
      toast("Your coin couldn’t open", { tone: "error", sub: diagnosticMessage(NOT_LOADED, answer.status === "ok" ? { code: "draft_conflict" } : answer) });
    })().catch((error: unknown) => {
      if (scope()) toast("Your coin couldn’t open", { tone: "error", sub: publicErrorMessage(error, "Your edits are still saving. Try again in a moment.", "draft_save_failed") });
    }).finally(() => {
      opening.current = false;
    });
  }, [api, captureScope, save, toast]);
}

export function useFreshLaunchReset(api: Api): () => void {
  const toast = useToast();
  const captureScope = useCaptureViewerScope();
  return useCallback(() => {
    const scope = captureScope();
    const old = resetToFreshLaunchDraft();
    if (!old?.draftId || old.publishedLaunchId) return;
    const draftId = old.draftId;
    const blankId = launchStore.get().draftId;
    const reopenLive = () => reopenLiveLaunchDraft(old, blankId);
    // A launch that has started keeps its draft: that draft is the only page
    // that can finish the launch, and the server refuses to abandon it. So
    // there is nothing to ask for here — the blank editor is already open, and
    // the old draft is meant to stay.
    //
    // Measured on a live stuck launch: `PUT {abandon:true}` answers
    // `409 draft_published` once the coin is on chain, which is the rule
    // working (`launch.integration.test.ts`, "reset cannot abandon a draft
    // whose coin is already on chain"). Asking anyway spends a round trip to
    // be told no, and any answer that is not that exact refusal reports a
    // failure for a press that worked.
    if (old.publishing || !canResetToFreshLaunchDraft(old)) {
      toast(`${old.draft.symbol ? `$${old.draft.symbol}` : "Your coin"} stays open`, {
        sub: COIN_STAYS_ADVICE, action: { label: "Finish launch", onClick: reopenLive },
      });
      return;
    }
    const retire = () => {
      const reportFailure = (sub: string) => {
        if (scope()) toast("Reset couldn’t sync", { tone: "error", sub, action: { label: "Retry", onClick: retire } });
      };
      void saveWithReloadWarning(() => queueLaunchWrite(old.accountId, async () => {
        if (!scope()) return;
        // A held save conflict resets over the newer save, as its banner offers; otherwise a draft saved since is kept.
        const answer = await abandonUnlessSavedSince((version) => draftRequestWithin(api, (options) => abandonLaunchDraft(options, draftId, old.stored?.creation_stamp, version)), old.saveConflict ? undefined : old.version);
        if (answer.status === "refused" && answer.code === "draft_conflict") {
          if (scope()) await reloadAfterAbandonConflict({ symbol: old.draft.symbol, blankId, stillCurrent: scope, toast, read: () => draftRequestWithin(api, (options) => fetchLaunchDraft(options, draftId)),
            open: (body) => { reopenLiveLaunchDraft({ ...old, saveConflict: false, staleDraft: false, dirty: false }, blankId); return adoptLaunchDraft(body, "read"); } });
          return;
        }
        // The coin landed after this page last read the draft: its launch stays, and retrying cannot change that.
        if (answer.status === "refused" && answer.code === "draft_published") {
          if (!scope()) return;
          const current = launchStore.get();
          // Untouched, the blank editor gives way at once; with the creator's typing in it, they choose.
          if (current.draftId === blankId && !current.dirty && current.version === 0) {
            reopenLive();
            toast("Your coin is live", { sub: COIN_STAYS_ADVICE });
          } else toast("Your coin is live", { sub: COIN_STAYS_ADVICE, action: { label: "Finish launch", onClick: reopenLive } });
          return;
        }
        if (answer.status !== "ok") reportFailure(diagnosticMessage(RESET_SYNC_ADVICE, answer));
      })).catch((error: unknown) => reportFailure(publicErrorMessage(error, RESET_SYNC_ADVICE)));
    };
    retire();
  }, [api, captureScope, toast]);
}

function hasHeldDraft(owner: string | null): boolean {
  const draft = launchStore.get();
  return owner !== null && draft.accountId === owner && draft.saveConflict;
}

/** Initializes the editor and loads the owner's draft unless local work is being held for copying. */
export function useLaunchLoad(input: Readonly<{ context: LaunchPageContext; signedIn: boolean; sessionPending: boolean; ready: boolean; accountId: string | null; api: Api }>): void {
  const { context, signedIn, sessionPending, ready, accountId, api } = input;
  const owner = signedIn && ready ? accountId : null;
  useLayoutEffect(() => {
    const current = launchStore.get();
    if (owner !== null && current.accountId === owner && current.phase === "ready" && current.dirty) {
      // The old editor's save queue is gone. Keep its unconfirmed text without
      // trusting the new editor to retry at a version it didn't reconcile.
      if (!current.saveConflict || current.sheetOpen) launchStore.set({ saveConflict: true, sheetOpen: false });
      return;
    }
    const initial = initialLaunchState(context);
    const phase = initial.phase === "loading" && !signedIn && !sessionPending ? "visitor" : initial.phase;
    launchStore.reset({ ...initial, accountId: owner, phase });
  }, [context, owner, signedIn, sessionPending]);
  useEffect(() => {
    if (!context.publish.available || !owner || hasHeldDraft(owner)) return;
    const controller = new AbortController();
    void loadNewest(api, controller.signal, owner);
    return () => controller.abort();
  }, [context, owner, api]);
}

type DraftSession = Pick<LaunchState, "accountId" | "draftId" | "draftEpoch">;
type DraftWrite = DraftSession & Pick<LaunchState, "version" | "draft" | "publishing" | "pendingImages" | "pendingReset"> & {
  draftId: string;
  afterReset: string | null;
  creationStamp?: string;
};

function sameDraftSession(session: DraftSession): boolean {
  const { accountId, draftId, draftEpoch } = launchStore.get();
  return accountId === session.accountId && draftId === session.draftId && draftEpoch === session.draftEpoch;
}

function undoUnavailable(message = "The draft changed before Undo could finish saving.") {
  return new PublicError(message, { code: "draft_undo_unavailable" });
}

function draftSaveConflict(diagnostic?: ErrorDiagnostic): PublicError {
  return new PublicError("The saved draft changed. Copy your unsaved edits before reloading it.", { ...diagnostic, code: "draft_conflict" });
}

function holdDraftSave(diagnostic?: ErrorDiagnostic): never {
  launchStore.set({ saveConflict: true, dirty: true });
  throw draftSaveConflict(diagnostic);
}

function matchesStoredDraft(left: LaunchState["draft"], right: LaunchState["draft"]): boolean {
  try {
    return sameLaunchDraft(parseLaunchDraft(left), parseLaunchDraft(right));
  } catch {
    return false;
  }
}

function matchesLocalDraft(body: LaunchDraftResponse, local: Pick<LaunchState, "draft" | "pendingImages">): boolean {
  return matchesStoredDraft(body.draft, local.draft) && matchesImages(body, local.pendingImages);
}

function canConfirmWriteFromRead(write: DraftWrite): boolean {
  // An initial reset whose reply was lost has no known generation. Its
  // receipt may authorize a retry, but matching fields do not identify it.
  return write.version !== 0 || !write.afterReset || write.creationStamp !== undefined;
}

/** Bound the whole wait, including credentials and a response body that never finishes. */
async function draftRequestWithin<Body>(
  api: Api, request: (options: LaunchApiOptions) => Promise<LaunchApiResult<Body>>, parent?: AbortSignal,
): Promise<LaunchApiResult<Body>> {
  const controller = new AbortController();
  let stop!: (result: LaunchApiResult<Body>) => void;
  const stopped = new Promise<LaunchApiResult<Body>>((resolve) => { stop = resolve; });
  const cancel = () => {
    stop({ status: "error", code: "network_unavailable" });
    controller.abort();
  };
  if (parent?.aborted) cancel();
  else parent?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, DRAFT_REQUEST_TIMEOUT_MS);
  try {
    if (controller.signal.aborted) return await stopped;
    const { signal } = controller;
    return await Promise.race([request({ ...api(signal), signal }), stopped]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", cancel);
  }
}

async function readAfterLostWrite(api: Api, write: DraftWrite, inSession: () => boolean): Promise<LaunchDraftResponse | null> {
  const answer = await draftRequestWithin(api, (options) => fetchLaunchDraft(options, write.draftId));
  if (!inSession()) throw undoUnavailable();
  if (answer.status !== "ok") {
    if (write.version === 0 && answer.status === "refused" && answer.code === "not_found") return null;
    throw new PublicError("The saved draft couldn’t be confirmed. Check your connection, then edit again to retry.", answer);
  }
  if (write.creationStamp !== undefined && answer.body.creation_stamp !== write.creationStamp) holdDraftSave();
  if (answer.body.draft_id !== write.draftId || answer.body.version < write.version) {
    throw undoUnavailable("The saved version could not be confirmed.");
  }
  return answer.body;
}

function applyReconciledPredecessor(
  body: LaunchDraftResponse, write: DraftWrite, guarded: boolean,
): void {
  // A read with a different version can confirm content, but not authorize a write.
  if (body.version !== write.version || launchStore.get().version !== write.version) holdDraftSave();
  if (body.published_launch_id !== null || (body.publishing && (guarded || !write.publishing))) {
    if (!matchesLocalDraft(body, launchStore.get())) holdDraftSave();
    adoptLaunchDraft(body, "read");
    throw new PublicError("This draft has started launching and can no longer be restored.", { code: "draft_published" });
  }
  if (body.publishing) {
    const current = launchStore.get().draft;
    if (!matchesStoredDraft({ ...body.draft, first_buy: current.first_buy }, current)) holdDraftSave();
  }
  if (!adoptLaunchDraft(body, "save")) throw undoUnavailable("The saved version could not be confirmed.");
}

function missedDraftSave(guarded: boolean): void {
  if (guarded) throw undoUnavailable();
}

const pendingWrites = new Map<string | null, Promise<void>>();

function queueLaunchWrite(owner: string | null, write: () => Promise<void>): Promise<void> {
  const operation = (pendingWrites.get(owner) ?? Promise.resolve()).then(write, write);
  pendingWrites.set(owner, operation);
  const settled = () => {
    if (pendingWrites.get(owner) === operation) pendingWrites.delete(owner);
  };
  void operation.then(settled, settled);
  return operation;
}

export function pendingLaunchWrites(owner: string | null): Promise<void> | null {
  return owner === null ? null : pendingWrites.get(owner) ?? null;
}

/** An explicit save can outlive the editor when the creator navigates away. */
export async function saveWithReloadWarning(save: () => Promise<void>): Promise<void> {
  const warnBeforeUnload = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue = true;
  };
  window.addEventListener("beforeunload", warnBeforeUnload);
  try {
    await save();
  } finally {
    window.removeEventListener("beforeunload", warnBeforeUnload);
  }
}

type WriteResponse = Awaited<ReturnType<typeof saveLaunchDraft>>;
const writeIsUncertain = (answer: WriteResponse) => answer.status !== "ok"
  && (answer.code === "network_unavailable" || answer.code === "invalid_response" || (answer.httpStatus ?? 0) >= 500);

type SaveAttempt = Readonly<{ write: DraftWrite; answer: WriteResponse }>;

async function sendDraftWrite(api: Api, write: DraftWrite, signal?: AbortSignal): Promise<SaveAttempt> {
  if (launchStore.get().saveConflict || launchStore.get().version !== write.version) holdDraftSave();
  // Another response may carry the stored body while this write is still out.
  // Keep the local body authoritative until this acknowledgement is accepted.
  launchStore.set({ dirty: true });
  const images = write.pendingImages;
  const showImages = images ? { logo: images.logoUrl !== null, cover: images.cover !== null } : undefined;
  const answer = await draftRequestWithin(api, (options) => saveLaunchDraft(options, write.draftId, write.version, write.draft, {
    show_images: showImages,
    reset_receipt: write.pendingReset ?? undefined,
    after_reset: write.afterReset ?? undefined,
    creation_stamp: write.creationStamp,
  }), signal);
  return { write, answer };
}

async function confirmLostUndo(
  api: Api, write: DraftWrite, recovery: UndoRecovery,
): Promise<SaveAttempt | null> {
  const body = await readAfterLostWrite(api, write, recovery.inSession);
  if (!body) return null;
  if (!recovery.admit()) throw undoUnavailable();
  if (canConfirmWriteFromRead(write) && !body.publishing && body.published_launch_id === null && body.version > write.version
    && matchesStoredDraft(body.draft, write.draft) && matchesImages(body, write.pendingImages)) {
    // A read can confirm the desired state, but it cannot rebase unsaved edits.
    if (!matchesLocalDraft(body, launchStore.get())) holdDraftSave();
    return { write: { ...write, draft: launchStore.get().draft }, answer: { status: "ok", body, httpStatus: 200 } };
  }
  // Retry only the original compare-and-set. The server, not this read,
  // decides whether the intervening version belongs to our reset.
  if (write.afterReset && body.version === write.version + 1 && !body.publishing && body.published_launch_id === null) return null;
  applyReconciledPredecessor(body, write, true);
  return null;
}

type UndoRecovery = Readonly<{
  inSession: () => boolean;
  admit: () => boolean;
  remember: (write: DraftWrite) => void;
}>;

async function recoverLostUndo(api: Api, first: SaveAttempt, recovery: UndoRecovery): Promise<SaveAttempt> {
  const { inSession, admit, remember } = recovery;
  const confirmed = await confirmLostUndo(api, first.write, recovery);
  if (confirmed) return confirmed;
  if (!admit()) throw undoUnavailable();
  // Only retry the same version, once. CAS still protects an advance after the read.
  const retry = await sendDraftWrite(api, { ...first.write, draft: launchStore.get().draft });
  if (!inSession() || !writeIsUncertain(retry.answer)) return retry;
  remember(retry.write);
  return await confirmLostUndo(api, retry.write, recovery) ?? retry;
}

async function reloadPublishedDraft(
  api: Api, current: DraftWrite, answer: Exclude<WriteResponse, { status: "ok" }>, toast: ReturnType<typeof useToast>, preserveLocal: boolean,
): Promise<never> {
  launchStore.set({ staleDraft: true });
  if (!canConfirmWriteFromRead(current)) holdDraftSave(answer);
  const stored = await draftRequestWithin(api, (options) => fetchLaunchDraft(options, current.draftId));
  if (!sameDraftSession(current)) throw new PublicError(STALE_DRAFT, { code: "draft_stale" });
  const local = launchStore.get();
  if (stored.status === "ok" && (stored.body.draft_id !== current.draftId
    || (current.creationStamp !== undefined && stored.body.creation_stamp !== current.creationStamp))) holdDraftSave(answer);
  const hasLocalChanges = preserveLocal || local.draft !== current.draft || local.pendingImages !== null;
  if (local.saveConflict || (hasLocalChanges && (stored.status !== "ok" || !matchesLocalDraft(stored.body, local)))) holdDraftSave(answer);
  if (stored.status === "ok") adoptLaunchDraft(stored.body, "read");
  toast("Your draft can’t change now", { tone: "error", sub: diagnosticMessage("Its coin is already on chain. Add funds to the launching wallet instead.", answer) });
  throw new PublicError("Your draft couldn’t save: its coin is already on chain.", answer);
}

function confirmFromNewerRow(write: DraftWrite, answer: LaunchDraftResponse): boolean {
  const { draftId, dirty, draft, version, stored, saveConflict, publishing, publishedLaunchId, pendingImages } = launchStore.get();
  if (saveConflict || !dirty || answer.draft_id !== draftId || answer.version >= version) return false;
  if (!stored || stored.draft_id !== draftId || stored.version !== version || publishing !== write.publishing || publishedLaunchId !== null) return false;
  if (stored.creation_stamp !== undefined && answer.creation_stamp !== stored.creation_stamp) return false;
  if (!matchesStoredDraft(stored.draft, write.draft) || !matchesImages(stored, write.pendingImages)) return false;
  // Do not install the older acknowledgement's metadata or rebase a retry.
  const imagesSaved = matchesImages(stored, pendingImages);
  launchStore.set({ dirty: draft !== write.draft || !imagesSaved, ...(imagesSaved ? { pendingImages: null } : {}) });
  return true;
}

function rejectSupersededUndo(answer: WriteResponse): void {
  if (answer.status === "ok") return;
  if (answer.status === "refused" && (answer.code === "draft_conflict" || answer.code === "draft_published")) holdDraftSave(answer);
  throw undoUnavailable();
}

async function applySaveAnswer(
  api: Api, current: DraftWrite, answer: WriteResponse, toast: ReturnType<typeof useToast>, preserveLocal: boolean,
): Promise<void> {
  if (answer.status === "ok") {
    if (current.creationStamp !== undefined && answer.body.creation_stamp !== current.creationStamp) holdDraftSave();
    if (!matchesImages(answer.body, current.pendingImages)) holdDraftSave();
    // Adopting and clearing dirty is one update. A stale answer may not do either.
    const newerLocalEdits = launchStore.get().draft !== current.draft;
    if (!adoptLaunchDraft(answer.body, "save", newerLocalEdits) && !confirmFromNewerRow(current, answer.body)) holdDraftSave();
    return;
  }
  // An edit refused for a published coin cannot be retried.
  if (answer.status === "refused" && answer.code === "draft_published") {
    return reloadPublishedDraft(api, current, answer, toast, preserveLocal);
  }
  launchStore.set({ dirty: true });
  if (answer.status === "refused" && answer.code === "draft_conflict") holdDraftSave(answer);
  throw new PublicError("Your draft couldn’t save. It will retry when you edit again.", answer);
}

type DraftSaveAnchor = Readonly<{ version?: number; afterReset: string | null; creationStamp?: string }>;

function activeDraftWrite(guarded: boolean, anchor: DraftSaveAnchor): DraftWrite | null {
  const { draftId, phase, dirty, version, publishing, publishedLaunchId, accountId, draftEpoch, draft, stored, pendingImages, pendingReset } = launchStore.get();
  if (!draftId || phase !== "ready" || (!dirty && version > 0) || publishedLaunchId !== null) return null;
  if (guarded && version === 0 && !anchor.afterReset) {
    // The current cookie can't authorize creating a row for a captured account.
    // Leave creation to autosave while its owner is still editing this form.
    throw undoUnavailable("Your draft is back on screen. Keep this page open while it autosaves.");
  }
  if (publishing && !dirty) return null;
  if (anchor.version !== undefined && version !== anchor.version) holdDraftSave();
  const creationStamp = anchor.creationStamp ?? (version > 0 ? stored?.creation_stamp : undefined);
  return { accountId, draftId, draftEpoch, version, draft, publishing, pendingImages, pendingReset, afterReset: anchor.afterReset, creationStamp };
}

async function reconcilePreviousWrite(
  api: Api, previous: DraftWrite, inSession: () => boolean, admit: () => boolean,
  guarded: boolean,
): Promise<DraftSaveAnchor | null> {
  const body = await readAfterLostWrite(api, previous, inSession);
  if (!admit()) throw undoUnavailable();
  const retry = { version: previous.version, afterReset: previous.afterReset, creationStamp: previous.creationStamp };
  if (!body) return retry;
  const current = launchStore.get();
  if (canConfirmWriteFromRead(previous) && body.version > previous.version && body.published_launch_id === null
    && current.publishedLaunchId === null && body.publishing === previous.publishing
    && current.publishing === previous.publishing && matchesStoredDraft(body.draft, previous.draft)
    && matchesImages(body, previous.pendingImages)) {
    // Nothing remains to save. Confirm a stored result without treating the new
    // version as permission to retry the uncertain write or rebase local typing.
    if (!matchesLocalDraft(body, current)) holdDraftSave();
    if (!adoptLaunchDraft(body, "save", false)) holdDraftSave();
    return null;
  }
  // An uncommitted restore may still be one version behind its own reset.
  // Only the original receipt can authorize that version, not the read.
  if (previous.afterReset && body.version === previous.version + 1
    && !body.publishing && body.published_launch_id === null) return retry;
  applyReconciledPredecessor(body, previous, guarded);
  return retry;
}

async function sendWithRecovery(api: Api, write: DraftWrite, signal: AbortSignal | undefined, guarded: boolean, recovery: UndoRecovery) {
  const attempt = await sendDraftWrite(api, write, signal);
  if (!recovery.inSession() || !writeIsUncertain(attempt.answer)) return attempt;
  recovery.remember(attempt.write);
  return guarded ? recoverLostUndo(api, attempt, recovery) : attempt;
}

async function draftSaveAnchor(
  api: Api, uncertain: RefObject<DraftWrite | null>, inSession: () => boolean, admit: () => boolean, guarded: boolean,
): Promise<DraftSaveAnchor | null> {
  const previous = uncertain.current;
  if (!previous || !sameDraftSession(previous)) return { afterReset: null };
  // The server can confirm this exact reset and save the new state in one
  // compare-and-set. Do not treat any other advanced version as our own.
  if (previous.pendingReset) return { version: previous.version, afterReset: previous.pendingReset, creationStamp: previous.creationStamp };
  const anchor = await reconcilePreviousWrite(api, previous, inSession, admit, guarded);
  uncertain.current = null;
  return anchor;
}

function editorCreationSignal(write: DraftWrite, editor: AbortController | null): AbortSignal | undefined {
  return write.version === 0 && !write.afterReset ? editor?.signal ?? AbortSignal.abort() : undefined;
}

/**
 * Saves the typed draft, one save at a time, after a pause in typing; the
 * returned `save` resolves once the store holds a stored version.
 */
export function useLaunchSave(api: Api, state: Pick<LaunchState, "draft" | "dirty" | "phase" | "saveConflict" | "pendingImages" | "pendingReset">): SaveLaunch {
  const toast = useToast();
  const captureScope = useCaptureViewerScope();
  const uncertain = useRef<DraftWrite | null>(null);
  const editor = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    editor.current = controller;
    return () => controller.abort();
  }, []);
  const save = useCallback<SaveLaunch>((stillCurrent) => {
    const session = launchStore.get();
    const scope = captureScope();
    const inSession = () => scope() && sameDraftSession(session);
    const admit = () => inSession() && (!stillCurrent || stillCurrent());
    const guarded = Boolean(stillCurrent);
    return queueLaunchWrite(session.accountId, async () => {
      if (!admit()) return missedDraftSave(guarded);
      if (launchStore.get().saveConflict) throw draftSaveConflict();
      const anchor = await draftSaveAnchor(api, uncertain, inSession, admit, guarded);
      if (!anchor) return;
      if (!admit()) throw undoUnavailable();
      const write = activeDraftWrite(guarded, anchor);
      if (!write) return;
      const signal = editorCreationSignal(write, editor.current);
      if (signal?.aborted) return;
      const remember = (pending: DraftWrite) => {
        uncertain.current = pending;
        launchStore.set({ dirty: true });
      };
      const attempt = await sendWithRecovery(api, write, signal, guarded, { inSession, admit, remember });
      if (!inSession()) return missedDraftSave(guarded);
      if (!writeIsUncertain(attempt.answer)) uncertain.current = null;
      if (guarded && !admit()) rejectSupersededUndo(attempt.answer);
      await applySaveAnswer(api, attempt.write, attempt.answer, toast, guarded || anchor.version !== undefined);
    });
  }, [api, captureScope, toast]);

  const { draft, dirty, phase, saveConflict, pendingImages, pendingReset } = state;
  useLayoutEffect(() => {
    if (!pendingReset || !dirty || saveConflict || phase !== "ready") return;
    const session = launchStore.get();
    const inReset = () => sameDraftSession(session) && launchStore.get().pendingReset === pendingReset;
    // Reset is an explicit action. Do not lose it to the typing debounce or
    // let a tab reload before the same save confirms the fields and images.
    void saveWithReloadWarning(save).catch((error: unknown) => {
      if (inReset()) toast("Draft reset couldn’t be confirmed", {
        tone: "error", sub: publicErrorMessage(error, "Check the saved draft before you leave.", "request_failed"),
      });
    }).finally(() => {
      if (inReset()) launchStore.set({ pendingReset: null });
    });
  }, [dirty, phase, saveConflict, pendingReset, save, toast]);

  useEffect(() => {
    if (!dirty || pendingReset || saveConflict || phase !== "ready") return;
    const timer = setTimeout(() => {
      void save().catch(() => undefined);
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [draft, dirty, phase, saveConflict, pendingImages, pendingReset, save]);
  return save;
}

function adoptMediaResponse(body: LaunchDraftResponse): void {
  const current = launchStore.get();
  if (current.saveConflict || body.draft_id !== current.draftId || body.version < current.version) return;
  const sameText = current.stored !== null && matchesStoredDraft(body.draft, current.stored.draft);
  if (current.dirty && !sameText) {
    // Display confirmed media, but let the save queue verify matching local
    // text directly before adopting the version or declaring it saved.
    if (matchesStoredDraft(body.draft, current.draft)) {
      if (!current.pendingImages) launchStore.set({ logoUrl: body.logo_url, cover: body.cover });
    }
    else launchStore.set({ saveConflict: true });
    return;
  }
  adoptLaunchDraft(body, sameText ? "save" : "conflict");
}

function reportImageFailure(answer: Exclude<Awaited<ReturnType<typeof uploadLaunchLogo>>, { status: "ok" }>, kind: "logo" | "cover", toast: ReturnType<typeof useToast>): void {
  const invalid = answer.status === "refused" && (answer.code === "invalid_logo" || answer.code === "invalid_cover");
  const sub = diagnosticMessage(invalid ? (kind === "logo" ? SOCIAL_ERROR_MESSAGES.invalid_logo : "Use a still PNG, JPEG or WebP image.") : "Try again in a moment.", answer);
  toast(kind === "logo" ? "The logo didn’t upload" : "The banner didn’t upload", { tone: "error", sub });
}

function canUpdateMedia(inSession: () => boolean): boolean {
  const current = launchStore.get();
  return inSession() && !current.saveConflict && !current.publishing && current.publishedLaunchId === null;
}

function holdBlockedMedia(answer: WriteResponse): void {
  // The draft may be newer than this editor after a timeout or a version conflict.
  // Keep the editor open for copying until the creator reloads the saved draft.
  if (writeIsUncertain(answer) || (answer.status === "refused" && answer.code === "draft_conflict")) {
    launchStore.set({ saveConflict: true, dirty: true });
  }
}

async function uploadImage(api: Api, save: () => Promise<void>, scope: () => boolean, toast: ReturnType<typeof useToast>, kind: "logo" | "cover", file: File): Promise<void> {
  if (file.size > (kind === "logo" ? CREATE_LOGO_MAX_BYTES : SALE_COVER_MAX_BYTES)) {
    if (kind === "logo" && canUpdateMedia(scope)) launchStore.set({ logoFailed: true });
    const sub = diagnosticMessage("Choose a smaller file.", { code: kind === "logo" ? "invalid_logo" : "invalid_cover" });
    toast(kind === "logo" ? "Use a logo under 2 MB" : "Use a banner under 4 MB", { tone: "error", sub });
    return;
  }
  const session = launchStore.get();
  const { draftId } = session;
  const inSession = () => scope() && sameDraftSession(session);
  if (!draftId || !canUpdateMedia(inSession)) return;
  const preview = URL.createObjectURL(file);
  const previewKey = kind === "logo" ? "logoPreview" : "coverPreview";
  launchStore.set({ [previewKey]: preview, dirty: true, ...(kind === "logo" && { logoFailed: false }) });
  let uploaded = false;
  const saved = save();
  // Reserve the next slot before autosave can enter between the save and upload.
  await queueLaunchWrite(session.accountId, async () => {
    try {
      await saved;
      if (!canUpdateMedia(inSession)) return;
      const { version } = launchStore.get();
      if (version === 0) return;
      const answer = await draftRequestWithin(api, (options) => kind === "logo"
        ? uploadLaunchLogo(options, draftId, version, file) : uploadLaunchCover(options, draftId, version, file));
      if (!inSession()) return;
      holdBlockedMedia(answer);
      if (answer.status === "ok") {
        adoptMediaResponse(answer.body);
        uploaded = !!answer.body.logo_url && launchStore.get().logoUrl === answer.body.logo_url;
      } else reportImageFailure(answer, kind, toast);
    } catch (error) {
      if (inSession()) toast("The image didn’t upload", { tone: "error", sub: publicErrorMessage(error, "Try again in a moment.", "upload_failed") });
    } finally {
      URL.revokeObjectURL(preview);
      // A second upload in this editor may already own the preview.
      if (launchStore.get()[previewKey] === preview) {
        launchStore.set({ [previewKey]: null, ...(kind === "logo" && !uploaded && { logoFailed: true }) });
      }
    }
  });
}

/** The logo and the cover: shown at once from the picked file, uploaded once the draft is stored. */
export function useLaunchImages(api: Api, save: () => Promise<void>) {
  const toast = useToast();
  const captureScope = useCaptureViewerScope();
  const upload = useCallback((kind: "logo" | "cover", file: File) => uploadImage(api, save, captureScope(), toast, kind, file), [api, save, captureScope, toast]);
  const removeCover = useCallback(() => {
    const session = launchStore.get();
    const { draftId } = session;
    const scope = captureScope();
    const inSession = () => scope() && sameDraftSession(session);
    if (!draftId || !canUpdateMedia(inSession) || session.coverRemoving) return Promise.resolve();
    launchStore.set({ coverRemoving: true });
    const saved = session.dirty ? save() : null;
    return queueLaunchWrite(session.accountId, async () => {
      try {
        await saved;
      } catch (error) {
        if (inSession()) toast("The banner couldn’t be removed", { tone: "error", sub: publicErrorMessage(error, "Save your draft, then try again.", "draft_save_failed") });
        return;
      }
      const { version } = launchStore.get();
      if (!canUpdateMedia(inSession) || version === 0) return;
      const answer = await draftRequestWithin(api, (options) => removeLaunchCover(options, draftId, version));
      if (!inSession()) return;
      holdBlockedMedia(answer);
      if (answer.status === "ok") adoptMediaResponse(answer.body);
      else toast("The banner couldn’t be removed", { tone: "error", sub: diagnosticMessage("Try again in a moment.", answer) });
    }).finally(() => {
      if (scope() && launchStore.get().editorEpoch === session.editorEpoch) launchStore.set({ coverRemoving: false });
    });
  }, [api, captureScope, save, toast]);
  return { upload, removeCover };
}

/** Asks the backend to reconcile the first transaction before unlocking edits. */
export function useLaunchDraftEdit(api: Api): () => void {
  const toast = useToast();
  const captureScope = useCaptureViewerScope();
  return useCallback(() => {
    const current = launchStore.get();
    const { accountId, draftId, version, editorEpoch } = current;
    if (!draftId || current.checkingDraftEdit || !canRequestLaunchEdit(current)) return;
    const scope = captureScope();
    const inEditor = () => scope() && launchStore.get().editorEpoch === editorEpoch;
    const stillCurrent = () => inEditor() && sameDraftSession(current) && launchStore.get().version === version;
    const report = (message: string) => {
      if (!stillCurrent()) return;
      if (launchStore.get().sheetOpen) launchStore.set({ publishError: message });
      else toast("Draft is still locked", { tone: "error", sub: message });
    };

    launchStore.set({ checkingDraftEdit: true });
    void queueLaunchWrite(accountId, async () => {
      if (!stillCurrent() || !canRequestLaunchEdit(launchStore.get())) return;
      const creationStamp = current.stored?.creation_stamp;
      const answer = await draftRequestWithin(api, (options) => reopenLaunchDraft(options, draftId, version, creationStamp));
      if (!stillCurrent()) return;
      if (answer.status === "ok" && answer.body.draft_id === draftId && !answer.body.publishing
        && (creationStamp === undefined || answer.body.creation_stamp === creationStamp)
        && adoptLaunchDraft(answer.body, "read")) {
        launchStore.set(DRAFT_UNLOCKED);
        toast("Draft unlocked");
        return;
      }
      const message = answer.status !== "ok" && answer.code === "draft_published"
        ? "Blast is still tracking this transaction. Resume launching or reset the draft."
        : answer.status !== "ok" && answer.code === "draft_conflict" ? "The saved draft changed. Reload this page and try again."
        : answer.status !== "ok" && answer.code === "draft_limit" ? "You’ve reached the limit for editable drafts. The launch is still saved."
        : "Blast couldn’t check the saved transaction. Try again.";
      report(diagnosticMessage(message, answer));
    }).catch((error: unknown) => {
      report(publicErrorMessage(error, "Blast couldn’t check the saved transaction. Try again.", "request_failed"));
    }).finally(() => {
      if (inEditor()) launchStore.set({ checkingDraftEdit: false });
    });
  }, [api, captureScope, toast]);
}

// Nothing reached the publisher. Return to the live payment summary without
// a server draft reconciliation that could replace the creator's edits.
class PaymentChanged extends Error {}

const DRAFT_CHANGED = "The saved draft changed. Review it before launching.";

/** What a stopped routed launch changes on the card (applied last, over the stop's own words). */
function routedStop(error: unknown, reconciled: boolean): Partial<LaunchState> {
  // The server already recorded this launch: that answer wins over any failure, so the done sheet
  // carries no error (a routed refusal, or a record naming another launch).
  if (reconciled && launchStore.get().publishedLaunchId) return { sheetOpen: true, publishError: null, publishCancelled: false, reviewAgain: false };
  // Moved figures are quoted again on the card; its new figures are reviewed before the step resumes.
  if (error instanceof LaunchReviewAgain) {
    // The draft just read back has the new launch price. The post-quantum price is only on the page's own context.
    const { context } = launchStore.get();
    const terms = error instanceof LaunchPriceChanged ? error.postQuantum : undefined;
    return { reviewAgain: true, payRoute: undefined, ...(terms ? { context: { ...context, post_quantum: terms } } : {}) };
  }
  // The ticket left the wallet: the launch may exist, so its progress is read again from the chain.
  if (error instanceof LaunchMayExist) return { receipt: undefined, receiptError: null };
  return {};
}

/**
 * A reviewed launch that swaps another coin into a payment: before `publish_coin` and again right
 * before `create_launch` it reads the Blast wallet afresh, quotes the reviewed coins again and
 * holds the figures to the review (`planLaunchPay` with `reviewed`).
 */
function launchPaymentRouting(input: Readonly<{
  reviewed: LaunchPayPlan;
  creator: string;
  costs: NonNullable<ReturnType<typeof currentLaunchPayment>["costs"]>;
  fee: bigint;
  queries: ReturnType<typeof useAppQueryClient>;
  options: LaunchApiOptions;
  reader: ReturnType<typeof walletCoinBalanceReader>;
}>): LaunchPaymentRouting {
  const { reviewed, creator, costs, fee, queries, options, reader } = input;
  const quoteCoin = quotePayCoin(costs);
  const read = tradeQuoteReader((body, signal) => requestTradeQuote({ getAccessToken: options.getAccessToken, signal }, body));
  return {
    coins: reviewed.routes.map((route) => route.pay),
    async plan(step) {
      options.signal?.throwIfAborted();
      const [wallet, sui, quoteAtoms] = await Promise.all([
        queries.fetchQuery({ ...walletQuery(options.getAccessToken), staleTime: 0 }),
        reader.read(creator, SUI_COIN_TYPE),
        costs.separate ? reader.read(creator, quoteCoin.coinType) : Promise.resolve(null),
      ]).catch(() => {
        throw new PublicError("Couldn’t read your wallet. Nothing was sent.", { code: "service_unavailable" });
      });
      if (wallet.address !== creator || !wallet.coins) throw new PublicError("Couldn’t read your wallet. Nothing was sent.", { code: "service_unavailable" });
      const coins = withExactBalances(walletCoinViews(wallet), [{ coin: SUI_PAY_COIN, atoms: sui }, ...(quoteAtoms === null ? [] : [{ coin: quoteCoin, atoms: quoteAtoms }])]);
      const result = await planLaunchPay({ coins, quoteCoin, fee, buy: costs.buy, gas: routedStepGas(step, costs), read, reviewed, signal: options.signal });
      if ("plan" in result) return result.plan;
      if (result.action === "review") throw new LaunchReviewAgain(result.refusal, { code: "price_moved" });
      throw new PublicError(result.refusal, { code: result.action === "retry" ? "service_unavailable" : "insufficient_balance" });
    },
  };
}

async function runLaunch(
  api: Api,
  save: () => Promise<void>,
  privy: PrivyCoinSigner | null,
  sameDraft: () => boolean,
  reviewed: LaunchState,
  queries: ReturnType<typeof useAppQueryClient>,
  onConfirmed: PublishConfirmation,
): Promise<string> {
  const creator = reviewed.selfAddress;
  if (!creator) throw new PaymentChanged();
  const requireSameDraft = () => {
    const latest = launchStore.get();
    const terms = selectedPostQuantum(latest);
    const approved = selectedPostQuantum(reviewed);
    if (!sameDraft() || latest.selfAddress !== reviewed.selfAddress || latest.networkFees !== "wallet"
      || latest.editRevision !== reviewed.editRevision
      || terms?.worker !== approved?.worker || terms?.fee_mist !== approved?.fee_mist) throw new PublicError("The launch draft changed. Reopen the original draft to resume.");
    if (creationFeeOf(latest) !== creationFeeOf(reviewed)) throw new LaunchPriceChanged();
  };
  if (!navigator.locks) throw new PublicError("This browser can’t safely coordinate launching. Use a current browser.");
  await save();
  requireSameDraft();
  const current = launchStore.get();
  if (current.staleDraft) throw new PublicError(STALE_DRAFT, { code: "draft_stale" });
  if (current.dirty || !current.draftId || current.version === 0 || current.logoPreview || current.coverPreview) throw new PublicError("Wait for your draft and images to finish saving, then launch.");
  // Reuse fresh reads. A draft can stay open long past the wallet cache lifetime.
  const reader = walletCoinBalanceReader(queries, api().getAccessToken, () => () => sameDraft() && launchStore.get().selfAddress === creator);
  const coins: string[] = [SUI_COIN_TYPE];
  if (current.draft.first_buy > 0 && current.draft.quote_type !== SUI_COIN_TYPE) coins.push(current.draft.quote_type);
  try {
    await Promise.all(coins.map(coin => reader.read(creator, coin)));
  } catch {
    throw new PaymentChanged();
  }
  requireSameDraft();
  const payment = currentLaunchPayment({ ...launchStore.get(), sheetOpen: false }, queries);
  if (!payment.eligible || !payment.costs) throw new PaymentChanged();
  // The fresh balance can pay another way than the one confirmed.
  if (launchStore.get().confirmed?.paysWith !== paysWith(current, payment)) throw new PaymentChanged();
  const { own, worker } = payment.costs;
  const draftId = current.draftId;
  const postQuantum = selectedPostQuantum(current);
  // The figures the person reviewed (or the last press used): a routed launch is quoted again against them.
  const reviewedRoute = reviewedRouteOf(current, payment.routed, payment.costs);
  const [{ publishLaunch }, { loadPublishSigner }, { createMainnetClient }] = await Promise.all([
    import("./launch-publish-flow.ts"),
    import("../create/create-publish-wallet.ts"),
    import("../sponsored-transaction.ts"),
  ]);
  requireSameDraft();
  const options = api(accountSwitchSignal);
  // The creator pays launch gas (owner ruling 2026-12-05); Create's presale steps stay sponsored.
  const signer = await loadPublishSigner(options, creator, privy, "wallet");
  // Only the account's Blast wallet pays from another coin; any other signer keeps paying directly.
  if (reviewedRoute && signer.kind !== "privy") throw new PublicError("Your publishing wallet changed. Review the launch again.");
  const routing = reviewedRoute && current.rules
    ? launchPaymentRouting({ reviewed: reviewedRoute, creator: signer.address, costs: payment.costs, fee: BigInt(current.rules.creation_fee), queries, options, reader })
    : undefined;
  // A resume, after a cancel or a lost answer, is held to this press's figures, not to newer card quotes.
  const pinFor = pressedFor(current, payment.costs);
  if (routing && reviewedRoute && pinFor && sameDraft()) launchStore.set({ pressedRoute: { plan: reviewedRoute, for: pinFor } });
  return publishWithDraftLock("launch", draftId, signer.address, async () => {
    requireSameDraft();
    return publishLaunch({
      api: options,
      client: createMainnetClient(),
      storage: window.localStorage,
      draftId,
      version: current.version,
      creator: signer.address,
      fee: signer.fee,
      postQuantum,
      launchFee: postQuantum ? undefined : launchFeeOf(current),
      launchSuiMist: current.stored?.payment_state === "legacy" ? own : own - worker,
      paymentState: current.stored?.payment_state,
      refundsToDraft: current.stored?.recovery !== undefined,
      ...(routing ? { payment: routing } : {}),
      sign: (bytes) => {
        requireSameDraft();
        // Every step signs through here, and a draft can go stale while an
        // earlier one is still with the wallet: no step is signed against a
        // draft whose stored version could not be read.
        if (launchStore.get().saveConflict) throw draftSaveConflict();
        if (launchStore.get().staleDraft) throw new PublicError(STALE_DRAFT, { code: "draft_stale" });
        return signer.sign(bytes);
      },
      onConfirmed: (step, digest, detail) => {
        if (sameDraft()) onConfirmed(step, digest, detail);
      },
      recorded: (body) => adoptRecoveredLaunch(body, sameDraft),
      progress: (publishStep) => {
        requireSameDraft();
        launchStore.set({ publishStep });
      },
    });
  });
}

/** Launching: saves, then signs and sends the three steps, resuming saved progress. */
function launchStopped(error: unknown, reconciled: boolean): Partial<LaunchState> {
  // A no in the wallet is a calm status, not an alert.
  const stopped = publishStopped(error, "Launching could not finish.", "launch_failed");
  return {
    deposit: error instanceof LaunchFundingError ? error.deposit : null,
    publishError: stopped.message, publishCancelled: stopped.cancelled,
    ...routedStop(error, reconciled),
  };
}

/** A retry must never silently use another tab's new fee recipient. */
function reviewSavedRecipient(attempted: LaunchState["draft"], error: unknown): boolean {
  const { draft, publishing, publishedLaunchId } = launchStore.get();
  if (publishing || publishedLaunchId) return false;
  const changed = draft.creator_fee_recipient !== attempted.creator_fee_recipient || draft.creator_x_handle !== attempted.creator_x_handle;
  const recipient = launchCreatorFeeRecipient(draft);
  const missing = !changed && recipient.kind === "x" && error instanceof PublicError && error.code === "creator_x_not_found";
  if (!changed && !missing) return false;
  launchStore.set({
    recipientOpen: true, returnToRecipient: true, sheetOpen: false, publishStep: null,
    missingCreatorX: missing ? recipient.handle : null, reviewed: true,
  });
  return true;
}

/**
 * The draft read back after a failure already says what to do next: review
 * a recipient another tab changed, or a refund the server unwound, which the
 * card names above a draft that is editable again.
 */
export function answeredByReadBack(attempted: LaunchState, error: unknown): boolean {
  if (reviewSavedRecipient(attempted.draft, error)) return true;
  const refund = launchRefundNotice(launchStore.get());
  if (!refund || refund.refund_digest === attempted.stored?.recovery?.refund?.refund_digest) return false;
  launchStore.set({ sheetOpen: false, publishStep: null, publishError: null });
  return true;
}

/** The draft read back can also cost more than the one confirmed, or differ from it (another tab saved it): Resume must not send that unseen. */
function changeReadBack(attempted: LaunchState, error: unknown): unknown {
  if (error instanceof LaunchReviewAgain) return error;
  const latest = launchStore.get();
  const before = launchCosts(attempted);
  const now = launchCosts(latest);
  if (before && now && (now.fee > before.fee || now.buy > before.buy || now.quote.quote_type !== before.quote.quote_type)) return new LaunchPriceChanged();
  if (latest.publishedLaunchId || sameCoin(latest, attempted)) return error;
  return new LaunchReviewAgain(DRAFT_CHANGED, { code: "draft_stale" });
}

/** The same settings and the same two pictures. */
function sameCoin(left: LaunchState, right: LaunchState): boolean {
  return matchesStoredDraft(left.draft, right.draft) && left.logoUrl === right.logoUrl && left.cover?.url === right.cover?.url;
}

async function checkLaunchProgress(creator: string, draftId: string, version: number, progress: LaunchDraftResponse["launch_progress"]) {
  const [{ launchReceipt }, { createMainnetClient }] = await Promise.all([
    import("./launch-publish-flow.ts"), import("../sponsored-transaction.ts"),
  ]);
  return launchReceipt({ storage: window.localStorage, client: createMainnetClient(), draftId, version, creator }, progress);
}

export function useLaunchReceipt(state: LaunchState) {
  const { publishing, publishedLaunchId, draftId, draftEpoch, version, selfAddress, receipt, receiptError } = state;
  const progress = state.stored?.launch_progress;
  useEffect(() => {
    if (!publishing || publishedLaunchId || receipt !== undefined || receiptError || !draftId || !selfAddress) return;
    let cancelled = false;
    const apply = (change: Partial<LaunchState>) => {
      const latest = launchStore.get();
      if (!cancelled && latest.draftEpoch === draftEpoch && latest.version === version && latest.selfAddress === selfAddress && latest.draftId === draftId) {
        launchStore.set(change);
      }
    };
    void checkLaunchProgress(selfAddress, draftId, version, progress).then(
      result => apply({ receipt: result }),
      (error: unknown) => apply({ receiptError: publicErrorMessage(error, "Couldn’t check launch progress.") }),
    );
    return () => { cancelled = true; };
  }, [publishing, publishedLaunchId, receipt, receiptError, progress, draftId, draftEpoch, version, selfAddress]);
}

async function finishConfirmedLaunch(current: LaunchState, api: Api, sameDraft: () => boolean) {
  const { recordConfirmedLaunch } = await import("./launch-publish-flow.ts");
  if (!sameDraft() || launchStore.get().receipt !== current.receipt || !current.draftId || !current.selfAddress || !current.receipt?.launchId) {
    throw draftSaveConflict();
  }
  return recordConfirmedLaunch({
    storage: window.localStorage, api: api(), draftId: current.draftId, creator: current.selfAddress,
    recorded: (body) => adoptRecoveredLaunch(body, sameDraft),
  }, current.receipt.launchId);
}

/**
 * A launch an earlier approval created: the recorded draft carries the
 * figures that executed (the server restores its first buy), so the page
 * shows those rather than the change that did not apply.
 */
function adoptRecoveredLaunch(body: LaunchDraftResponse, sameDraft: () => boolean): void {
  if (!sameDraft() || body.draft_id !== launchStore.get().draftId || !launchRecoveredLaunch({ stored: body, publishedLaunchId: body.published_launch_id })) return;
  launchStore.set({ stored: body, version: body.version, draft: body.draft, dirty: false });
}

export function useLaunchPublish(api: Api, save: () => Promise<void>, privy: RefObject<PrivyCoinSigner | null>): () => void {
  const queries = useAppQueryClient();
  const launching = useRef(false);
  const captureConfirmation = usePublishConfirmationToast();
  const captureScope = useCaptureViewerScope();
  return useCallback(() => {
    const current = launchStore.get();
    if (launching.current) return;
    const payment = currentLaunchPayment(current, queries);
    if (!payment.eligible && !payment.finish) {
      // A retry can outlive the balance or draft that opened the sheet.
      if (current.sheetOpen && current.publishError) launchStore.set({ sheetOpen: false, reviewing: true });
      return;
    }
    if (!current.reviewing && needsReview(current, payment)) {
      launchStore.set({ sheetOpen: false, reviewing: true });
      return;
    }
    const sameViewer = captureScope();
    launching.current = true;
    launchStore.set({ publishError: null, publishCancelled: false, reviewAgain: false, deposit: null, reviewing: false, confirmed: { by: current.selfAddress, paysWith: paysWith(current, payment) }, sheetOpen: true, publishStep: payment.finish ? "create_launch" : "publish_coin" });
    const { accountId, draftId, draftEpoch, editorEpoch } = launchStore.get();
    const sameEditor = () => {
      const current = launchStore.get();
      return current.editorEpoch === editorEpoch && current.accountId === accountId && current.draftId === draftId;
    };
    const sameDraft = () => sameViewer() && sameEditor() && launchStore.get().draftEpoch === draftEpoch;
    const canReportFailure = () => {
      if (!sameEditor()) return false;
      if (!sameViewer() || launchStore.get().selfAddress !== current.selfAddress) {
        launchStore.set({ sheetOpen: false, publishStep: null });
        return false;
      }
      if (sameDraft()) return true;
      launchStore.set({ reviewAgain: true, publishError: diagnosticMessage(DRAFT_CHANGED, { code: "draft_stale" }) });
      return false;
    };
    let saveFailedBeforeLaunch = false;
    const saveForLaunch = () => save().catch((error: unknown) => {
      saveFailedBeforeLaunch = true;
      throw error;
    });
    const keepUnsavedDraft = () => saveFailedBeforeLaunch && launchStore.get().dirty && !launchStore.get().saveConflict;
    const submit = payment.finish
      ? finishConfirmedLaunch(current, api, sameDraft)
      : runLaunch(api, saveForLaunch, privy.current, sameDraft, current, queries, captureConfirmation());
    void submit
      .then((launchId) => {
        if (!sameDraft()) return;
        launchStore.set({ publishedLaunchId: launchId, publishing: true });
        void queries.invalidateQueries({ queryKey: queryKeys.feed.all });
        void queries.invalidateQueries({ queryKey: queryKeys.me.creatorNoticeRoot() });
      })
      .catch(async (error: unknown) => {
        if (!canReportFailure()) return;
        if (error instanceof PaymentChanged) {
          launchStore.set({ sheetOpen: false, publishStep: null, reviewing: true });
          return;
        }
        if (keepUnsavedDraft()) {
          // No publication reached the server. Keep the unconfirmed text and
          // its save queue intact so Retry can reconcile instead of reloading.
          launchStore.set({ publishError: publicErrorMessage(error, "Your draft couldn’t save. Try again.", "draft_save_failed") });
          return;
        }
        const answer = draftId && !launchStore.get().saveConflict ? await draftRequestWithin(api, (options) => fetchLaunchDraft(options, draftId)) : null;
        if (!canReportFailure()) return;
        if (launchStore.get().saveConflict) {
          launchStore.set({ publishError: draftSaveConflict(error instanceof PublicError ? error : undefined).message });
          return;
        }
        const reconciled = answer?.status === "ok" && adoptLaunchDraft(answer.body, "read");
        if (reconciled && answeredByReadBack(current, error)) return;
        launchStore.set({
          // A failed publish may already have changed server state.
          ...(draftId && !reconciled ? { staleDraft: true } : {}),
          ...launchStopped(reconciled ? changeReadBack(current, error) : error, Boolean(reconciled)),
        });
      })
      .finally(() => {
        launching.current = false;
      });
  }, [api, save, privy, queries, captureConfirmation, captureScope]);
}
