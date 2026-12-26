import { useCallback, useLayoutEffect, useRef } from "react";

import { useToast, type ToastOptions } from "#web/components/blast-ui/Toasts.tsx";
import { useCaptureViewerScope } from "#web/components/social/SignInGate.tsx";
import type { SignerSummary } from "./action-machine";
import type { SignerSource } from "./controller";

/** Bind a confirmation to its signing viewer and wallet while the shell stays open. */
export function useCaptureSignerToast(signers: SignerSource) {
  const captureViewer = useCaptureViewerScope();
  const toast = useToast();
  const attached = useRef(false);
  useLayoutEffect(() => {
    attached.current = true;
    return () => { attached.current = false; };
  }, []);

  return useCallback((owner: SignerSummary) => {
    const sameViewer = captureViewer();
    const connected = signers.current();
    /** Whether the viewer and wallet that signed are still the ones here. */
    const same = (): boolean => {
      if (!sameViewer() || connected?.isConnectedAccount?.() === false) return false;
      if (!attached.current) return true;
      const current = signers.current();
      return current?.address === owner.address && current?.chain === owner.chain && current?.kind === owner.kind;
    };
    const show = (title: string, options: ToastOptions): boolean => {
      if (!same()) return false;
      try {
        toast(title, options);
        return true;
      } catch {
        return false;
      }
    };
    return Object.assign(show, { same, sameViewer });
  }, [captureViewer, signers, toast]);
}
