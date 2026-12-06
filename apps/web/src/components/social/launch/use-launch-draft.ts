"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { diagnosticMessage, PublicError, publicErrorCopy, publicErrorMessage } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { parseLaunchDraft, sameLaunchDraft } from "@blast/core/modules/social/launch/model.ts";
import { CREATE_LOGO_MAX_BYTES } from "@blast/core/web/contracts/create.ts";
import { launchDraftResponseSchema, type LaunchDraftResponse, type LaunchPageContext } from "@blast/core/web/contracts/launch.ts";
import { SALE_COVER_MAX_BYTES } from "@blast/core/web/contracts/sales.ts";

import { usePublishConfirmationToast, type PublishConfirmation } from "../use-publish-confirmation-toast";
import type { PrivyCoinSigner } from "../coins/signers.tsx";
import type { SocialViewer } from "../SignInGate";
import { fetchLatestLaunchDraftId, fetchLaunchDraft, removeLaunchCover, saveLaunchDraft, uploadLaunchCover, uploadLaunchLogo, type LaunchApiOptions } from "./launch-client";
import { admittedLaunchDraft, awaitsDefaultAmounts, initialLaunchState, issuesOf, launchStore, type LaunchState } from "./launch-store";

const SAVE_DELAY_MS = 800;
/** The server’s current draft could not be recovered after an edit or publish failure. */
const STALE_DRAFT = "Your draft couldn’t be reloaded. Reload this page, then launch again.";
/** The draft read's generic failure: the load error's title already says it, so only its code shows. */
export const NOT_LOADED = "Check your connection, then try again.";

type Api = (signal?: AbortSignal) => LaunchApiOptions;
export type SaveLaunch = (stillCurrent?: () => boolean) => Promise<void>;

/** Applies a stored draft the server answered, keeping typing that has not gone out yet. */
export function adoptLaunchDraft(body: LaunchDraftResponse, source: "read" | "save" | "conflict"): boolean {
  const current = launchStore.get();
  const sameDraft = current.draftId === body.draft_id;
  if (!sameDraft && source !== "read") return false;
  // Publishing can start and finish without bumping the version. Reopening an
  // unsuccessful publication does bump it, so only a newer row can unfreeze it.
  const frozen = body.publishing || body.published_launch_id !== null;
  if (sameDraft && (body.version < current.version
    || (current.publishedLaunchId !== null && body.published_launch_id !== current.publishedLaunchId)
    || (current.publishing && !frozen && body.version === current.version))) return false;
  const keepTyping = source === "save";
  const draft = frozen ? body.draft : admittedLaunchDraft(body.draft, body.rules);
  const replaced = !(keepTyping && current.dirty);
  launchStore.set({
    phase: "ready",
    staleDraft: sameDraft && source !== "read" && current.staleDraft,
    draftId: body.draft_id,
    version: body.version,
    draftEpoch: current.draftEpoch + (keepTyping ? 0 : 1),
    rules: body.rules,
    logoUrl: body.logo_url,
    publishing: body.publishing,
    cover: body.cover,
    publishedLaunchId: body.published_launch_id,
    // A swapped coin is saved back, so the stored draft stops holding it.
    ...(replaced ? { draft, dirty: draft !== body.draft } : {}),
    // A loaded draft keeps its own amounts. One stored before its price arrived gets them now, and saves them.
    // It is also somebody else's work — the first load, or another tab's draft —
    // so nothing in it counts as typed here. An autosave answer (`keepTyping`)
    // is this page's own draft coming back, and keeps the mark.
    ...(keepTyping ? {} : { amountsTyped: false, amountsFor: !frozen && awaitsDefaultAmounts(draft, current.touched) ? draft.quote_type : null }),
  });
  return true;
}

/** The page's calls with the viewer's current credentials. */
export function useLaunchApi(viewer: Pick<SocialViewer, "getAccessToken">): Api {
  const tokens = useRef(viewer.getAccessToken);
  useEffect(() => {
    tokens.current = viewer.getAccessToken;
  }, [viewer.getAccessToken]);
  return useCallback((signal?: AbortSignal): LaunchApiOptions => ({ getAccessToken: () => tokens.current?.() ?? Promise.resolve(null), signal }), []);
}

