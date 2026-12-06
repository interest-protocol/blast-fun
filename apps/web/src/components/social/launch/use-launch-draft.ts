"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { diagnosticMessage, PublicError, publicErrorCopy, publicErrorMessage } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { CREATE_LOGO_MAX_BYTES } from "@blast/core/web/contracts/create.ts";
import type { LaunchDraftResponse, LaunchPageContext } from "@blast/core/web/contracts/launch.ts";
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

/**
 * Saves the typed draft, one save at a time, after a pause in typing; the
 * returned `save` resolves once the store holds a stored version.
 */
export function useLaunchSave(api: Api, state: Pick<LaunchState, "draft" | "dirty" | "phase">): SaveLaunch {
  const toast = useToast();
  const saving = useRef<Promise<void> | null>(null);
  const save = useCallback<SaveLaunch>(async (stillCurrent) => {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- Draft versions share one save queue; each caller must wait for the current write before reading its version.
    while (saving.current) await saving.current;
    if (stillCurrent && !stillCurrent()) throw new PublicError("The draft changed before Undo could finish saving.", { code: "draft_undo_unavailable" });
    const current = launchStore.get();
    if (!current.draftId || current.phase !== "ready" || (!current.dirty && current.version > 0)) return;
    // A publishing draft sends only the first buy it was allowed to change, and
    // never an unchanged draft: the server refuses anything else as published.
    if (current.publishing && (current.publishedLaunchId !== null || !current.dirty)) return;
    saving.current = (async () => {
      launchStore.set({ dirty: false });
      const answer = await saveLaunchDraft(api(), current.draftId!, current.version, current.draft);
      // An answer for another account's or another draft's page (reset or reloaded meanwhile) is stale.
      if (launchStore.get().accountId !== current.accountId || launchStore.get().draftId !== current.draftId) return;
      if (answer.status === "ok") {
        // The draft changed while the save was out (default amounts filled): keep it and save it next.
        if (launchStore.get().draft !== current.draft) launchStore.set({ dirty: true });
        if (!adoptLaunchDraft(answer.body, "save") && stillCurrent) {
          throw new PublicError("The saved version could not be confirmed.", { code: "draft_undo_unavailable" });
        }
        return;
      }
      // A refused edit is kept for the next try, except one the stored draft
      // refused outright: retried every pause it would only keep the page
      // waiting for a save that cannot land, and block launching with it. The
      // stored draft goes back on screen, so nothing shows an amount the
      // server does not hold.
      if (answer.status === "refused" && answer.code === "draft_published") {
        launchStore.set({ staleDraft: true });
        const stored = await fetchLaunchDraft(api(), current.draftId!);
        if (launchStore.get().accountId !== current.accountId || launchStore.get().draftId !== current.draftId) return;
        // Until the stored amounts are back on screen the page shows an amount
        // the server refused, so launching is held rather than left to sign it.
        if (stored.status === "ok") adoptLaunchDraft(stored.body, "read");
        toast("Your draft can’t change now", { tone: "error", sub: diagnosticMessage("Its coin is already on chain. Add funds to the launching wallet instead.", answer) });
        throw new PublicError("Your draft couldn’t save: its coin is already on chain.", answer);
      }
      launchStore.set({ dirty: true });
      if (answer.status === "refused" && answer.code === "draft_conflict" && answer.error.draft) {
        adoptLaunchDraft(answer.error.draft as LaunchDraftResponse, "conflict");
        toast("This draft changed in another tab", { sub: "The latest saved version is shown." });
        // The shown draft is the server's, not what was typed: a launch waiting on
        // this save stops here rather than signing amounts nobody confirmed.
        throw new PublicError("This draft changed in another tab. Check it, then launch again.", { code: "draft_conflict" });
      }
      throw new PublicError("Your draft couldn’t save. It will retry when you edit again.", answer);
    })().finally(() => {
      saving.current = null;
    });
    return saving.current;
  }, [api, toast]);

  const { draft, dirty, phase } = state;
  useEffect(() => {
    if (!dirty || phase !== "ready") return;
    const timer = setTimeout(() => {
      void save().catch(() => undefined);
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [draft, dirty, phase, save]);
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
  const owner = launchStore.get().accountId;
  if (launchStore.get().publishing) return;
  const preview = URL.createObjectURL(file);
  launchStore.set(kind === "logo" ? { logoPreview: preview, dirty: true } : { coverPreview: preview, dirty: true });
  try {
    await save();
    if (launchStore.get().accountId !== owner) return;
    const draftId = launchStore.get().draftId!;
    const answer = kind === "logo" ? await uploadLaunchLogo(api(), draftId, file) : await uploadLaunchCover(api(), draftId, file);
    if (launchStore.get().accountId !== owner) return;
    handleImageAnswer(answer, kind, toast);
  } catch (error) {
    toast("The image didn’t upload", { tone: "error", sub: publicErrorMessage(error, "Try again in a moment.", "upload_failed") });
  } finally {
    URL.revokeObjectURL(preview);
    if (launchStore.get().accountId === owner) launchStore.set(kind === "logo" ? { logoPreview: null } : { coverPreview: null });
  }
}

/** The logo and the cover: shown at once from the picked file, uploaded once the draft is stored. */
export function useLaunchImages(api: Api, save: () => Promise<void>) {
  const toast = useToast();
  const upload = useCallback((kind: "logo" | "cover", file: File) => uploadImage(api, save, toast, kind, file), [api, save, toast]);
  const removeCover = useCallback(async () => {
    const owner = launchStore.get().accountId;
    const { draftId, version } = launchStore.get();
    if (!draftId || version === 0) return;
    const answer = await removeLaunchCover(api(), draftId);
    if (launchStore.get().accountId !== owner) return;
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
    const { accountId, draftId } = launchStore.get();
    const sameDraft = () => launchStore.get().accountId === accountId && launchStore.get().draftId === draftId;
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
