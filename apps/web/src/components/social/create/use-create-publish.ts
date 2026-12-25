import { PublicError } from "#web/lib/errors.ts";
import { publishStopped } from "#web/components/social/publish-transaction.ts";
import { useCallback, useEffect, useRef, type RefObject } from "react";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import { coinTextIssues } from "@blast/core/modules/social/create/coin-text-policy.ts";
import { usePublishConfirmationToast, type PublishConfirmation } from "../use-publish-confirmation-toast";
import type { PrivyCoinSigner } from "../coins/signers.tsx";
import { fromPress, type TransactionPress } from "../transaction-delay.ts";
import type { CreateApiOptions } from "./create-client.ts";
import { review } from "./create-navigation.ts";
import { createStore, presaleRaiseIssue, shownPresaleFee, type CreateState } from "./create-store.ts";
import { isEmptyPublishCheckpoint, publishStorageKey, savedPresaleFee } from "./create-publish-storage.ts";

type PublishOptions = Readonly<{
  state: CreateState;
  api(signal?: AbortSignal): CreateApiOptions;
  save(): Promise<void>;
  saving: RefObject<AbortController | null>;
  session: RefObject<AbortController | null>;
  privy: RefObject<PrivyCoinSigner | null>;
}>;

export function useCreatePublish(options: PublishOptions): () => void {
  const toast = useToast();
  const captureConfirmation = usePublishConfirmationToast();
  const client = useAppQueryClient();
  const publishing = useRef(false);
  const { draftId, selfAddress } = options.state;

  useEffect(() => {
    const progress = readProgress(draftId, selfAddress);
    if (progress === null) return;
    createStore.set((current) => {
      // The account may have changed since this render.
      if (current.draftId !== draftId || current.selfAddress !== selfAddress) return {};
      return { publishLocked: true, reviewOpen: true, agreedFeeMist: savedPresaleFee(progress) };
    });
  }, [draftId, selfAddress]);

  return useCallback(() => {
    const controller = options.session.current;
    if (publishing.current || !controller || controller.signal.aborted) {
      return;
    }
    const issue = presaleRaiseIssue(createStore.get());
    if (issue) {
      createStore.set({ reviewOpen: false, publishProgress: null, publishError: null });
      review([issue]);
      return;
    }
    const presaleFee = shownPresaleFee(createStore.get());
    publishing.current = true;
    createStore.set({ publishProgress: "Save draft", publishError: null, publishedPresaleId: null, publishLocked: true, reviewOpen: true });

    void fromPress((press) => runPublishing(press, options, presaleFee, controller, toast, captureConfirmation(), (publishedDraftId, presaleId) => {
      // A refreshed sign-in ends the session it began in, never the presale it made. Another account or draft is not its page.
      if (createStore.get().draftId === publishedDraftId) createStore.published(presaleId);
      void invalidateAfter(client, { kind: "publish" });
    }), controller.signal).finally(() => {
      publishing.current = false;
    });
  }, [options, toast, captureConfirmation, client]);
}

async function runPublishing(
  press: TransactionPress,
  options: PublishOptions,
  presaleFee: bigint | null,
  controller: AbortController,
  toast: ReturnType<typeof useToast>,
  onConfirmed: PublishConfirmation,
  onPublished: (draftId: string, presaleId: string) => void,
): Promise<void> {
  try {
    if (!navigator.locks) {
      throw new PublicError("This browser can’t safely coordinate publishing. Use a current browser.");
    }
    if (presaleFee === null) throw new PublicError("The presale fee couldn’t load. Reload the page, then publish.");
    await options.save();
    const draft = requireSavedDraft(options.saving.current);
    if (!hasPublishProgress(draft.draftId, draft.selfAddress)) {
      const [issue] = coinTextIssues(draft.draft);
      if (issue) throw new PublicError(issue.message, { code: "blocked_term" });
    }
    const [
      { publishPresale },
      { loadPublishSigner },
      { createMainnetClient },
    ] = await Promise.all([
      import("./create-publish-flow.ts"),
      import("./create-publish-wallet.ts"),
      import("../sponsored-transaction.ts"),
    ]);
    const api = options.api(controller.signal);
    const signer = await loadPublishSigner(api, draft.selfAddress, options.privy.current);
    const presaleId = await navigator.locks.request(
      publishStorageKey(draft.draftId, signer.address),
      { ifAvailable: true },
      async (lock) => {
        if (!lock) {
          throw new PublicError("This draft is already publishing in another tab. Finish there first.", { code: "publish_in_progress" });
        }
        return publishPresale({
          api,
          client: createMainnetClient(),
          storage: window.localStorage,
          draftId: draft.draftId,
          version: draft.version,
          creator: signer.address,
          presaleFee,
          onPriceChanged: (presaleFeeMist) => {
            if (!controller.signal.aborted) createStore.set({ presaleFeeMist });
          },
          fee: signer.fee,
          sign: signer.sign,
          progress: (publishProgress) => {
            if (!controller.signal.aborted) createStore.set({ publishProgress });
          },
          onConfirmed,
          press,
        });
      },
    );

    onPublished(draft.draftId, presaleId);
  } catch (error) {
    if (!controller.signal.aborted) pausePublishing(error, toast);
  } finally {
    if (!controller.signal.aborted) settlePublishing();
  }
}

/** A publish that stopped. A no in the wallet (`sendPublishTransaction`'s code) pauses it calmly; anything else is a failure. */
function pausePublishing(error: unknown, toast: ReturnType<typeof useToast>) {
  const { message, cancelled } = publishStopped(error, "Publishing could not finish.", "publish_failed");
  createStore.set({ publishError: message, publishCancelled: cancelled });
  // The open sheet shows the error and says once that progress is saved; with it closed, the toast says both.
  if (!createStore.get().reviewOpen) toast("Publishing paused. Your progress is saved.", { sub: message, tone: cancelled ? "neutral" : "error" });
}

function settlePublishing() {
  const current = createStore.get();
  const progress = readProgress(current.draftId, current.selfAddress);
  createStore.set({
    publishProgress: current.publishError ? current.publishProgress : null,
    publishLocked: current.publishedPresaleId !== null || progress !== null,
    agreedFeeMist: progress === null ? null : savedPresaleFee(progress),
  });
}

function requireSavedDraft(saving: AbortController | null) {
  const draft = createStore.get();
  if (
    saving ||
    draft.dirty ||
    !draft.draftId ||
    draft.version === 0 ||
    draft.logoPreview ||
    draft.coverPreview ||
    draft.allowlistUploading
  ) {
    throw new PublicError("Wait for your draft and images to finish saving, then publish.");
  }
  return { ...draft, draftId: draft.draftId };
}

function hasPublishProgress(draftId: string | null, creator: string | null): boolean {
  return readProgress(draftId, creator) !== null;
}

function readProgress(draftId: string | null, creator: string | null): string | null {
  if (!draftId || !creator) {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(publishStorageKey(draftId, creator));
    return raw && !isEmptyPublishCheckpoint(raw) ? raw : null;
  } catch {
    return null;
  }
}