async function loadNewest(api: Api, signal: AbortSignal): Promise<void> {
  const latest = await fetchLatestLaunchDraftId(api(signal));
  if (signal.aborted) return;
  if (latest.status !== "ok") return launchStore.set({ phase: "error", errorMessage: diagnosticMessage(publicErrorCopy(latest.code, NOT_LOADED), latest) });
  if (latest.body === null) return launchStore.set({ phase: "ready", draftId: crypto.randomUUID(), version: 0 });
  const draft = await fetchLaunchDraft(api(signal), latest.body);
  if (signal.aborted) return;
  if (draft.status === "ok") adoptLaunchDraft(draft.body, "read");
  else launchStore.set({ phase: "error", errorMessage: diagnosticMessage(publicErrorCopy(draft.code, NOT_LOADED), draft) });
}

/** Loads the account's newest unpublished draft once the account is known; a visitor is asked to sign in. */
export function useLaunchLoad(input: Readonly<{ context: LaunchPageContext; signedIn: boolean; sessionPending: boolean; ready: boolean; accountId: string | null; api: Api }>): void {
  const { context, signedIn, sessionPending, ready, accountId, api } = input;
  useEffect(() => {
    if (!context.publish.available) return;
    if (!signedIn && !sessionPending) {
      launchStore.reset({ ...initialLaunchState(context), phase: "visitor" });
      return;
    }
    if (!ready || !accountId) return;
    const controller = new AbortController();
    launchStore.reset({ ...initialLaunchState(context), accountId });
    void loadNewest(api, controller.signal);
    return () => controller.abort();
  }, [context, signedIn, sessionPending, ready, accountId, api]);
}

type DraftSession = Pick<LaunchState, "accountId" | "draftId" | "draftEpoch">;
type DraftWrite = DraftSession & Pick<LaunchState, "version" | "draft"> & { draftId: string };

function sameDraftSession(session: DraftSession): boolean {
  const { accountId, draftId, draftEpoch } = launchStore.get();
  return accountId === session.accountId && draftId === session.draftId && draftEpoch === session.draftEpoch;
}

function undoUnavailable(message = "The draft changed before Undo could finish saving.") {
  return new PublicError(message, { code: "draft_undo_unavailable" });
}

function isPreviousWrite(body: LaunchDraftResponse, write: DraftWrite): boolean {
  if (body.version !== write.version + 1) return false;
  try {
    return sameLaunchDraft(parseLaunchDraft(body.draft), parseLaunchDraft(write.draft));
  } catch {
    return false;
  }
}

/** A lost PUT response doesn't tell us whether the server moved the version. Never overwrite an independent advance. */
async function reconcileDraftWrite(api: Api, write: DraftWrite, toast: ReturnType<typeof useToast>, stillCurrent?: () => boolean): Promise<void> {
  const answer = await fetchLaunchDraft(api(), write.draftId);
  if (!sameDraftSession(write) || (stillCurrent && !stillCurrent())) throw undoUnavailable();
  if (answer.status !== "ok") {
    if (write.version === 0 && answer.status === "refused" && answer.code === "not_found") return;
    throw new PublicError("The saved draft couldn’t be confirmed. Check your connection, then edit again to retry.", answer);
  }
  const { body } = answer;
  if (body.draft_id !== write.draftId || body.version < write.version) {
    launchStore.set({ staleDraft: true });
    throw new PublicError(STALE_DRAFT, { code: "draft_stale" });
  }
  if (body.publishing || body.published_launch_id !== null) {
    adoptLaunchDraft(body, "read");
    throw new PublicError("This draft has started launching and can no longer be restored.", { code: "draft_published" });
  }
  if (body.version !== write.version && !isPreviousWrite(body, write)) {
    adoptLaunchDraft(body, "conflict");
    if (!stillCurrent) toast("This draft changed in another tab", { sub: "The latest saved version is shown." });
    throw new PublicError("This draft changed in another tab. The saved version is shown.", { code: "draft_conflict" });
  }
  if (!adoptLaunchDraft(body, "save")) throw undoUnavailable("The saved version could not be confirmed.");
}

const pendingUndo = new Map<string, Promise<void>>();

export function pendingLaunchUndoSave(owner?: string | null): Promise<unknown> | null {
  if (owner === null) return null;
  if (owner !== undefined) return pendingUndo.get(owner) ?? null;
  return pendingUndo.size ? Promise.allSettled([...pendingUndo.values()]) : null;
}

type WriteResponse = Awaited<ReturnType<typeof saveLaunchDraft>>;
const writeIsUncertain = (answer: WriteResponse) => answer.status !== "ok"
  && (answer.code === "network_unavailable" || answer.code === "invalid_response" || (answer.httpStatus ?? 0) >= 500);

