"use client";

import { useRef, type ComponentProps } from "react";

import type { ThesisActions } from "#web/components/blast-ui/blocks/coin/ThesisActions.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { useSignInGate, useSocialViewer } from "../SignInGate";
import { WHY_DELETED_TOAST, WHY_REPORTED_TOAST, deleteWhy, deleteWhyFailureMessage, reportWhy, reportWhyFailureMessage } from "./why-client";
import type { PostMenuItemKind } from "./post-model";

const signedOut = async () => null;

/**
 * What a feed thesis's `ThesisActions` do (§3.7): copy its permalink
 * (`/p/<post id>`, toast "Link copied"), open its transaction on the viewer's
 * explorer, and report someone else's why (a visitor's tap goes through the
 * sign-in gate, §0.3) or delete one's own (T-022). Which appear is
 * `postMenuItems`.
 */
export function usePostActions({ postId, txDigest, items, whyId, onWhyDeleted }: Readonly<{
  postId: string;
  txDigest: string | null;
  items: readonly PostMenuItemKind[];
  /** The why the destructive action acts on; null when the thesis has none. */
  whyId: string | null;
  /** Called once the author's why is gone, so the card drops it without a reload. */
  onWhyDeleted?: () => void;
}>): Readonly<{ actions: ComponentProps<typeof ThesisActions>; txHref: string | null }> {
  const toast = useToast();
  const viewer = useSocialViewer();
  const gate = useSignInGate();
  const busy = useRef(false);
  const txUrl = useExplorerUrl("tx", txDigest);

  /** Copies the thesis link; Share shows its own check on success, and a blocked clipboard shows the link to copy by hand. */
  async function copyLink() {
    const link = `${window.location.origin}/p/${postId}`;
    try {
      await navigator.clipboard.writeText(link);
      return true;
    } catch {
      toast(link);
      return false;
    }
  }

  async function act(kind: "report-why" | "delete-why") {
    if (!whyId || busy.current) return;
    busy.current = true;
    const options = { getAccessToken: viewer.getAccessToken ?? signedOut };
    const result = await (kind === "report-why" ? reportWhy(options, whyId) : deleteWhy(options, whyId)).catch(() => ({ status: "error" as const })).finally(() => {
      busy.current = false;
    });
    if (result.status !== "ok") {
      toast(kind === "report-why" ? reportWhyFailureMessage(result) : deleteWhyFailureMessage(result), { id: `${kind}:${whyId}`, tone: "error", life: 7000 });
      return;
    }
    if (kind === "report-why") {
      toast(WHY_REPORTED_TOAST);
      return;
    }
    onWhyDeleted?.();
    toast(WHY_DELETED_TOAST);
  }

  const reportable = items.includes("report-why");
  return {
    actions: {
      onCopyLink: copyLink,
      report: !reportable ? undefined : gate.signedIn ? { onReport: () => void act("report-why") } : { signInHref: gate.signInHref, onSignIn: (event) => gate.openSignIn(event) },
      onDelete: items.includes("delete-why") ? () => void act("delete-why") : undefined,
    },
    txHref: items.includes("transaction") ? txUrl : null,
  };
}
