import { useCallback, useRef } from "react";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useCaptureViewerScope } from "./SignInGate";

const titles = {
  publish_coin: "Coin published",
  register_currency: "Currency registered",
  create_launch: "Launch confirmed",
  create_presale: "Presale created",
} as const;

/** Capture the creator so an in-flight step can confirm after leaving the page. */
export function usePublishConfirmationToast() {
  const captureViewer = useCaptureViewerScope();
  const toast = useToast();
  const seen = useRef(new Set<string>());

  return useCallback(() => {
    const sameViewer = captureViewer();
    /** `detail`: both amounts of each swap the step made (`Fee: 4.10 USDC → 2 SUI`). */
    return (step: keyof typeof titles, digest: string, detail?: string) => {
      if (!sameViewer() || seen.current.has(digest)) return;
      seen.current.add(digest);
      try {
        toast(titles[step], { transaction: { digest: digest, status: "confirmed" }, id: `publish:${digest}`, ...(detail ? { sub: detail } : {}) });
      } catch {
        // Feedback cannot interrupt publishing after the step has confirmed.
      }
    };
  }, [captureViewer, toast]);
}

export type PublishConfirmation = ReturnType<ReturnType<typeof usePublishConfirmationToast>>;