function delayedPredecessor(answer: WriteResponse, previous: DraftWrite | null): LaunchDraftResponse | null {
  if (!previous || answer.status !== "refused" || answer.code !== "draft_conflict") return null;
  const parsed = launchDraftResponseSchema.safeParse(answer.error.draft);
  if (!parsed.success) return null;
  const { data } = parsed;
  return data.draft_id === previous.draftId && !data.publishing && data.published_launch_id === null
    && isPreviousWrite(data, previous) ? data : null;
}

async function writeLaunchDraft(api: Api, write: DraftWrite, previous: DraftWrite | null, admit: () => boolean) {
  launchStore.set({ dirty: false });
  const put = (payload: DraftWrite) => saveLaunchDraft(api(), payload.draftId, payload.version, payload.draft);
  const answer = await put(write);
  if (!sameDraftSession(write)) return { write, answer };
  // The earlier PUT can commit between reconciliation's GET and this CAS.
  // An exact match proves the version is our own predecessor, not someone else's edit.
  const delayed = delayedPredecessor(answer, previous);
  if (!delayed) return { write, answer };
  launchStore.set({ dirty: true });
  if (!adoptLaunchDraft(delayed, "save") || !admit()) throw undoUnavailable();
  const next = { ...write, version: delayed.version, draft: launchStore.get().draft };
  launchStore.set({ dirty: false });
  return { write: next, answer: await put(next) };
}

async function reloadPublishedDraft(api: Api, current: DraftWrite, answer: WriteResponse, toast: ReturnType<typeof useToast>): Promise<never> {
  launchStore.set({ staleDraft: true });
  const stored = await fetchLaunchDraft(api(), current.draftId);
  if (!sameDraftSession(current)) throw new PublicError(STALE_DRAFT, { code: "draft_stale" });
  if (stored.status === "ok") adoptLaunchDraft(stored.body, "read");
  toast("Your draft can’t change now", { tone: "error", sub: diagnosticMessage("Its coin is already on chain. Add funds to the launching wallet instead.", answer) });
  throw new PublicError("Your draft couldn’t save: its coin is already on chain.", answer);
}

async function applySaveAnswer(
  api: Api, current: DraftWrite, answer: WriteResponse, toast: ReturnType<typeof useToast>, guarded: boolean,
): Promise<void> {
  if (!sameDraftSession(current)) {
    if (guarded) throw undoUnavailable();
    return;
  }
  if (answer.status === "ok") {
    // Keep edits or default amounts that arrived while the request was out.
    if (launchStore.get().draft !== current.draft) launchStore.set({ dirty: true });
    if (!adoptLaunchDraft(answer.body, "save") && guarded) {
      throw undoUnavailable("The saved version could not be confirmed.");
    }
    return;
  }
  // An edit refused for a published coin cannot be retried.
  if (answer.status === "refused" && answer.code === "draft_published") {
    return reloadPublishedDraft(api, current, answer, toast);
  }
  launchStore.set({ dirty: true });
  if (answer.status === "refused" && answer.code === "draft_conflict" && answer.error.draft) {
    adoptLaunchDraft(answer.error.draft as LaunchDraftResponse, "conflict");
    toast("This draft changed in another tab", { sub: "The latest saved version is shown." });
    // Do not launch against amounts the creator didn't confirm.
    throw new PublicError("This draft changed in another tab. Check it, then launch again.", { code: "draft_conflict" });
  }
  throw new PublicError("Your draft couldn’t save. It will retry when you edit again.", answer);
}

/**
 * Saves the typed draft, one save at a time, after a pause in typing; the
 * returned `save` resolves once the store holds a stored version.
 */
export function useLaunchSave(api: Api, state: Pick<LaunchState, "draft" | "dirty" | "phase" | "staleDraft">): SaveLaunch {
  const toast = useToast();
  const saving = useRef<Promise<void> | null>(null);
  const uncertain = useRef<DraftWrite | null>(null);
  const flush = useCallback<SaveLaunch>(async (stillCurrent) => {
    const session = launchStore.get();
    while (saving.current) {
      try {
        // react-doctor-disable-next-line react-doctor/async-await-in-loop -- Each save must wait for the current queue slot before reading its version.
        await saving.current;
      } catch (error) {
        if (!stillCurrent || !sameDraftSession(session)) throw error;
      }
    }
    const admit = () => sameDraftSession(session) && (!stillCurrent || stillCurrent());
    if (!admit()) {
      if (stillCurrent) throw undoUnavailable();
      return;
    }
    saving.current = (async () => {
      if (launchStore.get().staleDraft) throw new PublicError(STALE_DRAFT, { code: "draft_stale" });
      const previous = uncertain.current && sameDraftSession(uncertain.current) ? uncertain.current : null;
      if (previous) {
        await reconcileDraftWrite(api, previous, toast, stillCurrent);
        uncertain.current = null;
      }
      if (!admit()) throw undoUnavailable();
      const { draftId, phase, dirty, version, publishing, publishedLaunchId, accountId, draftEpoch, draft } = launchStore.get();
      if (!draftId || phase !== "ready" || (!dirty && version > 0)) return;
      // A publishing draft sends only the first buy it was allowed to change.
      if (publishing && (publishedLaunchId !== null || !dirty)) return;
      const { write, answer } = await writeLaunchDraft(api, { accountId, draftId, draftEpoch, version, draft }, previous, admit);
      if (sameDraftSession(write) && writeIsUncertain(answer)) uncertain.current = write;
      await applySaveAnswer(api, write, answer, toast, Boolean(stillCurrent));
    })().finally(() => {
      saving.current = null;
    });
    return saving.current;
  }, [api, toast]);

  const save = useCallback<SaveLaunch>((stillCurrent) => {
    const { accountId } = launchStore.get();
    const promise = flush(stillCurrent);
    if (stillCurrent && accountId !== null) {
      pendingUndo.set(accountId, promise);
      const settled = () => { if (pendingUndo.get(accountId) === promise) pendingUndo.delete(accountId); };
      void promise.then(settled, settled);
    }
    return promise;
  }, [flush]);

  const { draft, dirty, phase, staleDraft } = state;
  useEffect(() => {
    if (!dirty || staleDraft || phase !== "ready") return;
    const timer = setTimeout(() => {
      void save().catch(() => undefined);
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [draft, dirty, phase, staleDraft, save]);
  return save;
}

function handleImageAnswer(answer: Awaited<ReturnType<typeof uploadLaunchLogo>>, kind: "logo" | "cover", toast: ReturnType<typeof useToast>): void {
  if (answer.status === "ok") adoptLaunchDraft(answer.body, "save");
  else {
    const invalid = answer.status === "refused" && (answer.code === "invalid_logo" || answer.code === "invalid_cover");
    toast(kind === "logo" ? "The logo didn’t upload" : "The cover didn’t upload", { tone: "error", sub: invalid ? "Use a still PNG, JPEG or WebP image." : "Try again in a moment." });
  }
}

async function uploadImage(api: Api, save: () => Promise<void>, toast: ReturnType<typeof useToast>, kind: "logo" | "cover", file: File): Promise<void> {
  if (file.size > (kind === "logo" ? CREATE_LOGO_MAX_BYTES : SALE_COVER_MAX_BYTES)) {
    toast(kind === "logo" ? "Use a logo under 2 MB" : "Use a cover under 4 MB", { tone: "error" });
    return;
  }
  const session = launchStore.get();
  const { draftId } = session;
  if (!draftId || session.publishing) return;
  const preview = URL.createObjectURL(file);
  const previewKey = kind === "logo" ? "logoPreview" : "coverPreview";
  launchStore.set({ [previewKey]: preview, dirty: true });
  try {
    await save();
    if (!sameDraftSession(session)) return;
    const answer = kind === "logo" ? await uploadLaunchLogo(api(), draftId, file) : await uploadLaunchCover(api(), draftId, file);
    if (sameDraftSession(session)) handleImageAnswer(answer, kind, toast);
  } catch (error) {
    if (sameDraftSession(session)) toast("The image didn’t upload", { tone: "error", sub: publicErrorMessage(error, "Try again in a moment.", "upload_failed") });
  } finally {
    URL.revokeObjectURL(preview);
    // A second upload in this editor may already own the preview.
    if (launchStore.get()[previewKey] === preview) {
      launchStore.set({ [previewKey]: null });
    }
  }
}

/** The logo and the cover: shown at once from the picked file, uploaded once the draft is stored. */
export function useLaunchImages(api: Api, save: () => Promise<void>) {
  const toast = useToast();
  const upload = useCallback((kind: "logo" | "cover", file: File) => uploadImage(api, save, toast, kind, file), [api, save, toast]);
  const removeCover = useCallback(async () => {
    const session = launchStore.get();
    const { draftId, version } = session;
    if (!draftId || version === 0) return;
    const answer = await removeLaunchCover(api(), draftId);
    if (!sameDraftSession(session)) return;
    if (answer.status === "ok") adoptLaunchDraft(answer.body, "save");
    else toast("The cover couldn’t be removed", { tone: "error", sub: "Try again in a moment." });
  }, [api, toast]);
  return { upload, removeCover };
}

async function runLaunch(
  api: Api,
  save: () => Promise<void>,
  privy: PrivyCoinSigner | null,
  sameDraft: () => boolean,
  onConfirmed: PublishConfirmation,
): Promise<string> {
  const requireSameDraft = () => {
    if (!sameDraft()) throw new PublicError("The launch draft changed. Reopen the original draft to resume.");
  };
  if (!navigator.locks) throw new PublicError("This browser can’t safely coordinate launching. Use a current browser.");
  await save();
  requireSameDraft();
  const current = launchStore.get();
  if (current.staleDraft) throw new PublicError(STALE_DRAFT, { code: "draft_stale" });
  if (current.dirty || !current.draftId || current.version === 0 || current.logoPreview || current.coverPreview) throw new PublicError("Wait for your draft and images to finish saving, then launch.");
  // Resuming before a publication exists still starts a new launch.
  const issue = current.publishing ? undefined : issuesOf(current)[0];
  if (issue) throw new PublicError(issue.message, { code: "draft_incomplete" });
  const draftId = current.draftId;
  const [{ publishLaunch, launchProgressKey }, { loadPublishSigner }, { createMainnetClient }] = await Promise.all([
    import("./launch-publish-flow.ts"),
    import("../create/create-publish-wallet.ts"),
    import("../sponsored-transaction.ts"),
  ]);
  requireSameDraft();
  const options = api();
  // The creator pays launch gas (owner ruling 2026-12-05); Create's presale steps stay sponsored.
  const signer = await loadPublishSigner(options, current.selfAddress, privy, "wallet");
  return navigator.locks.request(launchProgressKey(draftId, signer.address), { ifAvailable: true }, async (lock) => {
    requireSameDraft();
    if (!lock) throw new PublicError("This draft is already launching in another tab. Finish there first.", { code: "publish_in_progress" });
    return publishLaunch({
      api: options,
      client: createMainnetClient(),
      storage: window.localStorage,
      draftId,
      version: current.version,
      creator: signer.address,
      fee: signer.fee,
      sign: (bytes) => {
        requireSameDraft();
        // Every step signs through here, and a draft can go stale while an
        // earlier one is still with the wallet: no step is signed against a
        // draft whose stored version could not be read.
        if (launchStore.get().staleDraft) throw new PublicError(STALE_DRAFT, { code: "draft_stale" });
        return signer.sign(bytes);
      },
      onConfirmed: (step, digest) => {
        if (sameDraft()) onConfirmed(step, digest);
      },
      progress: (publishStep) => {
        requireSameDraft();
        launchStore.set({ publishStep });
      },
    });
  });
}

/** Launching: saves, then signs and sends the three steps, resuming saved progress. */
export function useLaunchPublish(api: Api, save: () => Promise<void>, privy: RefObject<PrivyCoinSigner | null>): () => void {
  const queries = useAppQueryClient();
  const launching = useRef(false);
  const captureConfirmation = usePublishConfirmationToast();
  return useCallback(() => {
    if (launching.current) return;
    launching.current = true;
    launchStore.set({ publishError: null, sheetOpen: true, publishStep: "publish_coin" });
    const { accountId, draftId, editorEpoch } = launchStore.get();
    const sameDraft = () => {
      const current = launchStore.get();
      return current.editorEpoch === editorEpoch && current.accountId === accountId && current.draftId === draftId;
    };
    void runLaunch(api, save, privy.current, sameDraft, captureConfirmation())
      .then((launchId) => {
        if (!sameDraft()) return;
        launchStore.set({ publishedLaunchId: launchId, publishing: true });
        void queries.invalidateQueries({ queryKey: queryKeys.feed.all });
      })
      .catch(async (error: unknown) => {
        if (!sameDraft()) return;
        const answer = draftId ? await fetchLaunchDraft(api(), draftId) : null;
        if (!sameDraft()) return;
        const reconciled = answer?.status === "ok" && adoptLaunchDraft(answer.body, "read");
        launchStore.set({
          // A failed publish may already have changed server state.
          ...(draftId && !reconciled ? { staleDraft: true } : {}),
          publishError: publicErrorMessage(error, "Launching could not finish.", "launch_failed"),
        });
      })
      .finally(() => {
        launching.current = false;
      });
  }, [api, save, privy, queries, captureConfirmation]);
}
